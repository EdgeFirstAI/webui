// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMockTransport, SPEEDS, GOAL_PATH } from '../../src/js/mockTransport.js'
import { CODECS } from '../../src/js/navCodec.js'
import { getScene } from '../../src/js/navScenes.js'
import { stampToMs } from '../../src/js/stamp.js'
import { MODE_PATH } from '../../src/js/driveMode.js'
import { STOP_PATH } from '../../src/js/operatorStop.js'
import { CONTROLLER_MODE, CONTROLLER_OWNER } from '../../src/js/vocabulary.js'

function manualTimer() {
    const timer = {
        fn: null,
        ms: null,
        cleared: 0,
        setTimer: (fn, ms) => {
            timer.fn = fn
            timer.ms = ms
            return 7
        },
        clearTimer: (id) => {
            assert.equal(id, 7)
            timer.fn = null
            timer.cleared++
        },
        tick(count = 1) {
            for (let i = 0; i < count; i++) timer.fn?.()
        },
    }
    return timer
}

function setup(options = {}) {
    const timer = manualTimer()
    const mock = createMockTransport({ setTimer: timer.setTimer, clearTimer: timer.clearTimer, ...options })
    const received = {}
    const listen = (key) => {
        received[key] = []
        return mock.open(key, (bytes) => received[key].push(bytes))
    }
    const decoded = (key) => received[key].map((bytes) => CODECS[key].decode(bytes))
    return { timer, mock, received, listen, decoded }
}

test('delivers bytes that decode with the codec', () => {
    const { timer, mock, received, listen, decoded } = setup({ scene: 'empty' })
    listen('costmap/costmap')
    assert.equal(timer.ms, 50)
    timer.tick(2)
    assert.equal(received['costmap/costmap'].length, 1)
    assert.ok(received['costmap/costmap'][0] instanceof ArrayBuffer)
    const [grid] = decoded('costmap/costmap')
    const { grid: geometry, gridFrameId } = getScene('empty')
    assert.equal(grid.info.width, geometry.width)
    assert.equal(grid.info.height, geometry.height)
    assert.equal(grid.header.frameId, gridFrameId)
    assert.equal(grid.data.length, geometry.width * geometry.height)
    assert.equal(mock.kind, 'mock')
    assert.equal(stampToMs(grid.header.stamp.sec, grid.header.stamp.nanosec), mock.displayStampMs())
})

test('the display stamp is null before the first step', () => {
    const { mock } = setup()
    assert.equal(mock.displayStampMs(), null)
})

test('pause stops delivery and the clock', () => {
    const { timer, mock, received, listen } = setup()
    listen('planner/status')
    timer.tick(4)
    assert.equal(received['planner/status'].length, 2)
    assert.equal(mock.now(), 200)
    mock.controls.pause()
    assert.equal(mock.controls.paused, true)
    timer.tick(20)
    assert.equal(received['planner/status'].length, 2)
    assert.equal(mock.now(), 200)
    mock.controls.resume()
    assert.equal(mock.controls.paused, false)
    timer.tick(2)
    assert.equal(received['planner/status'].length, 3)
    assert.equal(mock.now(), 300)
})

test('stepOnce delivers one step while paused', () => {
    const { timer, mock, received, listen, decoded } = setup()
    listen('costmap/costmap')
    mock.controls.pause()
    mock.controls.stepOnce()
    timer.tick(10)
    assert.equal(received['costmap/costmap'].length, 1)
    assert.equal(mock.now(), 100)
    const { stamp } = decoded('costmap/costmap')[0].header
    assert.equal(mock.displayStampMs(), stampToMs(stamp.sec, stamp.nanosec))
})

test('speed 2 runs two steps per 100 ms of ticks', () => {
    const { timer, mock, received, listen } = setup()
    listen('costmap/status')
    assert.deepEqual(SPEEDS, [0.25, 0.5, 1, 2])
    assert.equal(mock.controls.speed, 1)
    mock.controls.setSpeed(2)
    assert.equal(mock.controls.speed, 2)
    timer.tick(2)
    assert.equal(received['costmap/status'].length, 2)
    mock.controls.setSpeed(0.25)
    timer.tick(7)
    assert.equal(received['costmap/status'].length, 2)
    timer.tick(1)
    assert.equal(received['costmap/status'].length, 3)
})

test('an unknown speed is ignored', () => {
    const { mock } = setup()
    mock.controls.setSpeed(3)
    assert.equal(mock.controls.speed, 1)
})

