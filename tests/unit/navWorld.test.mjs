// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { castScan } from '../../src/js/mockCloud.js'
import {
    createWorld, STEP_MS, EPOCH_SEC, UNCLASSIFIED, MODEL_LABELS, FOOTPRINT_CLEAR_M,
} from '../../src/js/navWorld.js'
import { AGE_NEVER, CODECS, readGridLayer } from '../../src/js/navCodec.js'
import { gridFrame } from '../../src/js/mapGeometry.js'
import { tfToMatrix } from '../../src/js/projection.js'
import { CONTROLLER_MODE, CONTROLLER_OWNER, CONTROLLER_VERDICT, POINT_FIELD_DATATYPE, REASON_CODE, ROBOT_MODE } from '../../src/js/vocabulary.js'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

function makeScene(extra = {}) {
    return {
        grid: { resolution: 0.1, width: 40, height: 40, originX: -0.3, originY: -2 },
        gridFrameId: 'base_footprint',
        sensor: { fovRad: (120 * Math.PI) / 180, rangeM: 4 },
        camera: { width: 640, height: 480, fx: 500, fy: 500, cx: 320, cy: 240, heightM: 1.5, pitchRad: 0.25, d: [0, 0, 0, 0, 0] },
        people: [{ classId: 0, radius: 0.3, speed: 1, waypoints: [{ x: 3, y: -1.8 }, { x: 3, y: 1.8 }], loop: true }],
        robot: null,
        goal: { x: 3.5, y: 0 },
        events: [],
        policy: { memory: 'hold', holdS: 5, planThroughRemembered: true },
        ...extra,
    }
}

const standing = (x, y, startS = 0) => ({ classId: 0, radius: 0.3, speed: 0, waypoints: [{ x, y }], loop: false, startS, static: true })

function steps(world, count) {
    const out = []
    for (let i = 0; i < count; i++) out.push(world.step())
    return out
}

const find = (messages, key) => messages.find((m) => m.key === key)?.message

function lastOf(stepList, key) {
    for (let i = stepList.length - 1; i >= 0; i--) {
        const message = find(stepList[i], key)
        if (message) return message
    }
    return undefined
}

function costAt(grid, x, y) {
    const cell = gridFrame(grid.info).pointToCell(x, y)
    return grid.data[cell.row * grid.info.width + cell.col]
}

function ageAt(grid, layers, x, y) {
    const cell = gridFrame(grid.info).pointToCell(x, y)
    return readGridLayer(layers, 'age')[cell.row * grid.info.width + cell.col]
}

const stampOf = (ms) => ({ sec: Math.floor(ms / 1000), nanosec: (ms % 1000) * 1e6 })

test('the same scene and seed give the same messages', () => {
    const a = steps(createWorld(makeScene(), { seed: 7 }), 20)
    const b = steps(createWorld(makeScene(), { seed: 7 }), 20)
    assert.deepEqual(a, b)
})

test('a different seed changes the points', () => {
    const a = lastOf(steps(createWorld(makeScene(), { seed: 1 }), 20), 'costmap/obstacles')
    const b = lastOf(steps(createWorld(makeScene(), { seed: 2 }), 20), 'costmap/obstacles')
    assert.ok(a.points.length > 0)
    assert.notDeepEqual(a.points, b.points)
})

test('cells behind a person are not observed', () => {
    const world = createWorld(makeScene({ people: [standing(2, 0, 0.2)] }))
    const run = steps(world, 5)
    const grid = lastOf(run, 'costmap/costmap')
    const layers = lastOf(run, 'costmap/layers')
    assert.ok(ageAt(grid, layers, 3, 0) > 0)
    assert.equal(ageAt(grid, layers, 2, 1), 0)
    assert.equal(costAt(grid, 2, 0), 100)
})

