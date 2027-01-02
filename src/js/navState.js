// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { CODECS, readGridLayer } from './navCodec.js'
import StampBuffer, { selectDerived } from './StampBuffer.js'
import { stampToMs } from './stamp.js'
import { createFrameTree } from './frameTree.js'
import { gridFrame } from './mapGeometry.js'
import { gridShares } from './gridImage.js'
import { hasDistortion } from './projection.js'
import { readField } from './pointcloud2.js'
import { obstaclesFromPoints, readPoints } from './navObstacles.js'

/** A planner status or grid older than this, by arrival time in ms, makes the planner state or the map stale. */
export const STALE_MS = 1000
/** Default `baseFrame` of createNavState: the module's frame. */
export const BASE_FRAME = 'base_link'

const AGE_HOLD_MS = 1000
const LAYER_MATCH_EPS = 1e-6
const PLANNER_KEYS = ['planner/plan', 'planner/corridor', 'planner/goal', 'planner/status']
const STAMPED_KEYS = ['costmap/costmap', 'costmap/pose', 'costmap/obstacles', 'costmap/status', ...PLANNER_KEYS]
const LATEST_KEYS = ['camera/info', 'model/info']
/** Keys of the messages createNavState's ingest takes. */
export const STATE_KEYS = Object.freeze([...STAMPED_KEYS, ...LATEST_KEYS, 'tf', 'tf_static', 'costmap/layers', 'controller/status'])
/** How long after its stamp a `tf` transform stands, in ms. */
export const TF_HOLD_MS = 1000
const TF_CAPACITY = 128
/** Bit of a costmap status's flags set while something close to the sensor hides much of its view. */
export const COSTMAP_FLAG_OBSTRUCTED = 8
/** How long after a costmap status its obstructed flag stands for grids without a status of their own, in ms. */
export const OBSTRUCTED_HOLD_MS = 500
const SHORT_PLAN_STATES = ['no_path', 'goal_blocked']
const NO_LABELS = Object.freeze([])

const msOf = (header) => stampToMs(header.stamp.sec, header.stamp.nanosec)

function mapStampOf(costmapStatus) {
    const stamp = costmapStatus?.mapStamp
    return stamp && (stamp.sec !== 0 || stamp.nanosec !== 0) ? stampToMs(stamp.sec, stamp.nanosec) : null
}

function check(key, message) {
    if (key === 'costmap/costmap') {
        const { width, height, resolution } = message.info
        if (message.data.length !== width * height || !(resolution > 0)) throw new RangeError('grid size')
    } else if (key === 'costmap/obstacles' && message.totalPoints > 0) {
        for (const field of message.fields) readField(message, message.totalPoints - 1, field)
    } else if (key === 'camera/info' && message.k.length !== 9) {
        throw new RangeError('camera matrix')
    }
}

/**
 * Heading about z of an orientation's x axis after a transform.
 * @param {Float64Array} m Column-major 4x4 transform.
 * @param {{x: number, y: number, z: number, w: number}} q Orientation before the transform.
 * @returns {number} Radians.
 */
function headingIn(m, q) {
    const x = 1 - 2 * (q.y * q.y + q.z * q.z)
    const y = 2 * (q.x * q.y + q.w * q.z)
    const z = 2 * (q.x * q.z - q.w * q.y)
    return Math.atan2(m[1] * x + m[5] * y + m[9] * z, m[0] * x + m[4] * y + m[8] * z)
}

function apply(m, p) {
    const z = p.z ?? 0
    return {
        x: m[0] * p.x + m[4] * p.y + m[8] * z + m[12],
        y: m[1] * p.x + m[5] * p.y + m[9] * z + m[13],
        z: m[2] * p.x + m[6] * p.y + m[10] * z + m[14],
    }
}

const sameValues = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
const near = (a, b) => Math.abs(a - b) <= LAYER_MATCH_EPS

