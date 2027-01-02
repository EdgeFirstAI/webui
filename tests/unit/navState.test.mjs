// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    COSTMAP_FLAG_OBSTRUCTED, createNavState, OBSTRUCTED_HOLD_MS, STALE_MS, STATE_KEYS, TF_HOLD_MS,
} from '../../src/js/navState.js'
import { createTfTracks } from '../../src/js/tfTracks.js'
import { createMockTransport } from '../../src/js/mockTransport.js'
import { createTopicSource } from '../../src/js/topicSource.js'
import { CODECS, GRID_FIELD_TYPE, AGE_NEVER } from '../../src/js/navCodec.js'
import { POINT_FIELD_DATATYPE } from '../../src/js/vocabulary.js'

const BASE_MS = 1700000000000
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 }
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

const stampOf = (ms) => ({ sec: Math.floor(ms / 1000), nanosec: Math.round((ms % 1000) * 1e6) })
const header = (ms, frameId) => ({ stamp: stampOf(ms), frameId })
const bytes = (key, message) => CODECS[key].encode(message).slice().buffer

function gridMessage(ms, { width = 10, height = 10, resolution = 0.1, frameId = 'odom', fill = 0 } = {}) {
    return {
        header: header(ms, frameId),
        info: {
            mapLoadTime: { sec: 0, nanosec: 0 },
            resolution,
            width,
            height,
            origin: { position: { x: -0.5, y: -0.5, z: 0 }, orientation: { ...IDENTITY } },
        },
        data: new Int8Array(width * height).fill(fill),
    }
}

function statusMessage(ms, state, { frameId = 'odom', knownFreeLength = 0, resetMs = BASE_MS - 5000 } = {}) {
    return {
        header: header(ms, frameId), resetStamp: stampOf(resetMs), plans: 1, failedChecks: 0, inputsSkipped: 0, knownFreeLength,
        speedLimit: NaN, timeToCollision: NaN, state, speedLimitTerm: 0,
    }
}

function planMessage(ms, frameId, points) {
    return {
        header: header(ms, frameId),
        poses: points.map(([x, y]) => ({ header: header(ms, frameId), pose: { position: { x, y, z: 0 }, orientation: { ...IDENTITY } } })),
    }
}

function corridorMessage(ms, frameId, points) {
    return { header: header(ms, frameId), points: points.map(([x, y]) => ({ x, y, z: 0 })) }
}

function goalMessage(ms, frameId, x, y, yaw = 0) {
    return { header: header(ms, frameId), pose: { position: { x, y, z: 0 }, orientation: { x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) } } }
}

function ageMessage(ms, width, height, value = 0.5, { frameId = 'odom', cellSize = 0.1, x = -0.5, orientation = IDENTITY } = {}) {
    const data = new Uint8Array(width * height * 4)
    const view = new DataView(data.buffer)
    for (let i = 0; i < width * height; i++) view.setFloat32(i * 4, i === 0 ? AGE_NEVER : value, true)
    return {
        header: header(ms, frameId),
        pose: { position: { x, y: -0.5, z: 0 }, orientation: { ...orientation } },
        columnCount: width,
        cellSize: { x: cellSize, y: cellSize },
        rowStride: width * 4,
        cellStride: 4,
        fields: [{ name: 'age', offset: 0, type: GRID_FIELD_TYPE.FLOAT32 }],
        data,
    }
}

function staticTf(ms, parent, child, x = 0, y = 0) {
    return { header: header(ms, parent), childFrameId: child, translation: { x, y, z: 0 }, rotation: { ...IDENTITY } }
}

function controllerMessage(ms, state, fields = {}) {
    return { header: header(ms, 'base_link'), resetStamp: stampOf(BASE_MS - 5000), state, ...fields }
}

function setup() {
    const clock = { t: 0 }
    const state = createNavState({ now: () => clock.t })
    const feed = (key, message) => state.ingest(key, bytes(key, message))
    return { clock, state, feed }
}

function validScene(feed, ms = BASE_MS) {
    feed('tf_static', staticTf(ms, 'odom', 'base_link'))
    feed('costmap/costmap', gridMessage(ms))
    feed('planner/status', statusMessage(ms, 'following', { knownFreeLength: 2.5 }))
    feed('planner/plan', planMessage(ms, 'odom', [[0, 0], [1, 0], [2, 1]]))
    feed('planner/corridor', corridorMessage(ms, 'odom', [[0, -0.3], [2, -0.3], [2, 0.3], [0, 0.3]]))
    feed('planner/goal', goalMessage(ms, 'odom', 2, 1))
}

test('no data before any status', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('planner/plan', planMessage(BASE_MS, 'odom', [[0, 0], [1, 0]]))
    feed('planner/goal', goalMessage(BASE_MS, 'odom', 1, 0))
    const view = state.view(BASE_MS)
    assert.equal(view.plannerState, 'no_data')
    assert.deepEqual(view.plan, [])
    assert.deepEqual(view.corridor, [])
    assert.equal(view.goal, null)
    assert.equal(view.grid.info.width, 10)
})

test('a valid status draws the plan, corridor and goal', () => {
    const { state, feed } = setup()
    validScene(feed)
    const view = state.view(BASE_MS)
    assert.equal(view.plannerState, 'following')
    assert.equal(view.status.state, 'following')
    close(view.clearLength, 2.5)
    assert.deepEqual(view.plan, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 1 }])
    assert.equal(view.corridor.length, 4)
    assert.deepEqual(view.goal, { x: 2, y: 1 })
    assert.deepEqual(view.missingFrames, [])
})

test(`stale after ${STALE_MS} ms without a status`, () => {
    const { clock, state, feed } = setup()
    validScene(feed)
    clock.t = 1001
    const view = state.view(BASE_MS)
    assert.equal(view.plannerState, 'stale')
    assert.deepEqual(view.plan, [])
    assert.deepEqual(view.corridor, [])
    assert.equal(view.goal, null)
})