test('cells beside a person with a clear ray to their centre are observed', () => {
    const world = createWorld(makeScene({
        people: [standing(2, 0)],
        policy: { memory: 'forget', holdS: 5, planThroughRemembered: true },
    }))
    const run = steps(world, 5)
    const grid = lastOf(run, 'costmap/costmap')
    const layers = lastOf(run, 'costmap/layers')
    const frame = gridFrame(grid.info)
    for (const y of [0.25, -0.25]) {
        const cell = frame.pointToCell(1.75, y)
        const centre = frame.cellToPoint(cell.col, cell.row)
        close(centre.x, 1.75, 1e-6)
        close(centre.y, y, 1e-6)
        assert.ok(costAt(grid, 1.75, y) > 0, `cost at 1.75, ${y}`)
        assert.equal(ageAt(grid, layers, 1.75, y), 0, `age at 1.75, ${y}`)
    }
    assert.equal(costAt(grid, 2.5, 0), -1)
})

test('a disc whose angular span crosses ±π shadows both sides', () => {
    const world = createWorld(makeScene({
        grid: { resolution: 0.1, width: 40, height: 40, originX: -2, originY: -2 },
        gridFrameId: 'odom',
        people: [standing(0, 0)],
        goal: null,
        robot: { speed: 1, waypoints: [{ x: 1.5, y: 0 }, { x: 1, y: 0 }] },
    }))
    const run = steps(world, 10)
    assert.deepEqual(world.truth().robot, { x: 1, y: 0, yaw: Math.PI })
    const grid = lastOf(run, 'costmap/costmap')
    const layers = lastOf(run, 'costmap/layers')
    for (const y of [0.05, -0.05]) {
        assert.equal(costAt(grid, -0.65, y), -1, `cost at -0.65, ${y}`)
        assert.equal(ageAt(grid, layers, -0.65, y), AGE_NEVER, `age at -0.65, ${y}`)
    }
    assert.equal(ageAt(grid, layers, -0.65, 0.95), 0)
})

test('a disc containing the sensor shadows everything outside it and the footprint', () => {
    const world = createWorld(makeScene({ people: [standing(0, 0)] }))
    const run = steps(world, 5)
    const grid = lastOf(run, 'costmap/costmap')
    const layers = lastOf(run, 'costmap/layers')
    assert.equal(costAt(grid, 0.05, 0.05), 100)
    assert.equal(ageAt(grid, layers, 0.45, 0), 0)
    for (const [x, y] of [[2, 0], [1.5, 1], [3, -1]]) {
        assert.equal(costAt(grid, x, y), -1, `cost at ${x}, ${y}`)
        assert.equal(ageAt(grid, layers, x, y), AGE_NEVER, `age at ${x}, ${y}`)
    }
})

test('the status counters do not depend on what the sensor sees', () => {
    const counters = (people) => {
        const status = lastOf(steps(createWorld(makeScene({ people }), { seed: 3 }), 400), 'costmap/status')
        return [status.scansProcessed, status.scansSkipped, status.classMisses]
    }
    const empty = counters([])
    assert.ok(empty[1] > 0 && empty[2] > 0)
    assert.deepEqual(counters([standing(2, 0), standing(3, 1)]), empty)
})

test('forget turns a shadowed cell unknown at once', () => {
    const world = createWorld(makeScene({
        people: [standing(2, 0, 1)],
        policy: { memory: 'forget', holdS: 5, planThroughRemembered: true },
    }))
    const run = steps(world, 10)
    assert.equal(costAt(lastOf(run.slice(0, 9), 'costmap/costmap'), 3, 0), 0)
    assert.equal(costAt(lastOf(run, 'costmap/costmap'), 3, 0), -1)
})

test('hold keeps it for holdS then unknown', () => {
    const world = createWorld(makeScene({
        people: [standing(2, 0, 1)],
        policy: { memory: 'hold', holdS: 1, planThroughRemembered: true },
    }))
    const run = steps(world, 20)
    for (let i = 9; i < 19; i++) assert.equal(costAt(find(run[i], 'costmap/costmap'), 3, 0), 0, `step ${i + 1}`)
    assert.equal(costAt(find(run[19], 'costmap/costmap'), 3, 0), -1)
    close(ageAt(find(run[19], 'costmap/costmap'), find(run[19], 'costmap/layers'), 3, 0), 1.1, 1e-6)
})

