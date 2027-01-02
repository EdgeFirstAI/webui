// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    canvasPoint, checkGoalClick, clearGoal, createGoalRequests, goalFromClick, isClick, refusalText, requestGoal, sendGoalClick,
    GOAL_PATH,
} from '../../src/js/navGoal.js'
import { GOAL_PATH as MOCK_GOAL_PATH } from '../../src/js/mockTransport.js'
import { gridFrame, viewWedge } from '../../src/js/mapGeometry.js'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

const FRAME = gridFrame({
    resolution: 0.1, width: 200, height: 200,
    origin: { position: { x: -2, y: -10, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
})
const SETTINGS = { wedgeFovDeg: 120, wedgeRangeM: null }
const POSE = { x: 0, y: 0, yaw: 0 }

function stubSource(answer) {
    const calls = []
    return {
        calls,
        request(method, path, body) {
            calls.push({ method, path, body })
            return answer()
        },
    }
}

test('canvasPoint scales the client position to backing-store pixels', () => {
    const rect = { left: 100, top: 50, width: 400, height: 200 }
    assert.deepEqual(canvasPoint(300, 150, rect, 800, 400), { px: 400, py: 200 })
    assert.deepEqual(canvasPoint(100, 50, rect, 800, 400), { px: 0, py: 0 })
})

test('isClick accepts a release within the slop and refuses one beyond it', () => {
    assert.equal(isClick({ x: 10, y: 10 }, { x: 10, y: 10 }), true)
    assert.equal(isClick({ x: 10, y: 10 }, { x: 14, y: 14 }), true)
    assert.equal(isClick({ x: 10, y: 10 }, { x: 15, y: 15 }), false)
    assert.equal(isClick({ x: 0, y: 0 }, { x: 3, y: 0 }, 2), false)
    assert.equal(isClick(null, { x: 0, y: 0 }), false)
})

test('viewWedge takes the field of view in radians and the module pose', () => {
    const wedge = viewWedge({ wedgeFovDeg: 90, wedgeRangeM: 7 }, FRAME, { x: 1, y: 2, yaw: 0.5 })
    close(wedge.fovRad, Math.PI / 2)
    assert.equal(wedge.rangeM, 7)
    assert.deepEqual(wedge.origin, { x: 1, y: 2 })
    assert.equal(wedge.yaw, 0.5)
})

test('viewWedge ranges to the grid corner farthest from the module when no range is set', () => {
    close(viewWedge(SETTINGS, FRAME, POSE).rangeM, Math.hypot(18, 10))
    close(viewWedge(SETTINGS, FRAME, { x: 10, y: 0, yaw: 0 }).rangeM, Math.hypot(12, 10))
})

test('a goal across the grid from a module near its edge is in range', () => {
    const centred = gridFrame({
        resolution: 0.1, width: 200, height: 200,
        origin: { position: { x: -10, y: -10, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    })
    const check = checkGoalClick({ x: 9, y: 0 }, { settings: SETTINGS, gridInfoFrame: centred, pose: { x: -9, y: 0, yaw: 0 } })
    assert.deepEqual(check, { ok: true })
})

test('viewWedge is null without a pose', () => {
    assert.equal(viewWedge(SETTINGS, FRAME, null), null)
})

test('refusalText gives the toast of each refusal', () => {
    assert.equal(refusalText('no_map'), 'No map yet')
    assert.equal(refusalText('no_pose'), 'Module position unknown')
    assert.equal(refusalText('outside_grid'), 'Outside the map')
    assert.equal(refusalText('outside_view'), "Outside the sensors' view")
    assert.equal(refusalText('no_camera'), 'No camera view')
    assert.equal(refusalText('no_floor'), 'Not on the floor')
    assert.equal(refusalText('not_sent'), 'Goal not sent')
})

test('the mock transport answers on the same goal route', () => {
    assert.equal(MOCK_GOAL_PATH, GOAL_PATH)
})

test('checkGoalClick refuses without a map, then without a pose', () => {
    assert.deepEqual(checkGoalClick({ x: 3, y: 0 }, { settings: SETTINGS, gridInfoFrame: null, pose: null }), { ok: false, reason: 'no_map' })
    assert.deepEqual(checkGoalClick({ x: 3, y: 0 }, { settings: SETTINGS, gridInfoFrame: FRAME, pose: null }), { ok: false, reason: 'no_pose' })
})

test('checkGoalClick refuses a path view click without a camera, then one with no floor point', () => {
    const opts = { settings: SETTINGS, gridInfoFrame: FRAME, pose: POSE, view: 'path' }
    assert.deepEqual(checkGoalClick(null, { ...opts, camera: false }), { ok: false, reason: 'no_camera' })
    assert.deepEqual(checkGoalClick(null, { ...opts, camera: true }), { ok: false, reason: 'no_floor' })
    assert.deepEqual(checkGoalClick({ x: 30, y: 0 }, { ...opts, camera: true }), { ok: false, reason: 'outside_grid' })
    assert.deepEqual(checkGoalClick(null, { ...opts, gridInfoFrame: null, camera: false }), { ok: false, reason: 'no_map' })
    assert.deepEqual(checkGoalClick(null, { ...opts, pose: null, camera: false }), { ok: false, reason: 'no_pose' })
})

test('checkGoalClick refuses a map click with no point as no map', () => {
    assert.deepEqual(checkGoalClick(null, { settings: SETTINGS, gridInfoFrame: FRAME, pose: POSE }), { ok: false, reason: 'no_map' })
})

test('checkGoalClick checks the point against the grid and the wedge', () => {
    const opts = { settings: SETTINGS, gridInfoFrame: FRAME, pose: POSE }
    assert.deepEqual(checkGoalClick({ x: 5, y: 1 }, opts), { ok: true })
    assert.deepEqual(checkGoalClick({ x: -1, y: 0.5 }, opts), { ok: false, reason: 'outside_view' })
    assert.deepEqual(checkGoalClick({ x: 30, y: 0 }, opts), { ok: false, reason: 'outside_grid' })
})

test('requestGoal posts the goal with yaw 0 and resolves true on 200', async () => {
    const source = stubSource(() => Promise.resolve({ status: 200, body: null }))
    assert.equal(await requestGoal(source, { frameId: 'odom', x: 4, y: -1 }), true)
    assert.deepEqual(source.calls, [{ method: 'POST', path: GOAL_PATH, body: { frame_id: 'odom', x: 4, y: -1, yaw: 0 } }])
})

test('requestGoal resolves false on 400 and on status 0', async () => {
    for (const status of [400, 0]) {
        const source = stubSource(() => Promise.resolve({ status, body: null }))
        assert.equal(await requestGoal(source, { frameId: 'odom', x: 4, y: -1 }), false)
    }
})

test('requestGoal resolves false when the request rejects or throws', async () => {
    const rejecting = stubSource(() => Promise.reject(new Error('network')))
    assert.equal(await requestGoal(rejecting, { frameId: 'odom', x: 4, y: -1 }), false)
    const throwing = stubSource(() => {
        throw new Error('transport')
    })
    assert.equal(await requestGoal(throwing, { frameId: 'odom', x: 4, y: -1 }), false)
})

test('clearGoal deletes the goal and resolves true on 204', async () => {
    const source = stubSource(() => Promise.resolve({ status: 204, body: null }))
    assert.equal(await clearGoal(source), true)
    assert.deepEqual(source.calls.map((c) => [c.method, c.path]), [['DELETE', GOAL_PATH]])
})

test('clearGoal resolves false on 400, status 0, a rejection and a throw', async () => {
    const answers = [
        () => Promise.resolve({ status: 400, body: null }),
        () => Promise.resolve({ status: 0, body: null }),
        () => Promise.reject(new Error('network')),
        () => {
            throw new Error('transport')
        },
    ]
    for (const answer of answers) assert.equal(await clearGoal(stubSource(answer)), false)
})

const VIEW_MODEL = { grid: { header: { frameId: 'odom' } }, gridInfoFrame: FRAME, module: POSE }
const mapAt = (point) => ({ toWorld: () => point })
const pathAt = (point) => ({ floorAt: () => point })

test('goalFromClick gives the request body of a click that passes', () => {
    const context = { viewModel: VIEW_MODEL, settings: SETTINGS }
    assert.deepEqual(goalFromClick({ view: 'map', x: 1, y: 2, drawn: mapAt({ x: 5, y: 1 }) }, context), {
        ok: true, goal: { frameId: 'odom', x: 5, y: 1 },
    })
    assert.deepEqual(goalFromClick({ view: 'path', x: 1, y: 2, drawn: pathAt({ x: 4, y: -1 }) }, context), {
        ok: true, goal: { frameId: 'odom', x: 4, y: -1 },
    })
})

test('goalFromClick refuses a path view click with no camera and one above the horizon', () => {
    const context = { viewModel: VIEW_MODEL, settings: SETTINGS }
    assert.deepEqual(goalFromClick({ view: 'path', x: 1, y: 2, drawn: null }, context), { ok: false, reason: 'no_camera' })
    assert.deepEqual(goalFromClick({ view: 'path', x: 1, y: 2, drawn: pathAt(null) }, context), { ok: false, reason: 'no_floor' })
})

test('goalFromClick refuses any click before a grid', () => {
    for (const viewModel of [null, { grid: null, gridInfoFrame: null, module: null }]) {
        const context = { viewModel, settings: SETTINGS }
        assert.deepEqual(goalFromClick({ view: 'map', x: 1, y: 2, drawn: null }, context), { ok: false, reason: 'no_map' })
        assert.deepEqual(goalFromClick({ view: 'path', x: 1, y: 2, drawn: null }, context), { ok: false, reason: 'no_map' })
    }
})

test('a click before any grid sends no request', async () => {
    const source = stubSource(() => Promise.resolve({ status: 200, body: null }))
    const context = { viewModel: { grid: null, gridInfoFrame: null, module: null }, settings: SETTINGS }
    for (const click of [{ view: 'map', x: 1, y: 2, drawn: null }, { view: 'path', x: 1, y: 2, drawn: pathAt({ x: 5, y: 0 }) }]) {
        assert.deepEqual(await sendGoalClick(source, click, context), { ok: false, reason: 'no_map' })
    }
    assert.deepEqual(source.calls, [])
})

test('sendGoalClick posts a goal that passes and reports a failed request', async () => {
    const context = { viewModel: VIEW_MODEL, settings: SETTINGS }
    const click = { view: 'map', x: 1, y: 2, drawn: mapAt({ x: 5, y: 1 }) }
    const accepted = stubSource(() => Promise.resolve({ status: 200, body: null }))
    assert.deepEqual(await sendGoalClick(accepted, click, context), { ok: true })
    assert.deepEqual(accepted.calls, [{ method: 'POST', path: GOAL_PATH, body: { frame_id: 'odom', x: 5, y: 1, yaw: 0 } }])
    const failing = stubSource(() => Promise.resolve({ status: 500, body: null }))
    assert.deepEqual(await sendGoalClick(failing, click, context), { ok: false, reason: 'not_sent' })
})

function slowSource() {
    const calls = []
    return {
        calls,
        request(method, path, body) {
            return new Promise((resolve) => calls.push({ method, path, body, answer: (status) => resolve({ status, body: null }) }))
        },
    }
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const CLICK = { view: 'map', x: 1, y: 2, drawn: mapAt({ x: 5, y: 1 }) }
const CONTEXT = { viewModel: VIEW_MODEL, settings: SETTINGS }

test('a clear asked for while a goal is being sent goes out after the goal is answered', async () => {
    const source = slowSource()
    const requests = createGoalRequests(source)
    const sent = requests.send(CLICK, CONTEXT)
    const cleared = requests.clear()
    await settled()
    assert.deepEqual(source.calls.map((c) => c.method), ['POST'])
    source.calls[0].answer(200)
    await settled()
    assert.deepEqual(source.calls.map((c) => c.method), ['POST', 'DELETE'])
    source.calls[1].answer(204)
    assert.deepEqual(await sent, { ok: true })
    assert.equal(await cleared, true)
})

test('a goal asked for while a clear is being sent goes out after the clear is answered, even a failed one', async () => {
    const source = slowSource()
    const requests = createGoalRequests(source)
    const cleared = requests.clear()
    const sent = requests.send(CLICK, CONTEXT)
    await settled()
    assert.deepEqual(source.calls.map((c) => c.method), ['DELETE'])
    source.calls[0].answer(500)
    await settled()
    assert.deepEqual(source.calls.map((c) => c.method), ['DELETE', 'POST'])
    source.calls[1].answer(200)
    assert.equal(await cleared, false)
    assert.deepEqual(await sent, { ok: true })
})

test('a refused click is answered at once and sends nothing', async () => {
    const source = slowSource()
    const requests = createGoalRequests(source)
    requests.clear()
    const refused = await requests.send({ view: 'path', x: 1, y: 2, drawn: null }, CONTEXT)
    assert.deepEqual(refused, { ok: false, reason: 'no_camera' })
    await settled()
    assert.deepEqual(source.calls.map((c) => c.method), ['DELETE'])
})

test('a click in the 3D view is checked from the pose the module was drawn at', () => {
    const viewModel = { grid: { header: { frameId: 'odom' } }, gridInfoFrame: FRAME, module: { x: 0, y: 0, yaw: 0 } }
    const click = (module) => goalFromClick({ view: 'scene', x: 1, y: 2, drawn: { floorAt: () => ({ x: 2, y: 0 }), module } }, { viewModel, settings: SETTINGS })
    assert.equal(click({ x: 0, y: 0, yaw: 0 }).ok, true)
    assert.equal(click({ x: 0, y: 0, yaw: Math.PI }).reason, 'outside_view')
    assert.equal(click(null).reason, 'no_pose')
})

test('a click in the 3D view is checked like one on the map, at the floor point under it', () => {
    const viewModel = { grid: { header: { frameId: 'odom' } }, gridInfoFrame: FRAME, module: { x: 0, y: 0, yaw: 0 } }
    const click = (point) => goalFromClick({ view: 'scene', x: 1, y: 2, drawn: { floorAt: () => point } }, { viewModel, settings: SETTINGS })
    assert.deepEqual(click({ x: 2, y: 0 }), { ok: true, goal: { frameId: 'odom', x: 2, y: 0 } })
    assert.equal(click(null).reason, 'no_floor')
    assert.equal(click({ x: 500, y: 0 }).reason, 'outside_grid')
    assert.equal(click({ x: -2, y: 0 }).reason, 'outside_view')
})