test('not stale at 999 ms', () => {
    const { clock, state, feed } = setup()
    validScene(feed)
    clock.t = 999
    const view = state.view(BASE_MS)
    assert.equal(view.plannerState, 'following')
    assert.equal(view.plan.length, 3)
})

test('pausing the mock does not make the state stale', () => {
    const timer = { fn: null, setTimer: (fn) => { timer.fn = fn; return 1 }, clearTimer: () => { timer.fn = null } }
    const mock = createMockTransport({ scene: 'empty', setTimer: timer.setTimer, clearTimer: timer.clearTimer })
    const source = createTopicSource(mock)
    const state = createNavState({ now: source.now })
    for (const key of STATE_KEYS) source.subscribe(key, (b) => state.ingest(key, b))
    for (let i = 0; i < 20; i++) timer.fn()
    const before = state.view(mock.displayStampMs())
    assert.ok(!['stale', 'no_data'].includes(before.plannerState), before.plannerState)
    mock.controls.pause()
    for (let i = 0; i < 200; i++) timer.fn()
    const after = state.view(mock.displayStampMs())
    assert.equal(after.plannerState, before.plannerState)
    assert.ok(after.plan.length > 0)
})

test('garbage bytes are counted and ignored', () => {
    const timer = { fn: null, setTimer: (fn) => { timer.fn = fn; return 1 }, clearTimer: () => {} }
    const mock = createMockTransport({ scene: 'robot', setTimer: timer.setTimer, clearTimer: timer.clearTimer })
    const clock = { t: 0 }
    const state = createNavState({ now: () => clock.t })
    const valid = {}
    for (const key of STATE_KEYS) {
        mock.open(key, (b) => {
            valid[key] = b
            state.ingest(key, b)
        })
    }
    for (let i = 0; i < 10; i++) timer.fn()
    const stamp = mock.displayStampMs()
    const before = state.view(stamp)
    assert.ok(before.grid)
    assert.equal(Object.keys(state.dropped).length, 0)

    for (const key of STATE_KEYS) {
        const garbage = [
            new ArrayBuffer(0),
            new ArrayBuffer(3),
            new Uint8Array(64).fill(255).buffer,
            valid[key].slice(0, Math.floor(valid[key].byteLength / 2)),
        ]
        for (const b of garbage) assert.doesNotThrow(() => state.ingest(key, b), key)
        assert.equal(state.dropped[key], garbage.length, key)
    }
    state.ingest('no/such/key', new ArrayBuffer(16))
    assert.equal(state.dropped['no/such/key'], 1)

    const after = state.view(stamp)
    assert.equal(after.grid, before.grid)
    assert.equal(after.plannerState, before.plannerState)
    assert.deepEqual(after.plan, before.plan)
    assert.deepEqual(after.goal, before.goal)
    assert.deepEqual(after.labels, before.labels)
    assert.deepEqual(after.camera, before.camera)
    assert.equal(after.age, before.age)
})

test('a point cloud whose data is shorter than its points is dropped', () => {
    const { state } = setup()
    const { FLOAT32 } = POINT_FIELD_DATATYPE
    const message = {
        header: header(BASE_MS, 'odom'),
        fields: [{ name: 'x', datatype: FLOAT32, count: 1 }, { name: 'y', datatype: FLOAT32, count: 1 }],
        points: [{ x: 1, y: 2 }, { x: 3, y: 4 }],
    }
    const encoded = CODECS['costmap/obstacles'].encode(message)
    const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength)
    const widthOffset = 4 + 8 + 4 + 'odom'.length + 1 + 3 + 4
    view.setUint32(widthOffset, 50, true)
    state.ingest('costmap/obstacles', encoded.slice().buffer)
    assert.equal(state.dropped['costmap/obstacles'], 1)
})

test('a grid whose data does not match its size is dropped', () => {
    const { state, feed } = setup()
    const grid = gridMessage(BASE_MS)
    grid.data = new Int8Array(7)
    feed('costmap/costmap', grid)
    assert.equal(state.dropped['costmap/costmap'], 1)
    assert.equal(state.view(BASE_MS).grid, null)
})

test('a new grid size replaces the geometry', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    const first = state.view(BASE_MS)
    assert.equal(first.gridInfoFrame.width, 10)
    close(first.gridInfoFrame.resolution, 0.1)
    feed('costmap/costmap', gridMessage(BASE_MS + 100, { width: 20, height: 30, resolution: 0.05 }))
    const second = state.view(BASE_MS + 100)
    assert.equal(second.gridInfoFrame.width, 20)
    assert.equal(second.gridInfoFrame.height, 30)
    close(second.gridInfoFrame.resolution, 0.05)
    assert.equal(second.grid.data.length, 600)
    assert.equal(second.shares.never, 0)
})

test('an age layer of another size is ignored', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS, { fill: -1 }))
    feed('costmap/layers', ageMessage(BASE_MS, 5, 5))
    const mismatched = state.view(BASE_MS)
    assert.equal(mismatched.age, null)
    assert.equal(mismatched.shares.never, 1)

    feed('costmap/layers', ageMessage(BASE_MS + 100, 10, 10))
    feed('costmap/costmap', gridMessage(BASE_MS + 100, { fill: -1 }))
    const matched = state.view(BASE_MS + 100)
    assert.ok(matched.age instanceof Float32Array)
    assert.equal(matched.age.length, 100)
    close(matched.shares.never, 0.01)
})

test('the age layer is held for a second after its stamp', () => {
    const { state, feed } = setup()
    feed('costmap/layers', ageMessage(BASE_MS, 10, 10))
    for (const ms of [BASE_MS, BASE_MS + 500, BASE_MS + 1000, BASE_MS + 1100]) feed('costmap/costmap', gridMessage(ms))
    assert.ok(state.view(BASE_MS + 1000).age)
    assert.equal(state.view(BASE_MS + 1100).age, null)
})