test('always keeps it', () => {
    const world = createWorld(makeScene({
        people: [standing(2, 0, 1)],
        policy: { memory: 'always', holdS: 1, planThroughRemembered: true },
    }))
    const run = steps(world, 60)
    assert.equal(costAt(lastOf(run, 'costmap/costmap'), 3, 0), 0)
    assert.ok(ageAt(lastOf(run, 'costmap/costmap'), lastOf(run, 'costmap/layers'), 3, 0) > 4.5)
})

test('setPolicy changes the memory on the next step', () => {
    const world = createWorld(makeScene({ people: [standing(2, 0, 1)] }))
    steps(world, 12)
    assert.equal(costAt(find(world.step(), 'costmap/costmap'), 3, 0), 0)
    world.setPolicy({ memory: 'forget' })
    assert.equal(costAt(find(world.step(), 'costmap/costmap'), 3, 0), -1)
})

test('cells outside the wedge are never seen', () => {
    const run = steps(createWorld(makeScene()), 10)
    const grid = lastOf(run, 'costmap/costmap')
    const layers = lastOf(run, 'costmap/layers')
    for (const [x, y] of [[-0.25, 1], [0.2, 1.8], [0.2, -1.8]]) {
        assert.equal(costAt(grid, x, y), -1, `cost at ${x}, ${y}`)
        assert.equal(ageAt(grid, layers, x, y), AGE_NEVER, `age at ${x}, ${y}`)
    }
})

test('cells under the module are seen and free', () => {
    const scene = makeScene({ grid: { resolution: 0.1, width: 40, height: 40, originX: -2, originY: -2 }, people: [] })
    const run = steps(createWorld(scene), 5)
    const grid = lastOf(run, 'costmap/costmap')
    const layers = lastOf(run, 'costmap/layers')
    assert.ok(Math.hypot(0.3, 0) <= FOOTPRINT_CLEAR_M)
    assert.equal(costAt(grid, -0.3, 0), 0)
    assert.equal(ageAt(grid, layers, -0.3, 0), 0)
    assert.equal(costAt(grid, -1.5, 0), -1)
    assert.equal(ageAt(grid, layers, -1.5, 0), AGE_NEVER)
})

test('obstacle points carry every field and a person class', () => {
    const world = createWorld(makeScene({ people: [standing(2, 0)] }))
    const cloud = find(world.step(), 'costmap/obstacles')
    const { FLOAT32, UINT8, UINT16, UINT32 } = POINT_FIELD_DATATYPE
    assert.deepEqual(cloud.fields, [
        { name: 'x', datatype: FLOAT32, count: 1 },
        { name: 'y', datatype: FLOAT32, count: 1 },
        { name: 'z', datatype: FLOAT32, count: 1 },
        { name: 'reflect', datatype: UINT8, count: 1 },
        { name: 'vision_class', datatype: UINT16, count: 1 },
        { name: 'instance_id', datatype: UINT16, count: 1 },
        { name: 'provenance', datatype: UINT8, count: 1 },
        { name: 'height', datatype: FLOAT32, count: 1 },
        { name: 'cluster_id', datatype: UINT32, count: 1 },
        { name: 'track_id', datatype: UINT32, count: 1 },
    ])
    assert.equal(cloud.header.frameId, 'base_footprint')
    assert.equal(cloud.points.length, 40)
    for (const p of cloud.points) {
        for (const f of cloud.fields) assert.ok(Number.isFinite(p[f.name]), f.name)
        assert.ok(p.x < 2 && Math.hypot(p.x - 2, p.y) < 0.4, `${p.x}, ${p.y}`)
        assert.equal(p.cluster_id, 1)
        assert.equal(p.instance_id, 1)
        assert.equal(p.track_id, 1)
        assert.ok(p.vision_class === 0 || p.vision_class === UNCLASSIFIED)
    }
    assert.ok(cloud.points.some((p) => MODEL_LABELS[p.vision_class] === 'person'))
})

