// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { createPlanner } from './navPlanner.js'
import { goalPoseMessage, plannerMessages, yawQuaternion } from './plannerMessages.js'
import { gridFrame, inWedge } from './mapGeometry.js'
import { AGE_NEVER, GRID_FIELD_TYPE, NO_CLASS, NO_REASON } from './navCodec.js'
import { REMEMBERED_AGE_S } from './gridImage.js'
import { CONTROLLER_MODE, CONTROLLER_OWNER, CONTROLLER_VERDICT, POINT_FIELD_DATATYPE, REASON_CODE, ROBOT_MODE } from './vocabulary.js'

export const STEP_MS = 100
export const EPOCH_SEC = 1700000000
export { NO_CLASS as UNCLASSIFIED } from './navCodec.js'
export const MODEL_LABELS = ['person', 'cart', 'box']
/** Radius in metres around the sensor inside which cells are observed on every step, in the wedge or not. */
export const FOOTPRINT_CLEAR_M = 0.6

const BASE_LINK = 'base_link'
const BASE_FOOTPRINT = 'base_footprint'
const CAMERA_FRAME = 'camera_optical'
const LIDAR_FRAME = 'lidar'
const LAYERS_EVERY = 5
const CONTROLLER_MODES = { preview: CONTROLLER_MODE.PREVIEW, drive: CONTROLLER_MODE.DRIVE }
const PLANNING_UPDATES = 3
const REPLANNING_UPDATES = 6
const STATIC_EVERY = 30
const OCCUPIED = 100
const RAMP_M = 0.5
const POINT_LEVEL_M = 0.2
const POINTS_PER_LEVEL = 5
const NOISE_M = 0.02
const UNCLASSIFIED_SHARE = 0.03
const SCAN_SEED = 0x9e3779b1
const SKIP_CHANCE = 0.01
const CLASS_MISS_CHANCE = 0.02
const DEFAULT_HEIGHT_M = 1.7
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 }
const LEVEL_OPTICAL = { x: -0.5, y: 0.5, z: -0.5, w: 0.5 }

const { UINT8, UINT16, UINT32, FLOAT32 } = POINT_FIELD_DATATYPE
const POINT_FIELDS = [
    ['x', FLOAT32], ['y', FLOAT32], ['z', FLOAT32], ['reflect', UINT8], ['vision_class', UINT16],
    ['instance_id', UINT16], ['provenance', UINT8], ['height', FLOAT32], ['cluster_id', UINT32], ['track_id', UINT32],
].map(([name, datatype]) => ({ name, datatype, count: 1 }))
const SCAN_FIELDS = [
    ['x', FLOAT32], ['y', FLOAT32], ['z', FLOAT32], ['vision_class', UINT16], ['instance_id', UINT16], ['track_id', UINT32], ['reflect', UINT8],
].map(([name, datatype]) => ({ name, datatype, count: 1 }))

function mulberry32(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function gaussian(rng) {
    return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng())
}

const stampOf = (ms) => ({ sec: Math.floor(ms / 1000), nanosec: (ms % 1000) * 1e6 })

function multiplyQuaternions(a, b) {
    return {
        x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
        y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
        z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
        w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    }
}

function wrapAngle(a) {
    if (a > Math.PI) return a - 2 * Math.PI
    if (a < -Math.PI) return a + 2 * Math.PI
    return a
}

function createTrack({ waypoints, speed = 0, loop = false, static: fixed = false }) {
    const first = waypoints[0]
    if (fixed || waypoints.length < 2 || !(speed > 0)) return () => ({ x: first.x, y: first.y, yaw: 0 })
    const stops = loop ? [...waypoints, first] : waypoints
    const legs = []
    let t = 0
    for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i]
        const b = stops[i + 1]
        t += a.waitS ?? 0
        const travel = Math.hypot(b.x - a.x, b.y - a.y) / speed
        legs.push({ a, b, start: t, end: t + travel, yaw: Math.atan2(b.y - a.y, b.x - a.x) })
        t += travel
    }
    const period = t
    return (timeS) => {
        const tau = loop && period > 0 ? timeS % period : timeS
        let pose = { x: first.x, y: first.y, yaw: legs[0].yaw }
        for (const { a, b, start, end, yaw } of legs) {
            if (tau < start) break
            const f = end > start ? Math.min(1, (tau - start) / (end - start)) : 1
            pose = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, yaw }
        }
        return pose
    }
}