test('a plan in an unconnected frame is left out and reported', () => {
    const { state, feed } = setup()
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link'))
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('planner/status', statusMessage(BASE_MS, 'following', { frameId: 'map' }))
    feed('planner/plan', planMessage(BASE_MS, 'map', [[0, 0], [1, 0]]))
    feed('planner/corridor', corridorMessage(BASE_MS, 'map', [[0, 0], [1, 0], [1, 1]]))
    feed('planner/goal', goalMessage(BASE_MS, 'map', 1, 0))
    const missing = state.view(BASE_MS)
    assert.deepEqual(missing.plan, [])
    assert.deepEqual(missing.corridor, [])
    assert.equal(missing.goal, null)
    assert.deepEqual(missing.missingFrames, [['odom', 'map']])

    feed('tf_static', staticTf(BASE_MS, 'odom', 'map', 1, 2))
    const joined = state.view(BASE_MS)
    assert.deepEqual(joined.plan, [{ x: 1, y: 2 }, { x: 2, y: 2 }])
    assert.equal(joined.corridor.length, 3)
    assert.deepEqual(joined.goal, { x: 2, y: 2 })
    assert.deepEqual(joined.missingFrames, [])
})

test('tf selected by the display stamp places the goal', () => {
    const { state, feed } = setup()
    const tfAt = (ms, x) => staticTf(ms, 'odom', 'map', x, 0)
    feed('tf', tfAt(BASE_MS, 1))
    feed('tf', tfAt(BASE_MS + 100, 3))
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    feed('planner/status', statusMessage(BASE_MS, 'following'))
    feed('planner/status', statusMessage(BASE_MS + 100, 'following'))
    feed('planner/goal', goalMessage(BASE_MS, 'map', 0, 0))
    assert.equal(state.view(BASE_MS).goal.x, 1)
    assert.equal(state.view(BASE_MS + 100).goal.x, 3)
})

test('a goal with an empty frame is no goal', () => {
    const { state, feed } = setup()
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link'))
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('planner/status', statusMessage(BASE_MS, 'no_goal'))
    feed('planner/goal', goalMessage(BASE_MS, '', 0, 0))
    const view = state.view(BASE_MS)
    assert.equal(view.goal, null)
    assert.deepEqual(view.missingFrames, [])
})

test('a blocked goal is still the goal', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('planner/status', statusMessage(BASE_MS, 'goal_blocked'))
    feed('planner/goal', goalMessage(BASE_MS, 'odom', 2, 1))
    const blocked = state.view(BASE_MS)
    assert.deepEqual(blocked.goal, { x: 2, y: 1 })
    assert.equal(blocked.plannerState, 'goal_blocked')
})

test('the goal is the one published for the displayed grid', () => {
    const { state, feed } = setup()
    for (const [ms, x] of [[BASE_MS, 2], [BASE_MS + 100, 4]]) {
        feed('costmap/costmap', gridMessage(ms))
        feed('planner/status', statusMessage(ms, 'following'))
        feed('planner/goal', goalMessage(ms, 'odom', x, 0))
    }
    assert.equal(state.view(BASE_MS).goal.x, 2)
    assert.equal(state.view(BASE_MS + 100).goal.x, 4)
    feed('costmap/costmap', gridMessage(BASE_MS + 200))
    feed('planner/status', statusMessage(BASE_MS + 200, 'no_goal'))
    feed('planner/goal', goalMessage(BASE_MS + 200, '', 0, 0))
    assert.equal(state.view(BASE_MS + 200).goal, null)
})

test('the goal has no heading', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('planner/status', statusMessage(BASE_MS, 'following'))
    feed('planner/goal', goalMessage(BASE_MS, 'odom', 2, 1, Math.PI / 2))
    assert.deepEqual(Object.keys(state.view(BASE_MS).goal), ['x', 'y'])
})

test('a goal request is not a message the state takes', () => {
    const { state } = setup()
    assert.ok(!STATE_KEYS.includes('planner/goal_pose'))
    assert.ok(STATE_KEYS.includes('planner/goal'))
    state.ingest('planner/goal_pose', bytes('planner/goal_pose', goalMessage(BASE_MS, 'odom', 2, 1)))
    assert.deepEqual(state.dropped, { 'planner/goal_pose': 1 })
})

test('every message the state takes has a codec', () => {
    for (const key of STATE_KEYS) assert.equal(typeof CODECS[key]?.decode, 'function', key)
})

test('a null display stamp uses the newest grid', () => {
    const { state, feed } = setup()
    assert.equal(state.view(null).grid, null)
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/costmap', gridMessage(BASE_MS + 100, { width: 4, height: 4 }))
    assert.equal(state.view(null).grid.info.width, 4)
})

test('the drawing frame can be chosen', () => {
    const { state, feed } = setup()
    validScene(feed)
    feed('tf_static', staticTf(BASE_MS, 'map', 'odom', 5, 0))
    const view = state.view(BASE_MS, 'map')
    assert.deepEqual(view.plan[0], { x: 5, y: 0 })
    assert.equal(state.view(BASE_MS, 'elsewhere').plan.length, 0)
    assert.deepEqual(state.view(BASE_MS, 'elsewhere').missingFrames, [['elsewhere', 'base_link'], ['elsewhere', 'odom']])
})