test('a person in the shadow of another gives no points', () => {
    const world = createWorld(makeScene({ people: [standing(1.5, 0), standing(3, 0)] }))
    const cloud = find(world.step(), 'costmap/obstacles')
    assert.ok(cloud.points.length > 0)
    assert.ok(cloud.points.every((p) => p.cluster_id === 1))
})

test('every message encodes with its codec', () => {
    const world = createWorld(makeScene({ gridFrameId: 'odom', robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } }))
    world.castScans(castScan)
    const keys = new Set()
    for (let i = 0; i < 31; i++) {
        for (const { key, message } of world.step()) {
            keys.add(key)
            const bytes = CODECS[key].encode(message)
            assert.doesNotThrow(() => CODECS[key].decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), key)
        }
    }
    assert.deepEqual([...keys].sort(), Object.keys(CODECS).sort())
})

test('cadence of the published keys', () => {
    const run = steps(createWorld(makeScene()), 31)
    const stepsWith = (key) => run.flatMap((messages, i) => (find(messages, key) ? [i + 1] : []))
    assert.deepEqual(stepsWith('costmap/layers'), [5, 10, 15, 20, 25, 30])
    assert.deepEqual(stepsWith('camera/info'), [1, 30])
    assert.deepEqual(stepsWith('model/info'), [1, 30])
    assert.equal(run[0].filter((m) => m.key === 'tf_static').length, 2)
    assert.deepEqual(stepsWith('planner/goal_pose'), [1])
    assert.equal(stepsWith('costmap/costmap').length, 31)
    assert.equal(stepsWith('planner/status').length, 31)
    assert.equal(stepsWith('controller/status').length, 31)
})

test('a goal set through the world appears on planner/goal_pose and in a valid plan', () => {
    const world = createWorld(makeScene({ people: [], goal: null, planner: { planningUpdates: 0, replanningUpdates: 0 } }))
    const before = steps(world, 3)
    assert.equal(lastOf(before, 'planner/status').state, 'no_goal')
    assert.deepEqual(lastOf(before, 'planner/plan').poses, [])
    assert.deepEqual(lastOf(before, 'planner/corridor').points, [])

    const pose = world.setGoal({ x: 3.5, y: 0.5, yaw: 0.3 })
    assert.deepEqual(pose.header, { stamp: stampOf(world.stampMs + STEP_MS), frameId: 'base_footprint' })
    close(pose.pose.orientation.z, Math.sin(0.15))
    close(pose.pose.orientation.w, Math.cos(0.15))

    const messages = world.step()
    assert.deepEqual(find(messages, 'planner/goal_pose'), pose)
    const status = find(messages, 'planner/status')
    assert.equal(status.state, 'following')
    assert.ok(status.knownFreeLength > 3)
    assert.equal(status.plans, 1)
    assert.deepEqual(status.header.stamp, find(messages, 'costmap/costmap').header.stamp)
    assert.deepEqual(status.resetStamp, stampOf(EPOCH_SEC * 1000 + STEP_MS))
    const plan = find(messages, 'planner/plan')
    const end = plan.poses[plan.poses.length - 1].pose.position
    assert.deepEqual(end, { x: 3.5, y: 0.5, z: 0 })
    const { x: qx, y: qy, z: qz, w: qw } = plan.poses[0].pose.orientation
    const first = plan.poses[0].pose.position
    const next = plan.poses[1].pose.position
    close(Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz)), Math.atan2(next.y - first.y, next.x - first.x))
    assert.ok(find(messages, 'planner/corridor').points.length > 0)
    assert.equal(find(world.step(), 'planner/goal_pose'), undefined)

    world.clearGoal()
    assert.equal(find(world.step(), 'planner/status').state, 'no_goal')
})

