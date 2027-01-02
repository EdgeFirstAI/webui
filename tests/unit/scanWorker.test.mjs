// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScanWorker } from '../../src/js/scanWorker.js'
import { encodePointCloud2 } from '../../src/js/navCodec.js'
import { LAYOUTS } from './fixtures/pointCloud.mjs'

const EPOCH_S = 1700000000
const MS = EPOCH_S * 1000
const LEVEL = [0, 0, 0, 1]
const LEFT = [0, 0, Math.SQRT1_2, Math.SQRT1_2]

function cloud(ms, points = [{ x: 1, y: 0, z: 0 }], { layout = 'fusion', frameId = 'lidar' } = {}) {
    const fields = LAYOUTS[layout].map(([name, datatype]) => ({ name, datatype, count: 1 }))
    const filled = points.map((p) => Object.fromEntries(fields.map(({ name }) => [name, p[name] ?? 0])))
    const header = { stamp: { sec: EPOCH_S, nanosec: ms * 1e6 }, frameId }
    return encodePointCloud2({ header, fields, points: filled }).slice().buffer
}

function make() {
    const sockets = []
    const sent = []
    const transfers = []
    const worker = createScanWorker((message, transfer) => {
        sent.push(message)
        transfers.push(transfer)
    }, {
        openSocket(options) {
            const socket = { ...options, stopped: false, stop() { this.stopped = true } }
            sockets.push(socket)
            return socket
        },
    })
    const view = (ms, extra = {}) => worker({ type: 'view', displayMs: MS + ms, frame: 'odom', scanFrame: 'lidar', floorZ: 0, mapStamp: null, poses: [], ...extra })
    const pose = (ms, x, q = LEVEL) => ({ stampMs: MS + ms, p: [x, 0, 1], q })
    const of = (type) => sent.filter((m) => m.type === type)
    return { worker, sockets, sent, transfers, view, pose, of }
}

test('a scan is reported as it arrives and shown when the display reaches it', () => {
    const { worker, view, pose, of, transfers, sent } = make()
    worker({ type: 'message', buffer: cloud(100, [{ x: 1, y: 2, z: 3 }]) })
    assert.deepEqual(of('arrived'), [{ type: 'arrived', stampMs: MS + 100, frameId: 'lidar' }])
    view(50, { poses: [pose(0, 0), pose(100, 0.5)] })
    assert.equal(of('scan').length, 0)
    view(100)
    const [scan] = of('scan')
    assert.equal(scan.stampMs, MS + 100)
    assert.equal(scan.frame, 'odom')
    assert.equal(scan.count, 1)
    assert.deepEqual([...scan.positions.subarray(0, 3)], [1.5, 2, 4])
    assert.deepEqual(transfers[sent.indexOf(scan)], [scan.positions.buffer])
})

test('points turn with the pose of their own stamp', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(100) })
    view(150, { poses: [pose(100, 0, LEFT), pose(200, 5)] })
    const { positions } = of('scan')[0]
    assert.ok(Math.abs(positions[0]) < 1e-6 && Math.abs(positions[1] - 1) < 1e-6)
})

test('the same scan is sent once, and the next one when it is due', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(100) })
    worker({ type: 'message', buffer: cloud(200) })
    view(110, { poses: [pose(100, 0), pose(200, 0), pose(300, 0)] })
    view(150)
    view(199)
    assert.equal(of('scan').length, 1)
    view(200)
    assert.deepEqual(of('scan').map((s) => s.stampMs), [MS + 100, MS + 200])
})

test('points without a position are left out', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(100, [{ x: NaN, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: Infinity }, { x: 2, y: 0, z: 0 }]) })
    view(100, { poses: [pose(100, 0)] })
    assert.equal(of('scan')[0].count, 1)
    assert.equal(of('scan')[0].positions[0], 2)
})

test('a scan with no pose is not sent in a fixed frame, and is once the pose comes', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(500) })
    view(520)
    view(520, { poses: [pose(300, 0)] })
    assert.equal(of('scan').length, 0)
    view(530, { poses: [pose(500, 1)] })
    assert.equal(of('scan').length, 1)
})