test('camera intrinsics come from camera info', () => {
    const { state, feed } = setup()
    assert.equal(state.view(BASE_MS).camera, null)
    feed('camera/info', {
        header: header(BASE_MS, 'camera_optical'),
        height: 480,
        width: 640,
        distortionModel: 'plumb_bob',
        d: Float64Array.of(0.1, 0, 0, 0, 0),
        k: Float64Array.of(500, 0, 320, 0, 510, 240, 0, 0, 1),
        r: Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1),
        p: Float64Array.of(500, 0, 320, 0, 0, 510, 240, 0, 0, 0, 1, 0),
        binningX: 0,
        binningY: 0,
        roi: { xOffset: 0, yOffset: 0, height: 0, width: 0, doRectify: false },
    })
    assert.deepEqual(state.view(BASE_MS).camera, {
        k: { fx: 500, fy: 510, cx: 320, cy: 240 }, width: 640, height: 480, frameId: 'camera_optical', distorted: true,
    })
})

test('obstacles are measured from base_link and placed in the drawing frame', () => {
    const { state, feed } = setup()
    const { FLOAT32, UINT16, UINT32 } = POINT_FIELD_DATATYPE
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('model/info', { header: header(BASE_MS, ''), labels: ['person'] })
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link', 1, 0))
    feed('costmap/obstacles', {
        header: header(BASE_MS, 'odom'),
        fields: [['x', FLOAT32], ['y', FLOAT32], ['z', FLOAT32], ['vision_class', UINT16], ['cluster_id', UINT32]]
            .map(([name, datatype]) => ({ name, datatype, count: 1 })),
        points: [{ x: 4, y: 0, z: 1, vision_class: 0, cluster_id: 1 }, { x: 4, y: 0.5, z: 1, vision_class: 0, cluster_id: 1 }],
    })
    const view = state.view(BASE_MS)
    assert.deepEqual(view.labels, ['person'])
    assert.equal(view.obstacles.length, 1)
    assert.equal(view.obstacles[0].label, 'person')
    close(view.obstacles[0].distance, Math.hypot(3, 0.25))
    assert.equal(view.points.length, 2)
    assert.deepEqual({ ...view.points[0] }, { x: 4, y: 0, z: 1, classId: 0 })
    assert.equal(view.frames.matrix('odom', 'base_link')[12], 1)
})

function obstacleCloud(ms, frameId = 'odom') {
    const { FLOAT32, UINT16, UINT32 } = POINT_FIELD_DATATYPE
    return {
        header: header(ms, frameId),
        fields: [['x', FLOAT32], ['y', FLOAT32], ['z', FLOAT32], ['vision_class', UINT16], ['cluster_id', UINT32]]
            .map(([name, datatype]) => ({ name, datatype, count: 1 })),
        points: [{ x: 4, y: 0, z: 1, vision_class: 0, cluster_id: 1 }, { x: 4, y: 0.5, z: 1, vision_class: 0, cluster_id: 1 }],
    }
}

test('the stale scene holds the planner state until stale, never passing through no_data', () => {
    const timer = { fn: null, setTimer: (fn) => { timer.fn = fn; return 1 }, clearTimer: () => { timer.fn = null } }
    const mock = createMockTransport({ scene: 'stale', setTimer: timer.setTimer, clearTimer: timer.clearTimer })
    const source = createTopicSource(mock)
    const state = createNavState({ now: source.now })
    for (const key of STATE_KEYS) source.subscribe(key, (b) => state.ingest(key, b))
    const seen = []
    for (let i = 0; i < 160; i++) {
        timer.fn()
        const view = state.view(mock.displayStampMs())
        seen.push({ t: source.now(), state: view.plannerState, plan: view.plan.length })
    }
    const first = seen.findIndex((s) => s.state !== 'no_data')
    assert.ok(first >= 0)
    const after = seen.slice(first)
    const gap = after.find((s) => s.state === 'no_data')
    assert.equal(gap, undefined, gap && `no_data at ${gap.t} ms`)
    assert.ok(after.some((s) => s.state === 'following'))
    assert.ok(after.filter((s) => s.state === 'following').every((s) => s.plan > 0))
    assert.equal(seen.at(-1).state, 'stale')
})

test('the planner status is held between its stamps until stale', () => {
    const { clock, state, feed } = setup()
    validScene(feed)
    feed('costmap/costmap', gridMessage(BASE_MS + 600))
    clock.t = 600
    const held = state.view(BASE_MS + 600)
    assert.equal(held.plannerState, 'following')
    assert.equal(held.plan.length, 3)
    assert.equal(held.corridor.length, 4)
})

test('the same stamp gives the same derived objects', () => {
    const { state, feed } = setup()
    validScene(feed)
    feed('model/info', { header: header(BASE_MS, ''), labels: ['person'] })
    feed('costmap/obstacles', obstacleCloud(BASE_MS))
    const a = state.view(BASE_MS)
    const b = state.view(BASE_MS)
    assert.equal(a.obstacles.length, 1)
    assert.equal(b.gridInfoFrame, a.gridInfoFrame)
    assert.equal(b.shares, a.shares)
    assert.equal(b.obstacles, a.obstacles)
    assert.equal(b.points, a.points)
})

test('a grid of the same geometry keeps the grid frame and another size replaces it', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    feed('costmap/costmap', gridMessage(BASE_MS + 200, { width: 12 }))
    const first = state.view(BASE_MS)
    const same = state.view(BASE_MS + 100)
    assert.notEqual(same.grid, first.grid)
    assert.equal(same.gridInfoFrame, first.gridInfoFrame)
    assert.notEqual(same.shares, first.shares)
    const resized = state.view(BASE_MS + 200).gridInfoFrame
    assert.notEqual(resized, first.gridInfoFrame)
    assert.equal(resized.width, 12)
})

test('obstacles follow a moved base frame and a new cloud', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    feed('costmap/obstacles', obstacleCloud(BASE_MS))
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link', 0, 0))
    const before = state.view(BASE_MS).obstacles
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link', 1, 0))
    const moved = state.view(BASE_MS).obstacles
    assert.notEqual(moved, before)
    close(moved[0].distance, Math.hypot(3, 0.25))
    feed('costmap/obstacles', obstacleCloud(BASE_MS + 100))
    assert.notEqual(state.view(BASE_MS + 100).obstacles, moved)
})