test('the goal is published with each plan, with an empty frame when there is none', () => {
    const world = createWorld(makeScene({ people: [], goal: null, planner: { planningUpdates: 0, replanningUpdates: 0 } }))
    const before = world.step()
    assert.deepEqual(find(before, 'planner/goal').header, { stamp: find(before, 'planner/plan').header.stamp, frameId: '' })

    world.setGoal({ x: 3.5, y: 0.5, yaw: 0.3 })
    const messages = world.step()
    assert.deepEqual(find(messages, 'planner/goal').header, find(messages, 'planner/plan').header)
    assert.deepEqual(find(messages, 'planner/goal').pose, { position: { x: 3.5, y: 0.5, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } })
    assert.deepEqual(find(world.step(), 'planner/goal').pose.position, { x: 3.5, y: 0.5, z: 0 })
})

test('stopPlanner stops planner messages', () => {
    const world = createWorld(makeScene({ events: [{ atS: 1, type: 'stopPlanner' }, { atS: 2, type: 'startPlanner' }] }))
    const run = steps(world, 25)
    const planned = run.map((messages) => ['planner/plan', 'planner/corridor', 'planner/status'].filter((k) => find(messages, k)).length)
    assert.deepEqual(planned.slice(0, 9), Array(9).fill(3))
    assert.deepEqual(planned.slice(9, 19), Array(10).fill(0))
    assert.deepEqual(planned.slice(19), Array(6).fill(3))
    assert.ok(run.every((messages) => find(messages, 'costmap/costmap')))
})

test('goal events set and clear the goal', () => {
    const world = createWorld(makeScene({
        goal: null,
        events: [{ atS: 0.5, type: 'setGoal', x: 3.5, y: 0 }, { atS: 1, type: 'clearGoal' }],
    }))
    const run = steps(world, 10)
    assert.equal(find(run[3], 'planner/status').state, 'no_goal')
    assert.deepEqual(find(run[4], 'planner/goal_pose').pose.position, { x: 3.5, y: 0, z: 0 })
    assert.notEqual(find(run[4], 'planner/status').state, 'no_goal')
    assert.equal(find(run[9], 'planner/status').state, 'no_goal')
})

test('stamps advance 100 ms per step', () => {
    const world = createWorld(makeScene())
    assert.equal(world.timeMs, 0)
    assert.equal(world.stampMs, EPOCH_SEC * 1000)
    for (let i = 1; i <= 12; i++) {
        const messages = world.step()
        assert.equal(world.timeMs, i * STEP_MS)
        assert.equal(world.stampMs, EPOCH_SEC * 1000 + i * STEP_MS)
        for (const { key, message } of messages) {
            assert.deepEqual(message.header.stamp, stampOf(world.stampMs), key)
        }
    }
})

test('the camera looks forward and down by pitchRad', () => {
    const scene = makeScene()
    const messages = createWorld(scene).step()
    const camera = messages.find((m) => m.key === 'tf_static' && m.message.childFrameId === 'camera_optical').message
    assert.equal(camera.header.frameId, 'base_link')
    const m = tfToMatrix(camera.translation, camera.rotation)
    const p = scene.camera.pitchRad
    close(m[8], Math.cos(p))
    close(m[9], 0)
    close(m[10], -Math.sin(p))
    const info = find(messages, 'camera/info')
    assert.equal(info.header.frameId, 'camera_optical')
    assert.deepEqual([...info.k], [500, 0, 320, 0, 500, 240, 0, 0, 1])
    const tf = messages.filter((m) => m.key === 'tf').map((m) => m.message)
    assert.deepEqual(tf.map((t) => [t.header.frameId, t.childFrameId]), [['base_link', 'base_footprint']])
    assert.equal(tf[0].translation.z, -1.5)
})

test('a robot moves base_link in the grid frame and carries the sensor', () => {
    const scene = makeScene({
        gridFrameId: 'odom',
        people: [],
        goal: null,
        robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] },
    })
    const world = createWorld(scene)
    const run = steps(world, 5)
    const odom = run[4].find((m) => m.key === 'tf' && m.message.childFrameId === 'base_link').message
    assert.equal(odom.header.frameId, 'odom')
    close(odom.translation.x, 0)
    close(odom.translation.y, 0.5)
    close(odom.translation.z, 1.5)
    close(odom.rotation.z, Math.sin(Math.PI / 4))
    assert.deepEqual(world.truth().robot, { x: 0, y: 0.5, yaw: Math.PI / 2 })
    assert.equal(find(run[4], 'costmap/costmap').header.frameId, 'odom')
    assert.equal(costAt(find(run[4], 'costmap/costmap'), 0.05, 1.5), 0)
})