test('POST goal answers 200 with the pose and the plan follows', async () => {
    const { timer, mock, listen, decoded } = setup({ scene: 'empty' })
    listen('planner/plan')
    listen('planner/goal_pose')
    timer.tick(4)
    const reply = await mock.request('POST', GOAL_PATH, { frame_id: 'base_footprint', x: 6, y: 1.5, yaw: 0.5 })
    assert.equal(reply.status, 200)
    assert.equal(reply.body.frame_id, getScene('empty').gridFrameId)
    assert.equal(reply.body.x, 6)
    assert.equal(reply.body.y, 1.5)
    assert.ok(Math.abs(reply.body.yaw - 0.5) < 1e-9)
    timer.tick(10)
    const goal = decoded('planner/goal_pose').at(-1)
    assert.deepEqual([goal.pose.position.x, goal.pose.position.y], [6, 1.5])
    const plan = decoded('planner/plan').at(-1)
    const end = plan.poses.at(-1).pose.position
    assert.ok(Math.hypot(end.x - 6, end.y - 1.5) < 0.2, `plan ends at ${end.x}, ${end.y}`)
})

test('DELETE clears the goal', async () => {
    const { timer, mock, listen, decoded } = setup({ scene: 'empty' })
    listen('planner/status')
    listen('planner/plan')
    timer.tick(4)
    assert.notEqual(decoded('planner/status').at(-1).state, 'no_goal')
    const reply = await mock.request('DELETE', GOAL_PATH)
    assert.deepEqual(reply, { status: 204, body: null })
    timer.tick(2)
    assert.equal(decoded('planner/status').at(-1).state, 'no_goal')
    assert.equal(decoded('planner/plan').at(-1).poses.length, 0)
})

test('a goal without numbers answers 400', async () => {
    const { mock } = setup()
    for (const body of [{ frame_id: 'odom', x: 'a', y: 1 }, { x: 1 }, { x: Infinity, y: 0 }, null]) {
        const reply = await mock.request('POST', GOAL_PATH, body)
        assert.equal(reply.status, 400)
        assert.equal(typeof reply.body.error, 'string')
    }
})

test('another path answers 404', async () => {
    const { mock } = setup()
    assert.deepEqual(await mock.request('GET', '/api/services/status'), { status: 404, body: null })
})

test('setScene keeps subscribers', () => {
    const { timer, mock, received, listen, decoded } = setup({ scene: 'empty' })
    listen('costmap/costmap')
    timer.tick(2)
    mock.controls.setScene('geometry')
    assert.equal(mock.controls.scene, 'geometry')
    timer.tick(2)
    assert.equal(received['costmap/costmap'].length, 2)
    const grid = decoded('costmap/costmap')[1]
    assert.equal(grid.info.width, getScene('geometry').grid.width)
    assert.equal(mock.now(), 200)
})

test('setScene takes the new scene\'s memory policy', () => {
    const { mock } = setup({ scene: 'crossing' })
    mock.controls.setPolicy({ memory: 'always' })
    assert.equal(mock.controls.policy.memory, 'always')
    mock.controls.setScene('shadow-goal')
    assert.deepEqual(mock.controls.policy, getScene('shadow-goal').policy)
})

test('an unknown scene name gives the default scene', () => {
    const { mock } = setup({ scene: 'nowhere' })
    assert.equal(mock.controls.scene, 'crossing')
})

test('the timer runs from the first open to the last close', () => {
    const { timer, mock } = setup()
    assert.equal(timer.fn, null)
    const closeA = mock.open('tf', () => {})
    const closeB = mock.open('costmap/costmap', () => {})
    closeA()
    assert.equal(timer.cleared, 0)
    closeB()
    assert.equal(timer.cleared, 1)
    assert.equal(timer.fn, null)
})

test('truth reads the current world', () => {
    const { timer, mock, listen } = setup({ scene: 'crossing' })
    listen('tf')
    const before = mock.truth().discs[0]
    timer.tick(10)
    const after = mock.truth().discs[0]
    assert.notDeepEqual(before, after)
})

const stampsOf = (grids) => grids.map((g) => stampToMs(g.header.stamp.sec, g.header.stamp.nanosec))

test('restart delivers the first step\'s messages again', () => {
    const { timer, mock, received, listen, decoded } = setup({ scene: 'empty' })
    listen('costmap/costmap')
    listen('tf_static')
    timer.tick(6)
    assert.equal(received.tf_static.length, 2)
    mock.controls.restart()
    assert.equal(mock.controls.scene, 'empty')
    timer.tick(2)
    assert.equal(received.tf_static.length, 4)
    const stamps = stampsOf(decoded('costmap/costmap'))
    assert.equal(stamps.length, 4)
    assert.equal(stamps[3], stamps[0])
})

test('with loop on the world restarts after loopS', () => {
    const { timer, mock, listen, decoded } = setup({ scene: 'empty' })
    assert.equal(mock.controls.loop, true)
    listen('costmap/costmap')
    const loopSteps = (getScene('empty').loopS * 1000) / 100
    timer.tick(2 * loopSteps + 2)
    const stamps = stampsOf(decoded('costmap/costmap'))
    assert.equal(stamps.length, loopSteps + 1)
    assert.equal(stamps[loopSteps - 1] - stamps[0], (loopSteps - 1) * 100)
    assert.equal(stamps[loopSteps], stamps[0])
})