const missedAt = ({ missedS = [] }, timeS) => missedS.some(([from, to]) => timeS >= from && timeS < to)

function shadowOf(disc, pose) {
    const dist = Math.hypot(disc.x - pose.x, disc.y - pose.y)
    return {
        disc,
        bearing: Math.atan2(disc.y - pose.y, disc.x - pose.x),
        half: dist > disc.radius ? Math.asin(disc.radius / dist) : Math.PI,
        dist,
    }
}

function blocks({ disc, bearing, half, dist }, cellBearing, range, x, y) {
    const delta = wrapAngle(cellBearing - bearing)
    if (Math.abs(delta) > half) return false
    const across = dist * Math.sin(delta)
    const entry = dist * Math.cos(delta) - Math.sqrt(Math.max(0, disc.radius ** 2 - across * across))
    if (range <= entry) return false
    return (x - disc.x) ** 2 + (y - disc.y) ** 2 > disc.radius ** 2
}

/** Whether a wall stands between a pose and a place. */
function hides({ from, to }, pose, x, y) {
    const side = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax)
    return side(from.x, from.y, to.x, to.y, pose.x, pose.y) * side(from.x, from.y, to.x, to.y, x, y) < 0
        && side(pose.x, pose.y, x, y, from.x, from.y) * side(pose.x, pose.y, x, y, to.x, to.y) < 0
}