test('truth lists the people present', () => {
    const world = createWorld(makeScene({ people: [standing(2, 0, 1), { ...standing(1, 1), heightM: 1.2, classId: 2 }] }))
    world.step()
    assert.deepEqual(world.truth().discs, [{ x: 1, y: 1, radius: 0.3, heightM: 1.2, classId: 2 }])
    assert.deepEqual(world.truth().robot, { x: 0, y: 0, yaw: 0 })
    steps(world, 10)
    assert.equal(world.truth().discs.length, 2)
})

test('the planner reports planning for three updates unless the scene says otherwise', () => {
    const states = (world) => steps(world, 5).map((m) => find(m, 'planner/status').state)
    assert.deepEqual(states(createWorld(makeScene({ people: [] }))), ['planning', 'planning', 'planning', 'following', 'following'])
    const quick = createWorld(makeScene({ people: [], planner: { planningUpdates: 1 } }))
    assert.deepEqual(states(quick), ['planning', 'following', 'following', 'following', 'following'])
})

test('a goal the planner refuses is published as goal_blocked', () => {
    const world = createWorld(makeScene({ people: [], goal: null }))
    world.step()
    world.setGoal({ x: 0.2, y: 0 })
    assert.equal(find(world.step(), 'planner/status').state, 'goal_blocked')
})

test('status figures the world does not model carry the unknown value', () => {
    const messages = createWorld(makeScene()).step()
    const planner = find(messages, 'planner/status')
    assert.equal(planner.inputsSkipped, 0)
    assert.ok(Number.isNaN(planner.speedLimit))
    assert.ok(Number.isNaN(planner.timeToCollision))
    assert.equal(planner.speedLimitTerm, 0)
    const { header, resetStamp, scansProcessed, scansSkipped, classMisses, trustedRange, mapStamp, ...rest } = find(messages, 'costmap/status')
    assert.deepEqual(mapStamp, resetStamp)
    assert.deepEqual(header.stamp, find(messages, 'costmap/costmap').header.stamp)
    assert.deepEqual(resetStamp, header.stamp)
    assert.equal(scansProcessed, 1)
    assert.ok(scansSkipped <= 1 && classMisses <= 1)
    assert.ok(Number.isNaN(trustedRange))
    assert.deepEqual(rest, {
        scansDropped: 0, conflicts: 0, flags: 0, poseSource: 0, sourceMode: 0, lidarHealth: 0, cameraHealth: 0, imuHealth: 0,
    })
})

test('a robot\'s pose in the grid frame is sent before each grid, with its stamp', () => {
    const scene = makeScene({
        gridFrameId: 'odom',
        people: [],
        goal: null,
        robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] },
    })
    const run = steps(createWorld(scene), 5)
    for (const messages of run) {
        const keys = messages.map((m) => m.key)
        assert.ok(keys.includes('costmap/pose'))
        assert.ok(keys.indexOf('costmap/pose') < keys.indexOf('costmap/costmap'))
        assert.deepEqual(find(messages, 'costmap/pose').header, find(messages, 'costmap/costmap').header)
    }
    const { pose } = find(run[4], 'costmap/pose')
    close(pose.position.x, 0)
    close(pose.position.y, 0.5)
    close(pose.position.z, 0)
    close(pose.orientation.z, Math.sin(Math.PI / 4))
    close(pose.orientation.w, Math.cos(Math.PI / 4))
})

test('without a robot no pose is sent', () => {
    const run = steps(createWorld(makeScene()), 3)
    assert.ok(run.every((messages) => !messages.some((m) => m.key === 'costmap/pose')))
})