function layerFits(layer, grid) {
    const { width, height, resolution, origin: { position: gp, orientation: gq } } = grid.info
    const { position: p, orientation: q } = layer.pose
    return layer.age?.length === width * height
        && layer.columnCount === width
        && near(layer.cellSize.x, resolution) && near(layer.cellSize.y, resolution)
        && layer.frameId === grid.header.frameId
        && near(p.x, gp.x) && near(p.y, gp.y) && near(p.z, gp.z)
        && near(q.x, gq.x) && near(q.y, gq.y) && near(q.z, gq.z) && near(q.w, gq.w)
}

function infoValues({ resolution, width, height, origin: { position: p, orientation: q } }) {
    return [resolution, width, height, p.x, p.y, p.z, q.x, q.y, q.z, q.w]
}

/**
 * Decoded navigation messages and the view model drawn for a display stamp.
 * @param {{now: function(): number, baseFrame?: string}} options Clock in ms used for arrival times; the module's
 *   frame (BASE_FRAME by default).
 * @returns {{ingest: function(string, ArrayBuffer): void, view: function((number|null), (string|null)=): object,
 *   controller: function(): {controllerStatus: (object|null), controllerState: string}, dropped: Object<string, number>,
 *   followTransforms: function({setStatic: function, push: function}): void, newestGridMs: (number|null),
 *   newestMapStampMs: (number|null)}}
 *   followTransforms gives a createTfTracks the transforms kept and each one received from then on. newestGridMs is
 *   the stamp in ms of the last grid received, null before one. newestMapStampMs is the mapStampMs
 *   of the last costmap status received that says one, null before one. ingest decodes the bytes of a key; bytes that do not decode, or a key outside
 *   STATE_KEYS, increment `dropped[key]` and change nothing else. view(displayStampMs, drawFrameId = null) returns
 *   `{grid, gridInfoFrame, floorZ, mapStale, age, shares, module, modulePoseMs, obstacles, points, labels, plan, corridor, goal, status,
 *   costmapStatus, mapStampMs, sensorObstructed, plannerState, planIncomplete, clearLength, controllerStatus, controllerState, frames, camera,
 *   missingFrames}`: stamped messages selected
 *   for the display stamp (the stamp of the last grid received when null), positions in metres in the drawing
 *   frame (the grid's frame unless drawFrameId is given). Display stamps passed to view must not go backwards: buffered messages
 *   an earlier stamp would need are dropped. The grid, planner status, plan, corridor and goal are the newest at or
 *   before the display stamp, held however old, and null or empty while every one received is newer. A planner
 *   status whose reset stamp differs from the one before it drops the planner messages stamped before it.
 *   plannerState is 'no_data' without a planner status, 'stale'
 *   when the last one arrived more than STALE_MS ago, otherwise the held status's state. plan and corridor are
 *   empty and goal is null when the state is 'no_data' or 'stale'. goal is `{x, y}` from `planner/goal`, null
 *   when that message's frame is ''. controllerStatus is the last `controller/status` received, null before
 *   one; controllerState is 'no_data' without one, 'stale' when it arrived more than STALE_MS ago, otherwise
 *   its state; controller() returns those two as they are when it is called. mapStampMs is the stamp in ms at
 *   which the map of costmapStatus began, null when it does not say. sensorObstructed is the COSTMAP_FLAG_OBSTRUCTED bit of costmapStatus, or without
 *   one of the newest costmap status up to OBSTRUCTED_HOLD_MS before the display stamp. mapStale is
 *   true when a grid has arrived and the last one arrived more than STALE_MS ago. age is the `age` field of the
 *   newest `costmap/layers` at or before the display stamp, held for 1000 ms or twice the layers' period if
 *   longer, and null unless the layer has the grid's columns, cell size (within 1e-6 m), frame and origin pose
 *   (within 1e-6) and one value per cell. floorZ is the height of the grid's origin in the grid's frame, metres,
 *   0 without a grid. module `{x, y, yaw}` is the position and heading in the drawing frame, metres and radians,
 *   of the `costmap/pose` that has the grid's stamp and frame, without one or while mapStale of the base frame, or
 *   null; modulePoseMs is that grid's stamp in ms when the pose was used, otherwise null; obstacle
 *   distances are measured from it, and are null without it. Each parent and child pair on `tf` takes its newest transform at or before the display stamp and is
 *   left out of the frame tree when that is more than TF_HOLD_MS older; `tf_static` transforms stay. Derived values (gridInfoFrame, shares, obstacles, points)
 *   are the same objects while their inputs are unchanged. missingFrames lists [drawing frame, other frame]
 *   pairs the frame tree cannot connect, whose items are left out.
 */