test('obstacle distances are measured from the chosen base frame', () => {
    const state = createNavState({ now: () => 0, baseFrame: 'robot' })
    const feed = (key, message) => state.ingest(key, bytes(key, message))
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link', 3, 0))
    feed('tf_static', staticTf(BASE_MS, 'odom', 'robot', 1, 0))
    feed('costmap/obstacles', obstacleCloud(BASE_MS))
    close(state.view(BASE_MS).obstacles[0].distance, Math.hypot(3, 0.25))
})

test('the map is stale when no grid has arrived for more than STALE_MS', () => {
    const { clock, state, feed } = setup()
    clock.t = 5000
    assert.equal(state.view(BASE_MS).mapStale, false)
    feed('costmap/costmap', gridMessage(BASE_MS))
    clock.t = 5999
    assert.equal(state.view(BASE_MS).mapStale, false)
    clock.t = 6001
    const stale = state.view(BASE_MS)
    assert.equal(stale.mapStale, true)
    assert.ok(stale.grid)
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    assert.equal(state.view(BASE_MS + 100).mapStale, false)
})

test('a paused mock never makes the map stale', () => {
    const timer = { fn: null, setTimer: (fn) => { timer.fn = fn; return 1 }, clearTimer: () => { timer.fn = null } }
    const mock = createMockTransport({ scene: 'empty', setTimer: timer.setTimer, clearTimer: timer.clearTimer })
    const source = createTopicSource(mock)
    const state = createNavState({ now: source.now })
    for (const key of STATE_KEYS) source.subscribe(key, (b) => state.ingest(key, b))
    for (let i = 0; i < 10; i++) timer.fn()
    mock.controls.pause()
    for (let i = 0; i < 200; i++) timer.fn()
    const view = state.view(mock.displayStampMs())
    assert.ok(view.grid)
    assert.equal(view.mapStale, false)
})

test('the module pose follows the base frame through tf', () => {
    const { state, feed } = setup()
    const tfAt = (ms, x, yaw) => ({
        ...staticTf(ms, 'odom', 'base_link', x, 1), rotation: { x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) },
    })
    feed('tf', tfAt(BASE_MS, 1, 0))
    feed('tf', tfAt(BASE_MS + 100, 2, Math.PI / 2))
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    const first = state.view(BASE_MS).module
    close(first.x, 1)
    close(first.y, 1)
    close(first.yaw, 0)
    const second = state.view(BASE_MS + 100).module
    close(second.x, 2)
    close(second.yaw, Math.PI / 2)
})

test('an unknown base frame gives no module pose and is reported', () => {
    const state = createNavState({ now: () => 0, baseFrame: 'chassis' })
    const feed = (key, message) => state.ingest(key, bytes(key, message))
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link'))
    assert.equal(state.view(BASE_MS).module, null)
    feed('costmap/costmap', gridMessage(BASE_MS))
    const view = state.view(BASE_MS)
    assert.equal(view.module, null)
    assert.deepEqual(view.missingFrames, [['odom', 'chassis']])
})

test('obstacles have no distance without a module pose', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/obstacles', obstacleCloud(BASE_MS))
    const [obstacle] = state.view(BASE_MS).obstacles
    assert.equal(obstacle.distance, null)
    assert.deepEqual(obstacle.position, { x: 4, y: 0.25 })
})

test('an age layer must match the grid in columns, cell size, frame and pose', () => {
    const cases = [
        ['columns', ageMessage(BASE_MS, 40, 10)],
        ['cell size', ageMessage(BASE_MS, 20, 20, 0.5, { cellSize: 0.1 + 1e-5 })],
        ['frame', ageMessage(BASE_MS, 20, 20, 0.5, { frameId: 'map' })],
        ['position', ageMessage(BASE_MS, 20, 20, 0.5, { x: -0.5 + 1e-5 })],
        ['orientation', ageMessage(BASE_MS, 20, 20, 0.5, { orientation: { x: 0, y: 0, z: Math.sin(0.01), w: Math.cos(0.01) } })],
    ]
    for (const [name, layer] of cases) {
        const { state, feed } = setup()
        feed('costmap/costmap', gridMessage(BASE_MS, { width: 20, height: 20 }))
        feed('costmap/layers', layer)
        assert.equal(state.view(BASE_MS).age, null, name)
    }
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS, { width: 20, height: 20 }))
    feed('costmap/layers', ageMessage(BASE_MS, 20, 20, 0.5, { cellSize: 0.1 + 1e-7 }))
    assert.equal(state.view(BASE_MS).age.length, 400)
})

test('the age layer is held for twice its period when that is longer than a second', () => {
    const { state, feed } = setup()
    feed('costmap/layers', ageMessage(BASE_MS, 10, 10))
    feed('costmap/layers', ageMessage(BASE_MS + 1500, 10, 10))
    for (const ms of [1500, 2500, 3500, 4400, 4600]) feed('costmap/costmap', gridMessage(BASE_MS + ms))
    assert.ok(state.view(BASE_MS + 1500).age)
    assert.ok(state.view(BASE_MS + 4400).age)
    assert.equal(state.view(BASE_MS + 4600).age, null)
})

test('tf messages with the same stamp are merged', () => {
    const { state, feed } = setup()
    feed('tf', staticTf(BASE_MS, 'odom', 'base_link', 1, 0))
    feed('tf', staticTf(BASE_MS, 'base_link', 'arm', 0, 2))
    feed('costmap/costmap', gridMessage(BASE_MS))
    const { frames } = state.view(BASE_MS)
    const m = frames.matrix('odom', 'arm')
    assert.ok(m)
    close(m[12], 1)
    close(m[13], 2)
})