test('a world without a robot reports the robot offline, idle without a goal and paused with one', () => {
    const world = createWorld(makeScene({ people: [], goal: null }))
    const idle = find(world.step(), 'controller/status')
    assert.deepEqual([idle.header.frameId, idle.mode, idle.state, idle.robotMode], ['base_link', CONTROLLER_MODE.DRIVE, 'idle', ROBOT_MODE.UNKNOWN])
    assert.equal(idle.reason, undefined)
    assert.deepEqual(idle.resetStamp, stampOf(EPOCH_SEC * 1000 + STEP_MS))

    world.setGoal({ x: 3, y: 0 })
    const messages = world.step()
    const paused = find(messages, 'controller/status')
    assert.deepEqual([paused.state, paused.robotMode, paused.reason.code], ['paused', ROBOT_MODE.UNKNOWN, REASON_CODE.NOT_IN_AUTO])
    assert.deepEqual(paused.header.stamp, find(messages, 'costmap/costmap').header.stamp)

    world.clearGoal()
    assert.equal(find(world.step(), 'controller/status').state, 'idle')
})

test('a world with a robot reports it in AUTO, following while a goal is held', () => {
    const world = createWorld(makeScene({ gridFrameId: 'odom', people: [], robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } }))
    const following = find(world.step(), 'controller/status')
    assert.deepEqual(
        [following.mode, following.state, following.robotMode, following.verdict],
        [CONTROLLER_MODE.DRIVE, 'following', ROBOT_MODE.AUTO, CONTROLLER_VERDICT.ADMIT],
    )
    assert.equal(following.reason, undefined)
    world.clearGoal()
    const idle = find(world.step(), 'controller/status')
    assert.deepEqual([idle.state, idle.robotMode, idle.verdict], ['idle', ROBOT_MODE.AUTO, undefined])
})

test('a world in preview reports the mode, idle with the reason while a goal is held', () => {
    const world = createWorld(makeScene({ gridFrameId: 'odom', people: [], robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } }))
    assert.equal(find(world.step(), 'controller/status').state, 'following')
    world.setMode('preview')
    const preview = find(world.step(), 'controller/status')
    assert.deepEqual([preview.mode, preview.state, preview.reason.code, preview.verdict], [CONTROLLER_MODE.PREVIEW, 'idle', REASON_CODE.PREVIEW, undefined])
    world.clearGoal()
    const empty = find(world.step(), 'controller/status')
    assert.deepEqual([empty.mode, empty.state, empty.reason], [CONTROLLER_MODE.PREVIEW, 'idle', undefined])
})

test('a world switched back to drive follows the goal it holds', () => {
    const world = createWorld(makeScene({ gridFrameId: 'odom', people: [], robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } }))
    world.step()
    world.setMode('preview')
    world.step()
    world.setMode('drive')
    const held = find(world.step(), 'controller/status')
    assert.deepEqual([held.mode, held.state, held.verdict, held.reason], [CONTROLLER_MODE.DRIVE, 'following', CONTROLLER_VERDICT.ADMIT, undefined])
})

test('a world given a mode that is not a drive mode keeps its mode', () => {
    const world = createWorld(makeScene({ people: [], goal: null }))
    world.setMode('watch')
    assert.equal(find(world.step(), 'controller/status').mode, CONTROLLER_MODE.DRIVE)
})

test('a world with its stop held reports the operator stop and ends its goal', () => {
    const world = createWorld(makeScene({ gridFrameId: 'odom', people: [], robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } }))
    assert.equal(find(world.step(), 'controller/status').state, 'following')
    world.setStop(true)
    const held = find(world.step(), 'controller/status')
    assert.deepEqual([held.state, held.owner, held.reason.code, held.verdict], ['idle', CONTROLLER_OWNER.OPERATOR_STOP, REASON_CODE.OPERATOR_STOP, undefined])
    world.setStop(false)
    const released = find(world.step(), 'controller/status')
    assert.deepEqual([released.state, released.owner, released.reason.code], ['idle', undefined, REASON_CODE.OPERATOR_STOP])
    world.setGoal({ x: 3, y: 0 })
    const driving = find(world.step(), 'controller/status')
    assert.deepEqual([driving.state, driving.owner, driving.reason], ['following', undefined, undefined])
})