function distanceToWall({ from, to }, x, y) {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const share = Math.min(1, Math.max(0, ((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy)))
    return Math.hypot(x - from.x - share * dx, y - from.y - share * dy)
}

/**
 * Simulated floor with people, a sensor and a planner, publishing decoded ROS messages.
 * @param {object} scene Grid geometry and frame, sensor wedge, camera, people, optional robot,
 *   initial goal, scripted events, memory policy and optional `planner: {planningUpdates, replanningUpdates}`
 *   (createPlanner options; 3 and 6 by default). Distances in metres, times in seconds. A person's `missedS` lists
 *   the times [from, to) at which their points have no labels. Optional `walls: [{from: {x, y}, to: {x, y}, heightM,
 *   colors}]` hide the floor behind them; colors are the CSS colours of their panels, each 1 m wide, repeated.
 *   An event of type `odometryJump` {x, y} moves the robot, the people and the walls by that much in the grid's
 *   frame and empties the grid.
 * @param {{seed?: number, footprintWidthM?: number}} [opts] Seed of the world's random generators, and the
 *   planner's footprint width in metres in place of the scene's.
 * @returns {{step: function(): Array<{key: string, message: object}>, timeMs: number, stampMs: number,
 *   setGoal: function({x: number, y: number, yaw?: number}): object, clearGoal: function(): void,
 *   castScans: function((function|null)): void, setPolicy: function(object): void, setMode: function(string): void, setStop: function(boolean): void,
 *   truth: function(): object}}
 *   step() advances STEP_MS and returns the messages of that step, each ready for CODECS[key].encode.
 *   The controller status of a scene with a robot has the robot in its automatic mode, following while a goal
 *   is held and idle without one; of a scene without a robot it has the robot's mode unknown, paused for not
 *   being in its automatic mode while a goal is held and idle without one. setMode takes 'preview' or 'drive',
 *   'drive' at the start, and leaves the mode for another name. In preview the controller status is idle, with
 *   the preview reason while a goal is held. After a switch to drive the goal it holds is followed.
 *   setStop holds the operator's stop for true and releases it otherwise. While it is held the controller status
 *   is idle, owned by the operator's stop, with the operator-stop reason. A goal held when the stop is set, or
 *   set while it is held, is not followed after the release and keeps that reason until another goal is set.
 *   timeMs is simulated time in ms from 0; stampMs is EPOCH_SEC * 1000 + timeMs. setGoal and clearGoal
 *   apply on the next step; setGoal returns the PoseStamped that step publishes. castScans takes mockCloud's
 *   castScan, after which every step has a `fusion/lidar` message, or null. setPolicy takes
 *   {memory: 'forget'|'hold'|'always', holdS = 5, planThroughRemembered = true}. truth() returns
 *   {discs: [{x, y, radius, heightM, classId}], walls, robot: {x, y, yaw}} at timeMs; point cluster_id,
 *   instance_id and track_id are a person's index in scene.people plus 1.
 */
export function createWorld(scene, { seed = 1, footprintWidthM } = {}) {
    const seeds = mulberry32(seed)
    const rng = mulberry32(seeds() * 4294967296)
    const counterRng = mulberry32(seeds() * 4294967296)
    const { gridFrameId, sensor, camera } = scene
    const { resolution, width, height, originX, originY } = scene.grid
    const origin = { position: { x: originX, y: originY, z: 0 }, orientation: { ...IDENTITY } }
    const info = { mapLoadTime: { sec: 0, nanosec: 0 }, resolution, width, height, origin }
    const frame = gridFrame(info)
    const cellCount = width * height
    const cellX = new Float64Array(cellCount)
    const cellY = new Float64Array(cellCount)
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const p = frame.cellToPoint(col, row)
            cellX[row * width + col] = p.x
            cellY[row * width + col] = p.y
        }
    }

    const people = scene.people.map((p, index) => ({
        id: index + 1,
        classId: p.classId,
        radius: p.radius,
        heightM: p.heightM ?? DEFAULT_HEIGHT_M,
        startMs: (p.startS ?? 0) * 1000,
        missedS: p.missedS,
        at: createTrack(p),
    }))
    const jumped = { x: 0, y: 0 }
    const moved = (p) => ({ ...p, x: p.x + jumped.x, y: p.y + jumped.y })
    const track = scene.robot ? createTrack(scene.robot) : () => ({ x: 0, y: 0, yaw: 0 })
    const robotAt = (timeS) => moved(track(timeS))
    const wallsNow = () => (scene.walls ?? []).map((w) => ({ ...w, from: moved(w.from), to: moved(w.to) }))
    const events = [...(scene.events ?? [])].sort((a, b) => a.atS - b.atS)
    const planner = createPlanner({
        planningUpdates: PLANNING_UPDATES,
        replanningUpdates: REPLANNING_UPDATES,
        ...scene.planner,
        ...(footprintWidthM === undefined ? {} : { footprintWidthM }),
    })
    const cameraRotation = multiplyQuaternions(
        { x: 0, y: Math.sin(camera.pitchRad / 2), z: 0, w: Math.cos(camera.pitchRad / 2) },
        LEVEL_OPTICAL,
    )

    const truthCost = new Int8Array(cellCount)
    const lastCost = new Int8Array(cellCount).fill(-1)
    const unseen = new Int32Array(cellCount).fill(-1)
    let view = null
    let policy = null
    let timeMs = 0
    let stepCount = 0
    let nextEvent = 0
    let goal = null
    let controllerMode = CONTROLLER_MODE.DRIVE
    let stopHeld = false
    let goalStopped = false
    let pendingGoal = scene.goal ? { x: scene.goal.x, y: scene.goal.y, yaw: 0 } : undefined
    let plannerRunning = true
    let firstStamp = null
    const counters = { scansProcessed: 0, scansSkipped: 0, classMisses: 0, plans: 0, failedChecks: 0 }

    const discsAt = (ms) => people.filter((p) => ms >= p.startMs).map((p) => ({
        ...p, ...moved(p.at((ms - p.startMs) / 1000)), missed: missedAt(p, ms / 1000),
    }))

    function setPolicy({ memory = 'hold', holdS = 5, planThroughRemembered = true } = {}) {
        policy = { memory, holdS, planThroughRemembered }
    }
    setPolicy(scene.policy)
    let cast = null

    function updateView(pose) {
        if (view && view.x === pose.x && view.y === pose.y && view.yaw === pose.yaw) return
        const wedge = { fovRad: sensor.fovRad, rangeM: sensor.rangeM, origin: { x: pose.x, y: pose.y }, yaw: pose.yaw }
        view = { ...pose, wedge, bearing: new Float64Array(cellCount), range: new Float64Array(cellCount), inside: new Uint8Array(cellCount) }
        for (let i = 0; i < cellCount; i++) {
            view.bearing[i] = Math.atan2(cellY[i] - pose.y, cellX[i] - pose.x)
            view.range[i] = Math.hypot(cellX[i] - pose.x, cellY[i] - pose.y)
            view.inside[i] = inWedge(cellX[i], cellY[i], wedge) ? 1 : 0
        }
    }

    function costAt(gap) {
        if (gap <= 0) return OCCUPIED
        return gap <= RAMP_M ? Math.round(98 - (97 * gap) / RAMP_M) : 0
    }

    function paintTruth(discs, walls) {
        truthCost.fill(0)
        for (const wall of walls) {
            for (let i = 0; i < cellCount; i++) {
                truthCost[i] = Math.max(truthCost[i], costAt(distanceToWall(wall, cellX[i], cellY[i]) - resolution / 2))
            }
        }
        for (const d of discs) {
            const reach = d.radius + RAMP_M
            const col0 = Math.max(0, Math.floor((d.x - reach - originX) / resolution))
            const col1 = Math.min(width - 1, Math.floor((d.x + reach - originX) / resolution))
            const row0 = Math.max(0, Math.floor((d.y - reach - originY) / resolution))
            const row1 = Math.min(height - 1, Math.floor((d.y + reach - originY) / resolution))
            for (let row = row0; row <= row1; row++) {
                for (let col = col0; col <= col1; col++) {
                    const i = row * width + col
                    const gap = Math.hypot(cellX[i] - d.x, cellY[i] - d.y) - d.radius
                    truthCost[i] = Math.max(truthCost[i], costAt(gap))
                }
            }
        }
    }

    function observe(discs, walls, pose) {
        updateView(pose)
        paintTruth(discs, walls)
        const shadows = discs.map((d) => shadowOf(d, pose))
        const { bearing, range, inside } = view
        for (let i = 0; i < cellCount; i++) {
            const seen = range[i] <= FOOTPRINT_CLEAR_M
                || (inside[i] && !shadows.some((s) => blocks(s, bearing[i], range[i], cellX[i], cellY[i]))
                    && !walls.some((w) => hides(w, pose, cellX[i], cellY[i])))
            if (seen) {
                lastCost[i] = truthCost[i]
                unseen[i] = 0
            } else if (unseen[i] >= 0) {
                unseen[i]++
            }
        }
        return shadows
    }

    function costOf(i) {
        const u = unseen[i]
        if (u < 0) return -1
        if (u === 0 || policy.memory === 'always') return lastCost[i]
        if (policy.memory === 'hold' && u * STEP_MS <= policy.holdS * 1000) return lastCost[i]
        return -1
    }

    function obstaclePoints(discs, shadows, pose, header) {
        const points = []
        discs.forEach((d, k) => {
            const facing = Math.atan2(pose.y - d.y, pose.x - d.x)
            for (let level = 1; level * POINT_LEVEL_M <= d.heightM + 1e-9; level++) {
                const z = level * POINT_LEVEL_M
                for (let j = 0; j < POINTS_PER_LEVEL; j++) {
                    const a = facing - Math.PI / 2 + (Math.PI * (j + 0.5)) / POINTS_PER_LEVEL
                    const x = d.x + d.radius * Math.cos(a)
                    const y = d.y + d.radius * Math.sin(a)
                    if (!inWedge(x, y, view.wedge)) continue
                    const b = Math.atan2(y - pose.y, x - pose.x)
                    const r = Math.hypot(x - pose.x, y - pose.y)
                    if (shadows.some((s, m) => m !== k && blocks(s, b, r, x, y))) continue
                    points.push({
                        x: x + NOISE_M * gaussian(rng),
                        y: y + NOISE_M * gaussian(rng),
                        z: z + NOISE_M * gaussian(rng),
                        reflect: Math.floor(rng() * 256),
                        vision_class: rng() < UNCLASSIFIED_SHARE || d.missed ? NO_CLASS : d.classId,
                        instance_id: d.id,
                        provenance: 0,
                        height: z,
                        cluster_id: d.id,
                        track_id: d.id,
                    })
                }
            }
        })
        return { header, fields: POINT_FIELDS.map((f) => ({ ...f })), points }
    }

    /** The whole scan of a step, cast when its message is first read. */
    function scanMessage(discs, walls, pose, header) {
        const random = mulberry32(seed + stepCount * SCAN_SEED)
        let message = null
        return {
            key: 'fusion/lidar',
            get message() {
                message ??= {
                    header,
                    fields: SCAN_FIELDS.map((f) => ({ ...f })),
                    points: cast({ discs, walls, pose, heightM: camera.heightM, sensor, noClass: NO_CLASS, random }),
                }
                return message
            },
        }
    }

    const goalPose = (g, ms) => goalPoseMessage(g, { stamp: stampOf(ms), frameId: gridFrameId })

    function staticMessages(header) {
        const k = [camera.fx, 0, camera.cx, 0, camera.fy, camera.cy, 0, 0, 1]
        const p = [camera.fx, 0, camera.cx, 0, 0, camera.fy, camera.cy, 0, 0, 0, 1, 0]
        return [
            { key: 'tf_static', message: { header: header(BASE_LINK), childFrameId: CAMERA_FRAME, translation: { x: 0, y: 0, z: 0 }, rotation: { ...cameraRotation } } },
            { key: 'tf_static', message: { header: header(BASE_LINK), childFrameId: LIDAR_FRAME, translation: { x: 0, y: 0, z: 0 }, rotation: { ...IDENTITY } } },
            {
                key: 'camera/info',
                message: {
                    header: header(CAMERA_FRAME),
                    height: camera.height,
                    width: camera.width,
                    distortionModel: 'plumb_bob',
                    d: Float64Array.from(camera.d),
                    k: Float64Array.from(k),
                    r: Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1),
                    p: Float64Array.from(p),
                    binningX: 0,
                    binningY: 0,
                    roi: { xOffset: 0, yOffset: 0, height: 0, width: 0, doRectify: false },
                },
            },
            { key: 'model/info', message: { header: header(''), labels: [...MODEL_LABELS] } },
        ]
    }

    function applyChanges() {
        let changed = false
        if (pendingGoal !== undefined) {
            goal = pendingGoal
            pendingGoal = undefined
            changed = true
        }
        while (nextEvent < events.length && events[nextEvent].atS * 1000 <= timeMs + 1e-6) {
            const e = events[nextEvent++]
            if (e.type === 'setGoal') {
                goal = { x: e.x, y: e.y, yaw: e.yaw ?? 0 }
                changed = true
            } else if (e.type === 'clearGoal') {
                goal = null
                changed = true
            } else if (e.type === 'stopPlanner') {
                plannerRunning = false
            } else if (e.type === 'startPlanner') {
                plannerRunning = true
                planner.reset()
            } else if (e.type === 'odometryJump') {
                jumped.x += e.x
                jumped.y += e.y
                lastCost.fill(-1)
                unseen.fill(-1)
            }
        }
        return changed
    }

    function planMessages(grid, remembered, pose, header) {
        const out = planner.update({
            grid,
            frame,
            remembered,
            planThroughRemembered: policy.planThroughRemembered,
            start: { x: pose.x, y: pose.y },
            goal: goal && { x: goal.x, y: goal.y },
        })
        if (out.path.length > 0) counters.plans++
        if (out.state === 'replanning') counters.failedChecks++
        return plannerMessages(out, header(gridFrameId), { resetStamp: firstStamp, plans: counters.plans, failedChecks: counters.failedChecks }, goal)
    }

    function controllerStatus(statusHead) {
        const message = { ...statusHead, mode: controllerMode, state: 'idle', robotMode: scene.robot ? ROBOT_MODE.AUTO : ROBOT_MODE.UNKNOWN }
        const stopped = { ...NO_REASON, code: REASON_CODE.OPERATOR_STOP }
        if (stopHeld) return { ...message, owner: CONTROLLER_OWNER.OPERATOR_STOP, reason: stopped }
        if (!goal) return message
        if (goalStopped) return { ...message, reason: stopped }
        if (controllerMode === CONTROLLER_MODE.PREVIEW) return { ...message, reason: { ...NO_REASON, code: REASON_CODE.PREVIEW } }
        if (scene.robot) return { ...message, state: 'following', verdict: CONTROLLER_VERDICT.ADMIT }
        return { ...message, state: 'paused', reason: { ...NO_REASON, code: REASON_CODE.NOT_IN_AUTO } }
    }

    function step() {
        timeMs += STEP_MS
        stepCount++
        const stampMs = EPOCH_SEC * 1000 + timeMs
        const header = (frameId) => ({ stamp: stampOf(stampMs), frameId })
        if (!firstStamp) firstStamp = stampOf(stampMs)
        const goalChanged = applyChanges()
        if (goalChanged) goalStopped = stopHeld && goal !== null
        const pose = robotAt(timeMs / 1000)
        const discs = discsAt(timeMs)
        const walls = wallsNow()
        const shadows = observe(discs, walls, pose)

        const out = stepCount === 1 || stepCount % STATIC_EVERY === 0 ? staticMessages(header) : []
        const transforms = [{ header: header(BASE_LINK), childFrameId: BASE_FOOTPRINT, translation: { x: 0, y: 0, z: -camera.heightM }, rotation: { ...IDENTITY } }]
        if (scene.robot) {
            transforms.push({ header: header(gridFrameId), childFrameId: BASE_LINK, translation: { x: pose.x, y: pose.y, z: camera.heightM }, rotation: yawQuaternion(pose.yaw) })
        }
        for (const transform of transforms) out.push({ key: 'tf', message: transform })

        const data = new Int8Array(cellCount)
        const remembered = new Uint8Array(cellCount)
        for (let i = 0; i < cellCount; i++) {
            data[i] = costOf(i)
            remembered[i] = data[i] !== -1 && (unseen[i] * STEP_MS) / 1000 > REMEMBERED_AGE_S ? 1 : 0
        }
        if (scene.robot) {
            const floorPose = { position: { x: pose.x, y: pose.y, z: 0 }, orientation: yawQuaternion(pose.yaw) }
            out.push({ key: 'costmap/pose', message: { header: header(gridFrameId), pose: floorPose } })
        }
        const grid = { header: header(gridFrameId), info: { ...info, origin: { position: { ...origin.position }, orientation: { ...IDENTITY } } }, data }
        out.push({ key: 'costmap/costmap', message: grid })

        if (stepCount % LAYERS_EVERY === 0) {
            const bytes = new Uint8Array(cellCount * 4)
            const dv = new DataView(bytes.buffer)
            for (let i = 0; i < cellCount; i++) dv.setFloat32(i * 4, unseen[i] < 0 ? AGE_NEVER : (unseen[i] * STEP_MS) / 1000, true)
            out.push({
                key: 'costmap/layers',
                message: {
                    header: header(gridFrameId),
                    pose: { position: { ...origin.position }, orientation: { ...IDENTITY } },
                    columnCount: width,
                    cellSize: { x: resolution, y: resolution },
                    rowStride: width * 4,
                    cellStride: 4,
                    fields: [{ name: 'age', offset: 0, type: GRID_FIELD_TYPE.FLOAT32 }],
                    data: bytes,
                },
            })
        }

        out.push({ key: 'costmap/obstacles', message: obstaclePoints(discs, shadows, pose, header(gridFrameId)) })
        if (cast) out.push(scanMessage(discs, walls, pose, header(LIDAR_FRAME)))
        counters.scansProcessed++
        if (counterRng() < SKIP_CHANCE) counters.scansSkipped++
        if (counterRng() < CLASS_MISS_CHANCE) counters.classMisses++
        const statusHead = { header: header(gridFrameId), resetStamp: { ...firstStamp } }
        const { scansProcessed, scansSkipped, classMisses } = counters
        out.push({
            key: 'costmap/status',
            message: {
                ...statusHead,
                scansProcessed,
                scansSkipped,
                scansDropped: 0,
                classMisses,
                conflicts: 0,
                flags: 0,
                trustedRange: NaN,
                poseSource: 0,
                sourceMode: 0,
                lidarHealth: 0,
                cameraHealth: 0,
                imuHealth: 0,
                mapStamp: { ...firstStamp },
            },
        })

        out.push({ key: 'controller/status', message: controllerStatus({ header: header(BASE_LINK), resetStamp: { ...firstStamp } }) })
        if (goalChanged && goal) out.push({ key: 'planner/goal_pose', message: goalPose(goal, stampMs) })
        if (plannerRunning) out.push(...planMessages(grid, remembered, pose, header))
        return out
    }

    return {
        step,
        get timeMs() {
            return timeMs
        },
        get stampMs() {
            return EPOCH_SEC * 1000 + timeMs
        },
        setGoal({ x, y, yaw = 0 }) {
            pendingGoal = { x, y, yaw }
            return goalPose(pendingGoal, EPOCH_SEC * 1000 + timeMs + STEP_MS)
        },
        clearGoal() {
            pendingGoal = null
        },
        setPolicy,
        castScans(next) {
            cast = next
        },
        setMode(name) {
            const next = CONTROLLER_MODES[name]
            if (next !== undefined) controllerMode = next
        },
        setStop(held) {
            stopHeld = held === true
            if (stopHeld && goal) goalStopped = true
        },
        truth() {
            const discs = discsAt(timeMs).map(({ x, y, radius, heightM, classId }) => ({ x, y, radius, heightM, classId }))
            return { discs, walls: wallsNow(), robot: robotAt(timeMs / 1000) }
        },
    }
}