test('an unknown known free length gives a clear length of zero', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('planner/status', statusMessage(BASE_MS, 'replanning', { knownFreeLength: NaN }))
    assert.equal(state.view(BASE_MS).clearLength, 0)
})

test('the view model has no reason', () => {
    const { state, feed } = setup()
    validScene(feed)
    assert.ok(!('reason' in state.view(BASE_MS)))
})

test('a plan published with no_path or goal_blocked is an incomplete plan', () => {
    for (const blockedState of ['no_path', 'goal_blocked']) {
        const { state, feed } = setup()
        validScene(feed)
        assert.equal(state.view(BASE_MS).planIncomplete, false)
        feed('costmap/costmap', gridMessage(BASE_MS + 100))
        feed('planner/status', statusMessage(BASE_MS + 100, blockedState, { knownFreeLength: 1 }))
        feed('planner/plan', planMessage(BASE_MS + 100, 'odom', [[0, 0], [1, 0]]))
        const short = state.view(BASE_MS + 100)
        assert.equal(short.plannerState, blockedState)
        assert.equal(short.planIncomplete, true)
        assert.deepEqual(short.plan, [{ x: 0, y: 0 }, { x: 1, y: 0 }])
        feed('costmap/costmap', gridMessage(BASE_MS + 200))
        feed('planner/status', statusMessage(BASE_MS + 200, blockedState))
        feed('planner/plan', planMessage(BASE_MS + 200, 'odom', []))
        assert.equal(state.view(BASE_MS + 200).planIncomplete, false)
    }
})

function costmapStatusMessage(ms, flags) {
    return {
        header: header(ms, 'odom'), resetStamp: stampOf(ms), scansProcessed: 1, scansSkipped: 0, scansDropped: 0, classMisses: 0,
        conflicts: 0, flags, trustedRange: NaN, poseSource: 0, sourceMode: 0, lidarHealth: 0, cameraHealth: 0, imuHealth: 0,
    }
}

test('the sensor is obstructed while the costmap status has the obstructed flag set', () => {
    assert.equal(COSTMAP_FLAG_OBSTRUCTED, 8)
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    assert.equal(state.view(BASE_MS).sensorObstructed, false)
    const cases = [[8, true], [8 | 4 | 1, true], [4 | 2 | 1, false], [0, false]]
    cases.forEach(([flags, obstructed], i) => {
        const ms = BASE_MS + 100 * (i + 1)
        feed('costmap/costmap', gridMessage(ms))
        feed('costmap/status', costmapStatusMessage(ms, flags))
        assert.equal(state.view(ms).sensorObstructed, obstructed, `flags ${flags}`)
    })
})

test('the obstructed flag holds for a grid whose status is late, for the hold time only', () => {
    assert.equal(OBSTRUCTED_HOLD_MS, 500)
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/status', costmapStatusMessage(BASE_MS, 8))
    assert.equal(state.view(BASE_MS).sensorObstructed, true)

    const held = BASE_MS + OBSTRUCTED_HOLD_MS
    feed('costmap/costmap', gridMessage(held))
    assert.equal(state.view(held).costmapStatus, null)
    assert.equal(state.view(held).sensorObstructed, true)

    feed('costmap/costmap', gridMessage(held + 1))
    assert.equal(state.view(held + 1).sensorObstructed, false)
})

test('a late status that clears the flag ends the hold', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/status', costmapStatusMessage(BASE_MS, 8))
    feed('costmap/costmap', gridMessage(BASE_MS + 400))
    assert.equal(state.view(BASE_MS + 400).sensorObstructed, true)
    feed('costmap/status', costmapStatusMessage(BASE_MS + 400, 0))
    assert.equal(state.view(BASE_MS + 400).sensorObstructed, false)
})

test('a clear flag is not held as obstructed', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/status', costmapStatusMessage(BASE_MS, 0))
    feed('costmap/costmap', gridMessage(BASE_MS + 400))
    assert.equal(state.view(BASE_MS + 400).sensorObstructed, false)
})