test('a goal set while the stop is held is not followed when it is released', () => {
    const world = createWorld(makeScene({ gridFrameId: 'odom', people: [], goal: null, robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } }))
    world.setStop(true)
    const empty = find(world.step(), 'controller/status')
    assert.deepEqual([empty.state, empty.owner, empty.reason.code], ['idle', CONTROLLER_OWNER.OPERATOR_STOP, REASON_CODE.OPERATOR_STOP])
    world.setGoal({ x: 3, y: 0 })
    world.step()
    world.setStop(false)
    const released = find(world.step(), 'controller/status')
    assert.deepEqual([released.state, released.reason.code], ['idle', REASON_CODE.OPERATOR_STOP])
})

test('a released stop with no goal leaves no reason, and a held stop wins over preview', () => {
    const world = createWorld(makeScene({ gridFrameId: 'odom', people: [], goal: null, robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } }))
    world.setStop(true)
    world.step()
    world.setStop(false)
    assert.equal(find(world.step(), 'controller/status').reason, undefined)
    world.setMode('preview')
    world.setGoal({ x: 3, y: 0 })
    assert.equal(find(world.step(), 'controller/status').reason.code, REASON_CODE.PREVIEW)
    world.setStop(true)
    const held = find(world.step(), 'controller/status')
    assert.deepEqual([held.mode, held.owner, held.reason.code], [CONTROLLER_MODE.PREVIEW, CONTROLLER_OWNER.OPERATOR_STOP, REASON_CODE.OPERATOR_STOP])
})

test('the whole scan has the fields of the fusion topic, in the frame of the sensor', () => {
    const world = createWorld(makeScene())
    world.castScans(castScan)
    const [messages] = steps(world, 1)
    const scan = find(messages, 'fusion/lidar')
    assert.equal(scan.header.frameId, 'lidar')
    assert.deepEqual(scan.header.stamp, find(messages, 'costmap/costmap').header.stamp)
    assert.deepEqual(scan.fields.map((f) => f.name), ['x', 'y', 'z', 'vision_class', 'instance_id', 'track_id', 'reflect'])
    assert.ok(scan.points.length > 5000)
})

test('publishing the whole scan changes nothing else the world publishes', () => {
    const run = (cast) => {
        const world = createWorld(makeScene())
        world.castScans(cast)
        return steps(world, 5).map((messages) => {
            assert.equal((find(messages, 'fusion/lidar')?.points.length ?? 0) > 0, cast !== null)
            return messages.filter((m) => m.key !== 'fusion/lidar').map((m) => m.message)
        })
    }
    assert.deepEqual(run(castScan), run(null))
})

const WALL = { from: { x: 2, y: -2 }, to: { x: 2, y: 2 }, heightM: 2.4, colors: ['#123456'] }

test('the floor behind a wall is not observed, and the wall is occupied', () => {
    const world = createWorld(makeScene({ walls: [WALL], people: [] }))
    const grid = find(world.step(), 'costmap/costmap')
    assert.equal(costAt(grid, 1, 0), 0)
    assert.equal(costAt(grid, 3, 0), -1)
    assert.ok(costAt(grid, 1.95, 0.5) >= 98)
    assert.deepEqual(world.truth().walls, [WALL])
})

test('an odometry jump moves the robot and all around it, and empties the grid', () => {
    const scene = makeScene({
        gridFrameId: 'odom', walls: [WALL], people: [standing(2, 1)], robot: { speed: 0, waypoints: [{ x: 0, y: 0 }] },
        events: [{ atS: 0.3, type: 'odometryJump', x: 1.5, y: -1 }],
    })
    const world = createWorld(scene)
    world.step()
    const before = world.truth()
    world.step()
    world.step()
    const after = world.truth()
    assert.deepEqual([after.robot.x - before.robot.x, after.robot.y - before.robot.y], [1.5, -1])
    assert.deepEqual([after.discs[0].x, after.discs[0].y], [3.5, 0])
    assert.deepEqual([after.walls[0].from, after.walls[0].to], [{ x: 3.5, y: -3 }, { x: 3.5, y: 1 }])
})