export function createNavState({ now, baseFrame = BASE_FRAME }) {
    const buffers = {}
    for (const key of STAMPED_KEYS) buffers[key] = new StampBuffer({ capacity: 32 })
    const layers = new StampBuffer({ capacity: 8 })
    const latest = {}
    const dropped = {}
    const frames = createFrameTree()
    const dynamic = new Map()
    const fixed = new Map()
    let tracks = null
    let resetStamp = null
    let statusArrivalMs = null
    let controllerStatus = null
    let controllerArrivalMs = null
    let gridArrivalMs = null
    let gridStampMs = null
    let newestMapStampMs = null
    let frameCache = null
    let sharesCache = null
    let obstacleCache = null

    function gridFrameOf(info) {
        const values = infoValues(info)
        if (!frameCache || !sameValues(frameCache.values, values)) frameCache = { values, frame: gridFrame(info) }
        return frameCache.frame
    }

    function sharesOf(grid, age) {
        if (!sharesCache || sharesCache.grid !== grid || sharesCache.age !== age) {
            const shares = gridShares({ data: grid.data, width: grid.info.width, height: grid.info.height }, age)
            sharesCache = { grid, age, shares }
        }
        return sharesCache.shares
    }

    function obstaclesOf(cloud, labels, matrix, module) {
        const c = obstacleCache
        const sameCloud = c !== null && c.cloud === cloud
        if (sameCloud && c.labels === labels && c.module?.x === module?.x && c.module?.y === module?.y && sameValues(c.matrix, matrix)) return c
        const raw = sameCloud ? c.raw : readPoints(cloud)
        const obstacles = obstaclesFromPoints(cloud, labels, null, raw).map((o) => {
            const q = apply(matrix, o.position)
            const distance = module ? Math.hypot(q.x - module.x, q.y - module.y) : null
            return { ...o, position: { x: q.x, y: q.y }, distance }
        })
        if (module) obstacles.sort((a, b) => a.distance - b.distance)
        const points = raw.map((p) => ({ ...apply(matrix, p), classId: p.classId }))
        obstacleCache = { cloud, labels, module, matrix, raw, obstacles, points }
        return obstacleCache
    }

    function held(key, stampMs) {
        const buffer = buffers[key]
        const entry = stampMs == null ? buffer.entries.at(-1) : buffer.atOrBefore(stampMs, Infinity)
        return entry?.value ?? null
    }

    function startEpoch(status) {
        const { sec, nanosec } = status.resetStamp
        const changed = resetStamp !== null && (resetStamp.sec !== sec || resetStamp.nanosec !== nanosec)
        resetStamp = { sec, nanosec }
        if (changed) for (const key of PLANNER_KEYS) buffers[key].dropBefore(msOf(status.header))
    }

    function followStatic({ header, childFrameId, translation, rotation }) {
        tracks?.setStatic(header.frameId, childFrameId, translation, rotation)
    }

    function followDynamic({ header, childFrameId, translation, rotation }) {
        tracks?.push(header.frameId, childFrameId, msOf(header), translation, rotation)
    }

    function followTransforms(next) {
        tracks = next
        for (const message of fixed.values()) followStatic(message)
        for (const { buffer } of dynamic.values()) for (const { value } of buffer.entries) followDynamic(value)
    }

    function store(key, message) {
        if (key === 'tf_static') {
            frames.set(message.header.frameId, message.childFrameId, message.translation, message.rotation)
            fixed.set(JSON.stringify([message.header.frameId, message.childFrameId]), message)
            followStatic(message)
        } else if (key === 'tf') {
            const parent = message.header.frameId
            const child = message.childFrameId
            const pair = JSON.stringify([parent, child])
            if (!dynamic.has(pair)) dynamic.set(pair, { parent, child, buffer: new StampBuffer({ capacity: TF_CAPACITY }) })
            dynamic.get(pair).buffer.push(msOf(message.header), message)
            followDynamic(message)
        } else if (key === 'costmap/layers') {
            const { header: { frameId }, pose, columnCount, cellSize } = message
            layers.push(msOf(message.header), { age: readGridLayer(message, 'age'), frameId, pose, columnCount, cellSize })
        } else if (key === 'controller/status') {
            controllerStatus = message
            controllerArrivalMs = now()
        } else if (LATEST_KEYS.includes(key)) {
            latest[key] = message
        } else {
            if (key === 'planner/status') startEpoch(message)
            buffers[key].push(msOf(message.header), message)
            if (key === 'planner/status') statusArrivalMs = now()
            if (key === 'costmap/status') newestMapStampMs = mapStampOf(message) ?? newestMapStampMs
            if (key === 'costmap/costmap') {
                gridStampMs = msOf(message.header)
                gridArrivalMs = now()
            }
        }
    }

    function ingest(key, bytes) {
        try {
            if (!STATE_KEYS.includes(key)) throw new RangeError(`no use for ${key}`)
            const message = CODECS[key].decode(bytes)
            check(key, message)
            store(key, message)
        } catch {
            dropped[key] = (dropped[key] ?? 0) + 1
        }
    }

    function controller() {
        let controllerState = controllerStatus?.state ?? 'no_data'
        if (controllerStatus && now() - controllerArrivalMs > STALE_MS) controllerState = 'stale'
        return { controllerStatus, controllerState }
    }

    function view(displayStampMs, drawFrameId = null) {
        const stampMs = displayStampMs ?? gridStampMs
        const pick = (key) => selectDerived(buffers[key], stampMs)?.value ?? null

        if (stampMs != null) {
            for (const { parent, child, buffer } of dynamic.values()) {
                const transform = buffer.atOrBefore(stampMs, TF_HOLD_MS)?.value
                if (transform) frames.set(parent, child, transform.translation, transform.rotation)
                else frames.remove(parent, child)
            }
        }

        const grid = held('costmap/costmap', stampMs)
        const gridInfoFrame = grid ? gridFrameOf(grid.info) : null
        const drawFrame = drawFrameId ?? grid?.header.frameId ?? null
        const mapStale = gridArrivalMs !== null && now() - gridArrivalMs > STALE_MS
        const ageHoldMs = Math.max(AGE_HOLD_MS, 2 * (layers.periodMs() ?? 0))
        const layer = stampMs == null ? null : layers.atOrBefore(stampMs, ageHoldMs)?.value
        const age = grid && layer && layerFits(layer, grid) ? layer.age : null
        const shares = grid ? sharesOf(grid, age) : null

        const missingFrames = []
        const matrixTo = (frameId) => {
            if (drawFrame === null) return null
            const m = frames.matrix(drawFrame, frameId)
            if (!m && !missingFrames.some(([a, b]) => a === drawFrame && b === frameId)) missingFrames.push([drawFrame, frameId])
            return m
        }
        const placed = (frameId, points) => {
            const m = matrixTo(frameId)
            return m ? points.map((p) => {
                const q = apply(m, p)
                return { x: q.x, y: q.y }
            }) : []
        }
        const baseMatrix = matrixTo(baseFrame)
        const gridPose = grid && !mapStale ? buffers['costmap/pose'].exact(msOf(grid.header))?.value : null
        const poseMatrix = gridPose && gridPose.header.frameId === grid.header.frameId ? matrixTo(gridPose.header.frameId) : null
        let module = null
        let modulePoseMs = null
        if (poseMatrix) {
            modulePoseMs = msOf(grid.header)
            const { x, y } = apply(poseMatrix, gridPose.pose.position)
            module = { x, y, yaw: headingIn(poseMatrix, gridPose.pose.orientation) }
        } else if (baseMatrix) {
            module = { x: baseMatrix[12], y: baseMatrix[13], yaw: Math.atan2(baseMatrix[1], baseMatrix[0]) }
        }

        const status = held('planner/status', stampMs)
        let plannerState = status?.state ?? 'no_data'
        if (statusArrivalMs === null) plannerState = 'no_data'
        else if (now() - statusArrivalMs > STALE_MS) plannerState = 'stale'
        const live = plannerState !== 'no_data' && plannerState !== 'stale'

        const planMessage = live ? held('planner/plan', stampMs) : null
        const plan = planMessage ? placed(planMessage.header.frameId, planMessage.poses.map((p) => p.pose.position)) : []
        const corridorMessage = live ? held('planner/corridor', stampMs) : null
        const corridor = corridorMessage ? placed(corridorMessage.header.frameId, corridorMessage.points) : []

        const costmapStatus = pick('costmap/status')
        const flagStatus = costmapStatus ?? (stampMs == null ? null : buffers['costmap/status'].atOrBefore(stampMs, OBSTRUCTED_HOLD_MS)?.value)
        let goal = null
        const goalMessage = live ? held('planner/goal', stampMs) : null
        if (goalMessage && goalMessage.header.frameId !== '') {
            const m = matrixTo(goalMessage.header.frameId)
            if (m) {
                const p = apply(m, goalMessage.pose.position)
                goal = { x: p.x, y: p.y }
            }
        }

        const labels = latest['model/info'] ?? NO_LABELS
        const cloud = pick('costmap/obstacles')
        const cloudMatrix = cloud ? matrixTo(cloud.header.frameId) : null
        const { obstacles, points } = cloudMatrix ? obstaclesOf(cloud, labels, cloudMatrix, module) : { obstacles: [], points: [] }

        const info = latest['camera/info']
        let camera = null
        if (info) {
            const { k } = info
            camera = {
                k: { fx: k[0], fy: k[4], cx: k[2], cy: k[5] },
                width: info.width,
                height: info.height,
                frameId: info.header.frameId,
                distorted: hasDistortion(info.d),
            }
            matrixTo(camera.frameId)
        }

        return {
            grid,
            gridInfoFrame,
            floorZ: grid ? grid.info.origin.position.z : 0,
            mapStale,
            age,
            shares,
            module,
            modulePoseMs,
            obstacles,
            points,
            labels,
            plan,
            planIncomplete: plan.length > 1 && SHORT_PLAN_STATES.includes(plannerState),
            corridor,
            goal,
            status,
            costmapStatus,
            mapStampMs: mapStampOf(costmapStatus),
            sensorObstructed: ((flagStatus?.flags ?? 0) & COSTMAP_FLAG_OBSTRUCTED) !== 0,
            plannerState,
            clearLength: live && Number.isFinite(status?.knownFreeLength) ? status.knownFreeLength : 0,
            ...controller(),
            frames,
            camera,
            missingFrames,
        }
    }

    return {
        ingest,
        view,
        controller,
        dropped,
        followTransforms,
        get newestGridMs() {
            return gridStampMs
        },
        get newestMapStampMs() {
            return newestMapStampMs
        },
    }
}