test('a status, plan and goal newer than the display stamp are not used', () => {
    const { state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    validScene(feed, BASE_MS + 300)
    const early = state.view(BASE_MS)
    assert.equal(early.plannerState, 'no_data')
    assert.deepEqual(early.plan, [])
    assert.deepEqual(early.corridor, [])
    assert.equal(early.goal, null)
    const later = state.view(BASE_MS + 300)
    assert.equal(later.plannerState, 'following')
    assert.equal(later.plan.length, 3)
    assert.deepEqual(later.goal, { x: 2, y: 1 })
})

test('a status with a new reset stamp drops the plan, corridor and goal from before it', () => {
    const { state, feed } = setup()
    validScene(feed)
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    feed('planner/status', statusMessage(BASE_MS + 100, 'planning', { resetMs: BASE_MS + 50 }))
    const view = state.view(BASE_MS + 100)
    assert.equal(view.plannerState, 'planning')
    assert.deepEqual(view.plan, [])
    assert.deepEqual(view.corridor, [])
    assert.equal(view.goal, null)
})

test('a plan with the stamp of the status that carries a new reset stamp is kept', () => {
    const { state, feed } = setup()
    validScene(feed)
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    feed('planner/plan', planMessage(BASE_MS + 100, 'odom', [[0, 0], [3, 0]]))
    feed('planner/status', statusMessage(BASE_MS + 100, 'following', { resetMs: BASE_MS + 50 }))
    assert.deepEqual(state.view(BASE_MS + 100).plan, [{ x: 0, y: 0 }, { x: 3, y: 0 }])
})

test('tf transforms of different frame pairs are used whatever their stamps', () => {
    const { state, feed } = setup()
    feed('tf', staticTf(BASE_MS, 'odom', 'base_link', 1, 0))
    feed('tf', staticTf(BASE_MS + 10, 'base_link', 'arm', 0, 2))
    feed('costmap/costmap', gridMessage(BASE_MS + 10))
    const m = state.view(BASE_MS + 10).frames.matrix('odom', 'arm')
    assert.ok(m)
    close(m[12], 1)
    close(m[13], 2)
})

test('a tf transform newer than the display stamp is not used', () => {
    const { state, feed } = setup()
    feed('tf', staticTf(BASE_MS + 100, 'odom', 'base_link', 1, 0))
    feed('costmap/costmap', gridMessage(BASE_MS))
    assert.equal(state.view(BASE_MS).module, null)
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    close(state.view(BASE_MS + 100).module.x, 1)
})

test(`a tf transform stands for ${TF_HOLD_MS} ms after its stamp and a static one for good`, () => {
    const { state, feed } = setup()
    feed('tf_static', staticTf(BASE_MS, 'base_link', 'camera', 0, 1))
    feed('tf', staticTf(BASE_MS, 'odom', 'base_link', 1, 0))
    feed('costmap/costmap', gridMessage(BASE_MS))
    close(state.view(BASE_MS + TF_HOLD_MS).module.x, 1)
    const late = state.view(BASE_MS + TF_HOLD_MS + 1)
    assert.equal(late.module, null)
    assert.deepEqual(late.missingFrames, [['odom', 'base_link']])
    close(late.frames.matrix('base_link', 'camera')[13], 1)
})

test('the last grid is held while the display stamp moves on without a new one', () => {
    const { clock, state, feed } = setup()
    feed('costmap/costmap', gridMessage(BASE_MS))
    clock.t = 300
    const held = state.view(BASE_MS + 300)
    assert.ok(held.grid)
    assert.equal(held.mapStale, false)
    clock.t = STALE_MS + 1
    const stale = state.view(BASE_MS + STALE_MS + 1)
    assert.ok(stale.grid)
    assert.equal(stale.mapStale, true)
})

function poseMessage(ms, frameId, x, y, yaw, z = 0) {
    return { header: header(ms, frameId), pose: { position: { x, y, z }, orientation: { x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) } } }
}

test('the start of the newest map is known without a view', () => {
    const { state, feed } = setup()
    assert.equal(state.newestMapStampMs, null)
    const status = (ms, mapStamp) => ({ ...costmapStatusMessage(ms, 0), mapStamp })
    feed('costmap/status', status(BASE_MS, { sec: 7, nanosec: 0 }))
    assert.equal(state.newestMapStampMs, 7000)
    feed('costmap/status', status(BASE_MS + 100, { sec: 0, nanosec: 0 }))
    assert.equal(state.newestMapStampMs, 7000)
})

test('the pose sent with the grid places the module', () => {
    const { state, feed } = setup()
    feed('tf', staticTf(BASE_MS, 'odom', 'base_link', 5, 5))
    feed('costmap/pose', poseMessage(BASE_MS, 'odom', 2, 1, 0.5, -1.3))
    feed('costmap/costmap', gridMessage(BASE_MS))
    const { module, modulePoseMs, missingFrames } = state.view(BASE_MS)
    close(module.x, 2)
    close(module.y, 1)
    close(module.yaw, 0.5)
    assert.equal(modulePoseMs, BASE_MS)
    assert.deepEqual(missingFrames, [])
})

test('the pose of an earlier grid does not place the module of a later one', () => {
    const { state, feed } = setup()
    feed('tf', staticTf(BASE_MS, 'odom', 'base_link', 5, 5))
    feed('costmap/pose', poseMessage(BASE_MS, 'odom', 2, 1, 0.5))
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    const { module, modulePoseMs } = state.view(BASE_MS + 100)
    close(module.x, 5)
    close(module.y, 5)
    close(module.yaw, 0)
    assert.equal(modulePoseMs, null)
})

test('a pose in another frame than the grid\'s does not place the module', () => {
    const { state, feed } = setup()
    feed('tf_static', staticTf(BASE_MS, 'base_footprint', 'base_link', 0.1, 0))
    feed('costmap/pose', poseMessage(BASE_MS, 'odom', 2, 1, 0.5))
    feed('costmap/costmap', gridMessage(BASE_MS, { frameId: 'base_footprint' }))
    const { module } = state.view(BASE_MS)
    close(module.x, 0.1)
    close(module.y, 0)
})

test('the pose places the module without a transform to the module\'s frame', () => {
    const { state, feed } = setup()
    feed('costmap/pose', poseMessage(BASE_MS, 'odom', 2, 1, 0.5))
    feed('costmap/costmap', gridMessage(BASE_MS))
    const { module, missingFrames } = state.view(BASE_MS)
    close(module.x, 2)
    assert.deepEqual(missingFrames, [['odom', 'base_link']])
})

test('the floor is at the height of the grid\'s origin', () => {
    const { state, feed } = setup()
    assert.equal(state.view(BASE_MS).floorZ, 0)
    const grid = gridMessage(BASE_MS)
    grid.info.origin.position.z = -1.325
    feed('costmap/costmap', grid)
    close(state.view(BASE_MS).floorZ, -1.325)
})

test('the pose of a stale map does not place the module', () => {
    const { clock, state, feed } = setup()
    feed('tf_static', staticTf(BASE_MS, 'odom', 'base_link', 5, 5))
    feed('costmap/pose', poseMessage(BASE_MS, 'odom', 2, 1, 0.5))
    feed('costmap/costmap', gridMessage(BASE_MS))
    close(state.view(BASE_MS).module.x, 2)
    clock.t = STALE_MS + 1
    const { module, mapStale } = state.view(BASE_MS)
    assert.equal(mapStale, true)
    close(module.x, 5)
    close(module.y, 5)
    close(module.yaw, 0)
})