test('the last scan with a pose is kept over a newer one without', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(100) })
    worker({ type: 'message', buffer: cloud(400) })
    view(400, { poses: [pose(100, 0)] })
    assert.deepEqual(of('scan').map((s) => s.stampMs), [MS + 100])
})

test('in a frame that moves with the robot any pose will do', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(100) })
    view(120, { frame: 'base_footprint', poses: [pose(110, 0)] })
    assert.equal(of('scan').length, 1)
    worker({ type: 'message', buffer: cloud(900) })
    view(900, { frame: 'base_footprint' })
    assert.equal(of('scan').length, 2)
})

test('a change of frame forgets the poses and sends the scan again', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(100) })
    view(100, { poses: [pose(100, 0)] })
    view(110, { frame: 'map' })
    assert.equal(of('scan').length, 1)
    view(120, { frame: 'map', poses: [pose(100, 7)] })
    assert.equal(of('scan').length, 2)
    assert.equal(of('scan')[1].positions[0], 8)
})

test('a scan from another sensor frame waits for poses of that frame', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'message', buffer: cloud(100) })
    view(100, { poses: [pose(100, 0), pose(200, 0)] })
    worker({ type: 'message', buffer: cloud(200, undefined, { frameId: 'tilted' }) })
    view(200)
    view(210, { scanFrame: 'tilted' })
    assert.equal(of('scan').length, 1)
    view(220, { scanFrame: 'tilted', poses: [pose(200, 5)] })
    assert.deepEqual(of('scan').map((s) => s.positions[0]), [1, 6])
})

test('bytes that are no point cloud are dropped', () => {
    const { worker, sent } = make()
    worker({ type: 'message', buffer: new ArrayBuffer(3) })
    worker({ type: 'message', buffer: cloud(100).slice(0, 150) })
    assert.deepEqual(sent.filter((m) => m.type !== 'arrived'), [])
})

test('open connects, a second open replaces it, and close ends it', () => {
    const { worker, sockets, of } = make()
    worker({ type: 'open', url: 'wss://a/fusion', device: 'a' })
    assert.equal(sockets[0].url, 'wss://a/fusion')
    sockets[0].onmessage({ data: cloud(100) })
    assert.equal(of('arrived').length, 1)
    worker({ type: 'open', url: 'wss://a/points', device: 'a' })
    assert.deepEqual(sockets.map((s) => s.stopped), [true, false])
    worker({ type: 'close' })
    assert.equal(sockets[1].stopped, true)
})

test('text on the connection is ignored', () => {
    const { worker, sockets, sent } = make()
    worker({ type: 'open', url: 'wss://a/fusion' })
    const before = sent.length
    sockets[0].onmessage({ data: '{"pong":1}' })
    assert.equal(sent.length, before)
})

test('the state is sent when it changes', () => {
    const { worker, sockets, of } = make()
    worker({ type: 'open', url: 'wss://a/fusion' })
    sockets[0].onopen()
    sockets[0].onmessage({ data: cloud(100, undefined, { layout: 'fusionReflect' }) })
    sockets[0].onmessage({ data: cloud(200, undefined, { layout: 'fusionReflect' }) })
    sockets[0].onclose()
    assert.deepEqual(of('state'), [
        { type: 'state', connected: false, packed: false, topicHasReflect: false },
        { type: 'state', connected: true, packed: false, topicHasReflect: false },
        { type: 'state', connected: true, packed: false, topicHasReflect: true },
        { type: 'state', connected: false, packed: false, topicHasReflect: true },
    ])
})

test('scans from before a close are not shown after opening again', () => {
    const { worker, view, pose, of } = make()
    worker({ type: 'open', url: 'wss://a/fusion' })
    worker({ type: 'message', buffer: cloud(100) })
    worker({ type: 'close' })
    worker({ type: 'open', url: 'wss://a/fusion' })
    view(200, { poses: [pose(100, 0)] })
    assert.equal(of('scan').length, 0)
})

test('settings, hidden and unknown messages are taken without an answer', () => {
    const { worker, sent } = make()
    for (const message of [{ type: 'settings', quality: 3 }, { type: 'hidden' }, { type: 'later' }]) worker(message)
    assert.deepEqual(sent, [])
})