test('with loop off the world does not restart', () => {
    const { timer, mock, listen, decoded } = setup({ scene: 'empty' })
    mock.controls.setLoop(false)
    assert.equal(mock.controls.loop, false)
    listen('costmap/costmap')
    const loopSteps = (getScene('empty').loopS * 1000) / 100
    timer.tick(2 * loopSteps + 2)
    const stamps = stampsOf(decoded('costmap/costmap'))
    assert.equal(stamps.at(-1) - stamps[0], loopSteps * 100)
})

test('the chosen policy survives a restart and a loop', () => {
    const { timer, mock, listen } = setup({ scene: 'crossing' })
    listen('tf')
    mock.controls.setPolicy({ memory: 'always', planThroughRemembered: false })
    mock.controls.restart()
    assert.equal(mock.controls.policy.memory, 'always')
    assert.equal(mock.controls.policy.planThroughRemembered, false)
    timer.tick(2 * ((getScene('crossing').loopS * 1000) / 100) + 4)
    assert.equal(mock.controls.policy.memory, 'always')
})

test('restart listeners run on a scene change, a restart and a loop, before the next step', () => {
    const { timer, mock, received, listen } = setup({ scene: 'empty' })
    listen('costmap/costmap')
    const calls = []
    mock.controls.onRestart((name) => calls.push({ name, delivered: received['costmap/costmap'].length }))
    timer.tick(2)
    mock.controls.restart()
    mock.controls.setScene('gap')
    timer.tick(2 * ((getScene('gap').loopS * 1000) / 100) + 2)
    assert.deepEqual(calls.map((c) => c.name), ['empty', 'gap', 'gap'])
    assert.deepEqual(calls.map((c) => c.delivered).slice(0, 2), [1, 1])
})

test('a scene change or restart while paused runs one step', () => {
    const { mock, received, listen, decoded } = setup({ scene: 'empty' })
    listen('costmap/costmap')
    mock.controls.pause()
    mock.controls.setScene('geometry')
    assert.equal(received['costmap/costmap'].length, 1)
    assert.equal(decoded('costmap/costmap')[0].info.width, getScene('geometry').grid.width)
    assert.notEqual(mock.displayStampMs(), null)
    mock.controls.restart()
    assert.equal(received['costmap/costmap'].length, 2)
    assert.equal(mock.controls.paused, true)
})

test('a footprint width is the simulated planner\'s', () => {
    const width = (options) => {
        const { timer, listen, decoded } = setup({ scene: 'empty', ...options })
        listen('planner/corridor')
        timer.tick(40)
        const { points } = decoded('planner/corridor').findLast((corridor) => corridor.points.length > 0)
        return Math.hypot(points[0].x - points.at(-1).x, points[0].y - points.at(-1).y)
    }
    assert.ok(Math.abs(width({}) - 0.6) < 1e-5)
    assert.ok(Math.abs(width({ footprintWidthM: 0.1 }) - 0.1) < 1e-5)
})

test('the mode route switches the simulated controller to preview and back', async () => {
    const timer = manualTimer()
    const mock = createMockTransport({ scene: 'robot', setTimer: timer.setTimer, clearTimer: timer.clearTimer })
    const modes = []
    mock.open('controller/status', (bytes) => modes.push(CODECS['controller/status'].decode(bytes).mode))
    timer.tick(2)
    assert.deepEqual(await mock.request('POST', MODE_PATH, { mode: 'preview' }), { status: 204, body: null })
    timer.tick(2)
    assert.deepEqual(await mock.request('POST', MODE_PATH, { mode: 'drive' }), { status: 204, body: null })
    timer.tick(2)
    assert.deepEqual(modes, [CONTROLLER_MODE.DRIVE, CONTROLLER_MODE.PREVIEW, CONTROLLER_MODE.DRIVE])
})

test('the stop route holds and releases the stop of the simulated controller', async () => {
    const timer = manualTimer()
    const mock = createMockTransport({ scene: 'robot', setTimer: timer.setTimer, clearTimer: timer.clearTimer })
    const owners = []
    mock.open('controller/status', (bytes) => owners.push(CODECS['controller/status'].decode(bytes).owner))
    timer.tick(2)
    assert.deepEqual(await mock.request('POST', STOP_PATH), { status: 204, body: null })
    timer.tick(2)
    assert.deepEqual(await mock.request('DELETE', STOP_PATH), { status: 204, body: null })
    timer.tick(2)
    assert.deepEqual(owners, [CONTROLLER_OWNER.NONE, CONTROLLER_OWNER.OPERATOR_STOP, CONTROLLER_OWNER.NONE])
})

test('a scan is cast only while something listens for it', () => {
    const { timer, mock, listen } = setup()
    let casts = 0
    mock.castScans(() => {
        casts++
        return []
    })
    const close = listen('fusion/lidar')
    listen('tf')
    timer.tick(4)
    assert.equal(casts, 2)
    close()
    timer.tick(4)
    assert.equal(casts, 2)
})