test('a stale map with no transform to the module\'s frame has no module', () => {
    const { clock, state, feed } = setup()
    feed('costmap/pose', poseMessage(BASE_MS, 'odom', 2, 1, 0.5))
    feed('costmap/costmap', gridMessage(BASE_MS))
    clock.t = STALE_MS + 1
    assert.equal(state.view(BASE_MS).module, null)
})

test('the heading of the pose sent with the grid is taken in a drawing frame rolled from the grid frame', () => {
    const { state, feed } = setup()
    const roll = Math.PI / 3
    feed('tf_static', { ...staticTf(BASE_MS, 'tilted', 'odom'), rotation: { x: Math.sin(roll / 2), y: 0, z: 0, w: Math.cos(roll / 2) } })
    feed('costmap/pose', poseMessage(BASE_MS, 'odom', 0, 0, Math.PI / 4))
    feed('costmap/costmap', gridMessage(BASE_MS))
    const { module } = state.view(BASE_MS, 'tilted')
    close(module.yaw, Math.atan2(Math.sin(Math.PI / 4) * Math.cos(roll), Math.cos(Math.PI / 4)))
})

test('no controller data before any controller status', () => {
    const { state, feed } = setup()
    validScene(feed)
    const view = state.view(BASE_MS)
    assert.equal(view.controllerState, 'no_data')
    assert.equal(view.controllerStatus, null)
})

test('the newest controller status gives the controller state whatever the display stamp', () => {
    const { state, feed } = setup()
    validScene(feed)
    feed('controller/status', controllerMessage(BASE_MS + 5000, 'following', { robotMode: 2 }))
    feed('controller/status', controllerMessage(BASE_MS + 5050, 'paused', { robotMode: 1 }))
    const view = state.view(BASE_MS)
    assert.equal(view.controllerState, 'paused')
    assert.deepEqual([view.controllerStatus.state, view.controllerStatus.robotMode], ['paused', 1])
    assert.equal(state.view(null).controllerState, 'paused')
})

test(`the controller state is stale after ${STALE_MS} ms without a controller status`, () => {
    const { clock, state, feed } = setup()
    feed('controller/status', controllerMessage(BASE_MS, 'following'))
    clock.t = STALE_MS
    assert.equal(state.view(BASE_MS).controllerState, 'following')
    clock.t = STALE_MS + 1
    const view = state.view(BASE_MS)
    assert.equal(view.controllerState, 'stale')
    assert.equal(view.controllerStatus.state, 'following')
})

test('the controller status is read without a view', () => {
    const { clock, state, feed } = setup()
    assert.deepEqual(state.controller(), { controllerStatus: null, controllerState: 'no_data' })
    feed('controller/status', controllerMessage(BASE_MS, 'following', { robotMode: 2 }))
    const read = state.controller()
    assert.equal(read.controllerState, 'following')
    assert.deepEqual([read.controllerStatus.state, read.controllerStatus.robotMode], ['following', 2])
    clock.t = STALE_MS + 1
    assert.equal(state.controller().controllerState, 'stale')
    assert.equal(state.controller().controllerStatus.state, 'following')
    feed('controller/status', controllerMessage(BASE_MS + 50, 'paused'))
    assert.equal(state.controller().controllerState, 'paused')
})

test('a controller status that does not decode is counted and leaves the state', () => {
    const { state, feed } = setup()
    feed('controller/status', controllerMessage(BASE_MS, 'arrived'))
    state.ingest('controller/status', new Uint8Array([0, 1, 0, 0, 1, 2, 3]).buffer)
    assert.equal(state.dropped['controller/status'], 1)
    assert.equal(state.view(BASE_MS).controllerState, 'arrived')
})

test('the controller status is one of the keys the state takes', () => {
    assert.ok(STATE_KEYS.includes('controller/status'))
})

test('tracks get the transforms kept and the ones received later, until others take their place', () => {
    const { state, feed } = setup()
    feed('tf_static', staticTf(BASE_MS, 'base_link', 'lidar', 0.5))
    feed('tf', staticTf(BASE_MS, 'odom', 'base_link', 1))
    const tracks = createTfTracks()
    state.followTransforms(tracks)
    close(tracks.poseAt('odom', 'lidar', BASE_MS).p[0], 1.5)
    feed('tf', staticTf(BASE_MS + 100, 'odom', 'base_link', 1.2))
    close(tracks.poseAt('odom', 'lidar', BASE_MS + 50).p[0], 1.6)
    feed('tf_static', staticTf(BASE_MS, 'base_link', 'lidar', 0.7))
    close(tracks.poseAt('odom', 'lidar', BASE_MS + 100).p[0], 1.9)
    const next = createTfTracks()
    state.followTransforms(next)
    feed('tf', staticTf(BASE_MS + 200, 'odom', 'base_link', 1.4))
    close(next.poseAt('odom', 'lidar', BASE_MS + 200).p[0], 2.1)
    assert.ok(tracks.poseAt('odom', 'lidar', BASE_MS + 200).pastMs > 0)
})

test('the newest grid stamp is known as soon as it arrives', () => {
    const { state, feed } = setup()
    assert.equal(state.newestGridMs, null)
    feed('costmap/costmap', gridMessage(BASE_MS))
    feed('costmap/costmap', gridMessage(BASE_MS + 100))
    state.view(BASE_MS)
    assert.equal(state.newestGridMs, BASE_MS + 100)
})

test('the stamp the map began at is given, and is null when the status has none', () => {
    for (const [mapStamp, expected] of [[stampOf(BASE_MS - 3000), BASE_MS - 3000], [{ sec: 0, nanosec: 0 }, null]]) {
        const { state, feed } = setup()
        feed('costmap/costmap', gridMessage(BASE_MS))
        assert.equal(state.view(BASE_MS).mapStampMs, null)
        feed('costmap/status', { ...costmapStatusMessage(BASE_MS, 0), mapStamp })
        assert.equal(state.view(BASE_MS).mapStampMs, expected)
    }
})
