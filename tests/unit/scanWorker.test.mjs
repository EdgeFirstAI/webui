// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPeopleTrack } from '../../src/js/peopleTrack.js'
import { createRoomCache } from '../../src/js/roomCache.js'
import { createRoomLayer } from '../../src/js/roomLayer.js'
import { NOWHERE_M } from '../../src/js/roomMap.js'
import { createScanWorker } from '../../src/js/scanWorker.js'
import { encodePointCloud2 } from '../../src/js/navCodec.js'
import { createIndexedDb, settled } from './fixtures/indexedDb.mjs'
import { LAYOUTS } from './fixtures/pointCloud.mjs'

const EPOCH_S = 1700000000
const MS = EPOCH_S * 1000
const LEVEL = [0, 0, 0, 1]
const LEFT = [0, 0, Math.SQRT1_2, Math.SQRT1_2]

function cloud(ms, points = [{ x: 1, y: 0, z: 0 }], { layout = 'fusion', frameId = 'lidar' } = {}) {
    const fields = LAYOUTS[layout].map(([name, datatype]) => ({ name, datatype, count: 1 }))
    const filled = points.map((p) => Object.fromEntries(fields.map(({ name }) => [name, p[name] ?? 0])))
    const header = { stamp: { sec: EPOCH_S + Math.floor(ms / 1000), nanosec: (ms % 1000) * 1e6 }, frameId }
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
    assert.deepEqual(transfers[sent.indexOf(scan)], [scan.positions.buffer, scan.labels.buffer])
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
    assert.equal(sockets[0].url(), 'wss://a/fusion')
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

const FLOOR_BELOW_SENSOR = 1

/** The side of a person toward the sensor, seen from 1 m above the floor. */
const standing = (y, labels = { vision_class: 0, instance_id: 1, track_id: 7 }) => Array.from({ length: 30 }, (_, row) => (
    Array.from({ length: 15 }, (_, column) => ({ x: 3, y: y + (column - 7) * 0.02, z: 0.2 + row * 0.05 - FLOOR_BELOW_SENSOR, ...labels }))
)).flat()
const NOBODY = [{ x: 6, y: 0, z: 0, vision_class: 255 }]
const unlabelled = (y) => standing(y, { vision_class: 255 })

function makePeople(settings = {}) {
    const made = make()
    made.worker({ type: 'settings', quality: 0, radius: 0.5, personClass: 0, labelsAsPublished: false, ...settings })
    const scan = (ms, points) => made.worker({ type: 'message', buffer: cloud(ms, points) })
    const poses = [0, 100, 200, 300, 400, 500].map((ms) => made.pose(ms, 0))
    return { ...made, scan, poses }
}

test('people are sent before their scan, whose labels give their places', () => {
    const { scan, view, poses, of, sent, transfers } = makePeople()
    scan(100, [...standing(1), ...standing(-1, { vision_class: 0, track_id: 9 }), { x: 6, y: 0, z: 0, vision_class: 255 }])
    view(100, { poses })
    const [message] = of('people')
    const [{ labels, count, stampMs }] = of('scan')
    assert.ok(sent.indexOf(message) < sent.findIndex((m) => m.type === 'scan'))
    assert.equal(message.stampMs, stampMs)
    assert.deepEqual(message.people.map(({ id, radius, held }) => ({ id, radius, held })), [{ id: 7, radius: 0.5, held: false }, { id: 9, radius: 0.5, held: false }])
    assert.ok(Math.abs(message.people[0].y - 1) < 0.05)
    assert.equal(count, 901)
    assert.deepEqual([labels[0], labels[449], labels[450], labels[899], labels[900]], [1, 1, 2, 2, 0])
    assert.deepEqual(message.surfaces.map(({ id }) => id), [7, 9])
    const { positions, indices } = message.surfaces[0]
    assert.ok(indices.length > 300 && Math.max(...indices) < positions.length / 3)
    assert.deepEqual(transfers[sent.indexOf(message)], message.surfaces.flatMap((s) => [s.positions.buffer, s.indices.buffer]))
})

test('a surface is in the frame of the grid', () => {
    const { scan, view, pose, of } = makePeople()
    scan(100, standing(0))
    view(100, { poses: [pose(100, 10, LEFT)] })
    const [{ people, surfaces }] = of('people')
    assert.ok(Math.abs(people[0].x - 10) < 0.05 && Math.abs(people[0].y - 3) < 0.05)
    const { positions } = surfaces[0]
    for (let i = 0; i < positions.length; i += 3) {
        assert.ok(Math.abs(positions[i] - 10) < 0.3 && Math.abs(positions[i + 1] - 3) < 0.1 && positions[i + 2] > 0)
    }
})

test('the people of the next scan are sent once its pose is known', () => {
    const { scan, view, pose, of } = makePeople()
    scan(100, standing(0))
    scan(200, standing(0.1))
    view(100, { poses: [pose(50, 0), pose(100, 0)] })
    assert.deepEqual(of('people').map((m) => m.stampMs), [MS + 100])
    view(110, { poses: [pose(210, 0)] })
    view(120)
    assert.deepEqual(of('people').map((m) => m.stampMs), [MS + 100, MS + 200])
    assert.equal(of('scan').length, 1)
    view(200)
    assert.equal(of('scan').length, 2)
    assert.equal(of('people').length, 2)
})

test('a missed person is held, and an empty list is sent once when they go', () => {
    const { scan, view, poses, of } = makePeople()
    scan(0, standing(0))
    scan(100, standing(0))
    scan(200, unlabelled(0.05))
    scan(300, NOBODY)
    scan(400, NOBODY)
    for (const ms of [0, 100, 200, 300, 400]) view(ms, { poses })
    assert.deepEqual(of('people').map((m) => m.people.map(({ id, held }) => [id, held])), [[[7, false]], [[7, false]], [[7, true]], []])
    assert.equal(of('scan')[2].labels[0], 1)
})

test('a label seen in a single scan leaves no person and no ring after it', () => {
    const { scan, view, poses, of } = makePeople()
    scan(0, standing(0))
    scan(100, unlabelled(0))
    for (const ms of [0, 100]) view(ms, { poses })
    assert.deepEqual(of('people').map((m) => m.people.length), [1, 0])
    assert.equal(of('scan')[1].labels.some((label) => label !== 0), false)
})

test('scans without people send none', () => {
    const { scan, view, poses, of } = makePeople()
    scan(100, NOBODY)
    view(100, { poses })
    assert.equal(of('people').length, 0)
    assert.deepEqual([...of('scan')[0].labels], [0])
})

for (const [name, settings, extra] of [
    ['labels as published', { labelsAsPublished: true }, {}],
    ['no radius', { radius: null }, {}],
    ['no floor height', {}, { floorZ: null }],
]) {
    test(`with ${name} the labelled points stay as they are, without surface, radius or hold`, () => {
        const { scan, view, poses, of } = makePeople(settings)
        const far = { x: 6, y: 0, z: 0, vision_class: 0, track_id: 7 }
        scan(100, [...standing(0), far, ...unlabelled(0.01)])
        scan(200, unlabelled(0))
        for (const ms of [100, 200]) view(ms, { poses, ...extra })
        const [first, second] = of('people')
        assert.deepEqual(first.people.map(({ id, radius, held }) => ({ id, radius, held })), [{ id: 7, radius: null, held: false }])
        assert.deepEqual([first.surfaces, second.people], [[], []])
        const { labels } = of('scan')[0]
        assert.deepEqual([labels[0], labels[450], labels[451]], [1, 1, 0])
    })
}

test('a change of the settings of people sends the shown scan again, and one of the quality does not', () => {
    const { worker, scan, view, poses, of } = makePeople()
    scan(100, standing(0))
    view(100, { poses })
    worker({ type: 'settings', quality: 3 })
    view(110)
    assert.equal(of('scan').length, 1)
    worker({ type: 'settings', radius: null })
    view(120)
    assert.deepEqual(of('scan').map((m) => m.stampMs), [MS + 100, MS + 100])
    assert.equal(of('people').at(-1).people[0].radius, null)
    worker({ type: 'settings', personClass: null })
    view(130)
    assert.deepEqual(of('people').at(-1).people, [])
})

test('people gone from the shown scan after a change are taken back though the next scan has none', () => {
    const { worker, scan, view, poses, of } = makePeople()
    scan(100, standing(0))
    scan(200, NOBODY)
    view(100, { poses })
    assert.deepEqual(of('people').map((m) => m.people.length), [1, 0])
    worker({ type: 'settings', personClass: 5 })
    view(110)
    assert.deepEqual(of('people').at(-1), { type: 'people', stampMs: MS + 100, frame: 'odom', people: [], surfaces: [] })
})

/** What the page has for each scan it was sent: the stamp, the people as `[radius, held]`, surfaces and labelled points. */
function shownBy(sent) {
    const track = createPeopleTrack()
    const shown = []
    for (const message of sent) {
        if (message.type === 'people') track.push(message)
        if (message.type !== 'scan') continue
        const { people, surfaces } = track.of(message.stampMs)
        shown.push([message.stampMs - MS, people.map(({ radius, held }) => [radius, held]), surfaces.length, message.labels.some((label) => label > 0)])
    }
    return shown
}

const HELD = [[[0.5, true]], 1, true]
const NONE = [[], 0, false]

for (const [name, changed] of [
    ['the labels as published', { labelsAsPublished: true }],
    ['no radius', { radius: null }],
    ['another radius', { radius: 0.8 }],
]) {
    for (const [order, before] of [['after the next scan is prepared', [0, 100, 200, 210]], ['before the next scan is prepared', [0, 100, 200]]]) {
        test(`a change to ${name} while a person is held, ${order}, leaves no person or ring`, () => {
            const { worker, scan, view, poses, sent } = makePeople()
            const early = before.includes(210) ? [0, 100, 200, 300, 400, 500] : [0, 100, 200]
            const late = [300, 400, 500].filter((ms) => !early.includes(ms))
            const arrive = (ms) => scan(ms, ms < 200 ? standing(0) : unlabelled(0))
            early.forEach(arrive)
            for (const ms of before) view(ms, { poses })
            assert.deepEqual(shownBy(sent).at(-1), [200, ...HELD])
            worker({ type: 'settings', ...changed })
            view(220)
            late.forEach(arrive)
            for (const ms of [300, 400, 500]) view(ms)
            assert.deepEqual(shownBy(sent).slice(3), [200, 300, 400, 500].map((ms) => [ms, ...NONE]))
        })
    }
}

test('the labels as published and back while a person is missed keeps nobody until they are labelled again', () => {
    const { worker, scan, view, poses, sent } = makePeople()
    for (const ms of [0, 100, 200, 300, 400]) scan(ms, ms < 200 || ms === 400 ? standing(0) : unlabelled(0))
    for (const ms of [0, 100, 200]) view(ms, { poses })
    worker({ type: 'settings', labelsAsPublished: true })
    view(220)
    worker({ type: 'settings', labelsAsPublished: false })
    for (const ms of [230, 300, 400]) view(ms)
    assert.deepEqual(shownBy(sent).slice(3), [[200, ...NONE], [200, ...NONE], [300, ...NONE], [400, [[0.5, false]], 1, true]])
})

test('after a close the first scan without people takes back those sent before it', () => {
    const { worker, scan, view, poses, sent, of } = makePeople()
    scan(0, standing(0))
    view(0, { poses })
    worker({ type: 'close' })
    for (const ms of [100, 200]) scan(ms, NOBODY)
    for (const ms of [100, 200]) view(ms)
    assert.deepEqual(shownBy(sent).slice(1), [[100, ...NONE], [200, ...NONE]])
    assert.deepEqual(of('people').map((m) => m.people.length), [1, 0])
})

test('of more than 255 people the first 255 are sent, and the points of the others have no person', () => {
    const { scan, view, poses, of } = makePeople()
    const places = Array.from({ length: 257 }, (_, i) => ({ x: 2 + (i % 16) * 1.5, y: Math.floor(i / 16) * 1.5, z: 0, vision_class: 0, track_id: i + 1 }))
    scan(0, places)
    view(0, { poses })
    assert.deepEqual(of('people')[0].people.map(({ id }) => id), places.slice(0, 255).map((p) => p.track_id))
    assert.deepEqual([...of('scan')[0].labels], places.map((_, i) => (i < 255 ? i + 1 : 0)))
})

test('scans whose people cannot be found are shown as published, with one message', () => {
    const { worker, scan, view, poses, sent } = makePeople({ radius: 1e12 })
    const errors = []
    const { error } = console
    console.error = (...parts) => errors.push(parts.join(' '))
    try {
        for (const ms of [0, 100, 200]) scan(ms, standing(0))
        for (const ms of [0, 100, 110]) view(ms, { poses })
        assert.deepEqual(shownBy(sent), [0, 100].map((ms) => [ms, [[null, false]], 0, true]))
        worker({ type: 'settings', radius: 0.5 })
        view(120)
        view(200)
        assert.deepEqual(shownBy(sent).slice(2), [100, 200].map((ms) => [ms, [[0.5, false]], 1, true]))
    } finally {
        console.error = error
    }
    assert.equal(errors.length, 1)
    assert.match(errors[0], /people/)
})

test('a cloud without labels has nobody', () => {
    const { worker, view, poses, of } = makePeople()
    const { buffer } = encodePointCloud2({
        header: { stamp: { sec: EPOCH_S, nanosec: 100e6 }, frameId: 'lidar' },
        fields: ['x', 'y', 'z'].map((name) => ({ name, datatype: 7, count: 1 })),
        points: standing(0),
    }).slice()
    worker({ type: 'message', buffer })
    view(100, { poses })
    assert.equal(of('people').length, 0)
    assert.equal(of('scan')[0].count, 450)
})

test('a track number that changes between two scans leaves one person with one ring', () => {
    const { scan, view, poses, of } = makePeople()
    scan(100, standing(0))
    scan(200, standing(0.05, { vision_class: 0, instance_id: 1, track_id: 8 }))
    for (const ms of [100, 200]) view(ms, { poses })
    assert.deepEqual(of('people').map((m) => m.people.map(({ id, radius, held }) => [id, radius, held])), [[[7, 0.5, false]], [[7, 0.5, false]]])
})

test('a person without a track gets an id that nobody had before', () => {
    const { scan, view, pose, of } = makePeople()
    const untracked = (y) => standing(y, { vision_class: 0, instance_id: 1 })
    scan(0, untracked(0))
    view(0, { poses: Array.from({ length: 16 }, (_, i) => pose(i * 100, 0)) })
    for (const [ms, points] of [[1400, NOBODY], [1500, untracked(2)]]) {
        scan(ms, points)
        view(ms)
    }
    assert.deepEqual(of('people').map((m) => m.people.map(({ id }) => id)), [[-1], [], [-2]])
})

test('people are followed through the scans that are not shown', () => {
    const { scan, view, poses, of } = makePeople()
    scan(0, standing(0))
    scan(100, standing(0.05))
    scan(200, unlabelled(0.1))
    view(200, { poses })
    assert.deepEqual(of('scan').map((m) => m.stampMs), [MS + 200])
    assert.deepEqual(of('people').map((m) => m.people.map(({ id, held }) => [id, held])), [[[7, false]], [[7, false]], [[7, true]]])
})

test('scans from longer ago than people are remembered are not followed', () => {
    const { scan, view, pose, of } = makePeople({ room: false })
    for (const ms of [0, 200, 1300]) scan(ms, standing(0))
    view(1300, { poses: Array.from({ length: 14 }, (_, i) => pose(i * 100, 0)) })
    assert.deepEqual(of('people').map((m) => m.stampMs), [MS + 200, MS + 1300])
})

test('after a change of frame the page is told of a scan without people again', () => {
    const { scan, view, poses, sent } = makePeople()
    scan(100, standing(0))
    scan(200, NOBODY)
    view(100, { poses })
    const before = sent.length
    view(150, { frame: 'map', poses })
    view(200, { frame: 'map' })
    assert.deepEqual(shownBy(sent.slice(before)), [[100, [[0.5, false]], 1, true], [200, [], 0, false]])
})

test('a scan without people right after a change of frame is told when the page had people', () => {
    const { scan, view, poses, of } = makePeople()
    scan(100, standing(0))
    view(100, { poses })
    scan(200, NOBODY)
    scan(300, NOBODY)
    view(200, { frame: 'map', poses: poses.slice(2) })
    view(300, { frame: 'map' })
    assert.deepEqual(of('people').map((m) => [m.stampMs - MS, m.people.length]), [[100, 1], [200, 0]])
})

test('each close is answered', () => {
    const { worker, of } = make()
    worker({ type: 'close' })
    worker({ type: 'close' })
    assert.equal(of('closed').length, 2)
})

const WALL = { x: 3, y: 1.5, z: 0.21, vision_class: 255 }
/** Returns 6 cm apart on a wall 6 m ahead, between two places to the left and two heights from the sensor, metres. */
function wallBehind([right, left], [low, high]) {
    const along = (from, to) => Array.from({ length: Math.round((to - from) / 0.06) + 1 }, (_, i) => from + i * 0.06)
    return along(right, left).flatMap((y) => along(low, high).map((z) => ({ x: 6, y, z, vision_class: 255 })))
}

/** A worker whose people and floor are known, with a scan of `points` each 100 ms shown as it comes. */
function makeRoom(settings = {}, { layout = 'fusion' } = {}) {
    const made = makePeople(settings)
    let ms = 0
    let base = 0
    return {
        ...made,
        drive(times, points = [WALL], extra = {}) {
            for (let i = 0; i < times; i++) {
                ms += 100
                made.worker({ type: 'message', buffer: cloud(ms, points, { layout }) })
                made.view(ms, { poses: [made.pose(ms, base)], ...extra })
            }
        },
        jump(metres) { base += metres },
        get ms() { return ms },
        total: () => made.of('room').at(-1)?.total ?? 0,
    }
}

test('the room is sent after the third scan that hits it, behind the scan and with its buffers', () => {
    const { drive, of, sent, transfers } = makeRoom()
    drive(2)
    assert.equal(of('room').length, 0)
    drive(1)
    const [room] = of('room')
    assert.deepEqual({ first: room.first, count: room.count, total: room.total }, { first: 0, count: 1, total: 1 })
    assert.deepEqual([...room.positions], [...Float32Array.from([3, 1.5, 1.21])])
    assert.deepEqual([...room.colors], [0, 0, 0, 255])
    assert.deepEqual([room.frame, room.mapStamp], ['odom', null])
    assert.ok(sent.indexOf(room) > sent.findLastIndex((m) => m.type === 'scan'))
    assert.deepEqual(transfers[sent.indexOf(room)], [room.positions.buffer, room.colors.buffer])
    drive(3)
    assert.equal(of('room').length, 1)
})

test('every scan the display has passed is added, also those not shown', () => {
    const { worker, view, poses, of } = makePeople()
    for (const ms of [100, 200, 300]) worker({ type: 'message', buffer: cloud(ms, [WALL]) })
    view(310, { poses })
    assert.equal(of('scan').length, 1)
    assert.equal(of('room').at(-1).total, 1)
})

test('reflectivity is the brightness of the room', () => {
    const { drive, of } = makeRoom({}, { layout: 'fusionReflect' })
    drive(3, [{ ...WALL, reflect: 42 }])
    assert.equal(of('room')[0].colors[3], 42)
})

/** Points behind the person at y = 1 that have their labels. */
const SPILLED = Array.from({ length: 5 }, (_, i) => ({ x: 6, y: 1 + i * 0.1, z: 0, vision_class: 0, instance_id: 1, track_id: 7 }))

test('people are left out of the room by their cleaned labels, and what their labels spill on is not', () => {
    const { drive, total } = makeRoom()
    drive(5, [...standing(1), ...SPILLED])
    assert.equal(total(), 5)
})

/** The hits of a column of points 0.1 m apart beside the person at x = 3, y = 1, from the floor up. */
const beside = (metres, from, to) => Array.from({ length: Math.round((to - from) / 0.1) + 1 }, (_, i) => (
    { x: 3, y: 1 + metres, z: from + i * 0.1 - FLOOR_BELOW_SENSOR, vision_class: 255 }
))

for (const [name, settings] of [['cleaned', {}], ['as published', { labelsAsPublished: true }]]) {
    test(`what stands within 0.15 m more than the radius of a person is left out of the room, labels ${name}`, () => {
        for (const [points, count] of [
            [beside(0.6, 0.3, 1.8), 0],
            [beside(-0.6, 0.3, 1.8), 0],
            [beside(0.6, 0.06, 0.06), 0],
            [beside(0.6, 0.04, 0.04), 1],
            [beside(0.6, 2.15, 2.15), 0],
            [beside(0.6, 2.25, 2.25), 1],
            [beside(0.7, 0.3, 1.8), 16],
        ]) {
            const { drive, total } = makeRoom(settings)
            drive(4, [...standing(1), ...points])
            assert.equal(total(), count, JSON.stringify(points[0]))
        }
    })
}

test('what stood beside a person is added to the room once they have gone', () => {
    const { drive, total } = makeRoom()
    const shelf = beside(0.6, 0.3, 1.8)
    drive(4, [...standing(1), ...shelf])
    assert.equal(total(), 0)
    drive(3, shelf)
    assert.equal(total(), 16)
})

test('the room leaves out the same people when the labels are shown as published', () => {
    const { drive, total } = makeRoom({ labelsAsPublished: true })
    drive(5, [...standing(1), ...SPILLED])
    assert.equal(total(), 5)
})

test('what stands beside a held person, or beside any of several people, is left out of the room', () => {
    const held = makeRoom()
    held.drive(2, standing(1))
    held.drive(4, [...unlabelled(1), ...beside(0.6, 0.3, 1.8)])
    assert.equal(held.of('people').at(-1).people[0].held, true)
    assert.equal(held.total(), 0)

    const several = makeRoom()
    const second = { vision_class: 0, instance_id: 2, track_id: 9 }
    several.drive(4, [...standing(1), ...standing(-1.5, second), ...beside(0.6, 0.3, 1.8), ...beside(-1.9, 0.3, 1.8)])
    assert.equal(several.of('people').at(-1).people.length, 2)
    assert.equal(several.total(), 0)
})

test('the space around a person follows the radius and the height of the floor', () => {
    for (const [settings, metres, count] of [[{ radius: 0.8 }, 0.9, 0], [{ radius: 0.8 }, 1, 16], [{ radius: 0.3 }, 0.6, 16], [{ radius: null }, 0.6, 16]]) {
        const { drive, total } = makeRoom(settings)
        drive(4, [...standing(1), ...beside(metres, 0.3, 1.8)])
        assert.equal(total(), count, JSON.stringify([settings, metres]))
    }
    const { drive, total } = makeRoom()
    const raised = [...standing(1), ...beside(0.6, 0.04, 0.04), ...beside(-0.6, 0.06, 0.06)].map((point) => ({ ...point, z: point.z + 0.5 }))
    drive(4, raised, { floorZ: 0.5 })
    assert.equal(total(), 1)
})

test('a scan whose people cannot be found is not added to the room', () => {
    const { error } = console
    console.error = () => {}
    try {
        const { drive, of, total } = makeRoom({ radius: 1e12 })
        drive(4, [...standing(1), WALL])
        assert.ok(of('scan').length > 0)
        assert.equal(total(), 0)
    } finally {
        console.error = error
    }
})

test('the room leaves out everything with a class while the class of people is not known', () => {
    const { drive, total } = makeRoom({ personClass: null })
    drive(5, [...standing(1), WALL])
    assert.equal(total(), 1)
})

test('more people than the scan can number are all left out of the room', () => {
    const { drive, total } = makeRoom({ radius: null })
    const crowd = Array.from({ length: 300 }, (_, i) => ({ x: 2 + (i % 20) * 0.3, y: Math.floor(i / 20) * 0.3, z: 0, vision_class: 0, instance_id: i + 1, track_id: i + 1 }))
    drive(4, [...crowd, WALL])
    assert.equal(total(), 1)
})

test('a picture near a scan colours the room, one too far from it does not', () => {
    const pixels = new Uint8ClampedArray(480 * 270 * 4).fill(150)
    const calibration = { k: { fx: 200, fy: 200, cx: 240, cy: 135 }, pose: { p: [0, 0, 1], q: [-0.5, 0.5, -0.5, 0.5] } }
    for (const [stampMs, red] of [[300, 150], [360, 150], [361, 0]]) {
        const { worker, drive, of } = makeRoom()
        drive(2)
        worker({ type: 'frame', stampMs: MS + stampMs, width: 480, height: 270, pixels, calibration })
        drive(1)
        assert.equal(of('room')[0].colors[0], red, `${stampMs}`)
    }
})

const PIXELS = new Uint8ClampedArray(480 * 270 * 4).fill(150)
const CALIBRATION = { k: { fx: 200, fy: 200, cx: 240, cy: 135 }, pose: { p: [0, 0, 1], q: [-0.5, 0.5, -0.5, 0.5] } }
const pictureAt = (ms) => ({ type: 'frame', stampMs: MS + ms, width: 480, height: 270, pixels: PIXELS, calibration: CALIBRATION })

for (const [name, pictureMs, colored, change] of [
    ['before a new map', 280, false, () => ({ mapStamp: 2 })],
    ['at the start of a new map', 300, true, () => ({ mapStamp: 2 })],
    ['before a jump', 280, false, (room) => { room.jump(1.5); return {} }],
    ['in the frame before', 310, false, () => ({ frame: 'map' })],
    ['before a close', 280, false, (room) => { room.worker({ type: 'close' }); return {} }],
]) {
    test(`a picture from ${name} ${colored ? 'colours' : 'does not colour'} the room`, () => {
        const room = makeRoom()
        room.drive(2, [], { mapStamp: 1 })
        room.worker(pictureAt(pictureMs))
        const extra = { mapStamp: 1, ...change(room) }
        room.drive(3, [{ ...WALL, x: 3.01 }, { ...WALL, x: 4.51 }], extra)
        assert.equal(room.total(), 2)
        assert.equal(room.of('room').at(-1).colors[0], colored ? 150 : 0)
    })
}

test('what scans see past is emptied in the room the page has, and the page draws nothing there', () => {
    const { drive, of, total } = makeRoom()
    const beyond = wallBehind([2.71, 3.31], [0.13, 0.73])
    const slots = 2 + beyond.length
    const beside = { x: 3, y: -1.5, z: 0.21, vision_class: 255 }
    drive(3, [beside, WALL])
    assert.equal(total(), 2)
    drive(4, beyond)
    assert.equal(of('room').at(-1).positions[0], 6)
    drive(1, beyond)
    const emptied = of('room').at(-1)
    assert.deepEqual([emptied.first, emptied.count, emptied.total], [1, 1, slots])
    assert.deepEqual([...emptied.positions, ...emptied.colors], [NOWHERE_M, NOWHERE_M, NOWHERE_M, 0, 0, 0, 0])
    assert.equal(of('roomCleared').length, 0)
    drive(3, [{ ...WALL, x: 2.8 }])
    const next = of('room').at(-1)
    assert.deepEqual([next.first, next.count, next.total], [1, 1, slots])
    assert.deepEqual([...next.positions], [...Float32Array.from([2.8, 1.5, 1.21])])
})

test('a person who stood where nobody labelled them is gone half a second after they left', () => {
    const { drive, of } = makeRoom()
    const person = unlabelled(0)
    const behind = wallBehind([-0.5, 0.5], [-1.8, 1.5])
    const held = () => {
        const slots = []
        for (const { first, count, positions } of of('room')) for (let i = 0; i < count; i++) slots[first + i] = positions.slice(i * 3, i * 3 + 3)
        return slots.filter(([x]) => x < 4).length
    }
    drive(5, person)
    assert.ok(held() > 100, `${held()}`)
    drive(5, behind)
    assert.equal(held(), 0)
})

test('the slots of people who passed are taken again, and an emptied slot is never sent with a colour', () => {
    const { worker, drive, of, total } = makeRoom()
    const room = { positions: [], colors: [] }
    let taken = 0
    const take = () => {
        const messages = of('room').slice(taken)
        taken += messages.length
        for (const { first, count, positions, colors } of messages) {
            for (let i = 0; i < count; i++) {
                room.positions[first + i] = positions[i * 3]
                room.colors[first + i] = [...colors.subarray(i * 4, i * 4 + 4)]
            }
        }
        const emptied = room.positions.flatMap((x, slot) => (x === NOWHERE_M ? [slot] : []))
        for (const slot of emptied) assert.deepEqual(room.colors[slot], [0, 0, 0, 0])
        return emptied.length
    }
    const wall = wallBehind([-0.5, 0.5], [-1.8, 1.5])
    drive(5, wall)
    let most = 0
    for (let pass = 0; pass < 40; pass++) {
        const nearer = 1 - (pass % 7) * 0.05
        const person = unlabelled(0).map((point) => ({ ...point, x: point.x * nearer, y: point.y * nearer, z: point.z * nearer }))
        worker(pictureAt(of('scan').at(-1).stampMs - MS + 100))
        drive(4, person)
        take()
        drive(6, wall)
        const emptied = take()
        assert.ok(emptied >= 200, `${emptied} in pass ${pass}`)
        if (pass === 6) most = total()
    }
    assert.equal(total(), most)
    assert.equal(of('roomCleared').length, 0)
})

/** Points in a row along y, 3 cm apart. */
const row = (x, count, from = 0) => Array.from({ length: count }, (_, i) => ({ x, y: 1 + (from + i) * 0.03 + 0.01, z: 0.21, vision_class: 255 }))

test('the page never has a slot to draw that has not been filled since the clear', () => {
    const layer = createRoomLayer({ capacity: 2000 })
    const room = makeRoom()
    let taken = 0
    const filled = (x) => {
        const counts = []
        for (const message of room.sent.slice(taken)) {
            if (message.type === 'roomCleared') layer.clear()
            if (message.type !== 'room') continue
            layer.update(message)
            layer.place({ floorZ: 0, share: 1, people: [] })
            const { drawRange, attributes } = layer.object.geometry
            const xs = attributes.position.array.slice(0, drawRange.count * 3).filter((_, i) => i % 3 === 0)
            assert.ok(xs.every(x), `${drawRange.count} points after ${counts}`)
            counts.push(message.total)
        }
        taken = room.sent.length
        return counts
    }
    room.drive(3, row(3, 600))
    assert.deepEqual(filled((x) => x < 4), [600])
    room.worker({ type: 'clearRoom' })
    room.drive(3, row(6, 200))
    assert.deepEqual(filled((x) => x > 5), [200])
    room.drive(2, row(8, 300, 60))
    room.worker(pictureAt(900))
    room.drive(1, [...row(6, 3), ...row(8, 300, 60)])
    assert.deepEqual(filled((x) => x > 5), [200, 500])
})

for (const [reason, change] of [
    ['frame', () => ({ frame: 'map' })],
    ['mapStamp', () => ({ mapStamp: 2 })],
    ['poseJump', (room) => { room.jump(1.5); return {} }],
]) {
    test(`the room is cleared once by ${reason} and grows again from later scans`, () => {
        const room = makeRoom()
        room.drive(3, [WALL], { mapStamp: 1 })
        assert.equal(room.total(), 1)
        const extra = { mapStamp: 1, ...change(room) }
        room.drive(2, [WALL], extra)
        assert.deepEqual(room.of('roomCleared'), [{ type: 'roomCleared', reason }])
        assert.equal(room.of('room').length, 1)
        room.drive(2, [WALL], extra)
        assert.equal(room.of('roomCleared').length, 1)
        assert.deepEqual([room.of('room').length, room.total()], [2, 1])
    })
}

test('scans from before a jump that are displayed after it was seen are not added', () => {
    const { worker, view, pose, drive, of } = makeRoom()
    drive(3)
    for (const ms of [350, 360, 370, 380]) worker({ type: 'message', buffer: cloud(ms, [WALL]) })
    view(340, { poses: [pose(390, 0), pose(400, 2)] })
    assert.equal(of('roomCleared').length, 1)
    view(385)
    assert.equal(of('scan').at(-1).stampMs, MS + 380)
    assert.equal(of('room').length, 1)
})

test('scans from before a jump are not added after the button either', () => {
    const { worker, view, pose, drive, of } = makeRoom()
    drive(3)
    for (const ms of [350, 360, 370, 380]) worker({ type: 'message', buffer: cloud(ms, [WALL]) })
    view(340, { poses: [pose(390, 0), pose(400, 2)] })
    worker({ type: 'clearRoom' })
    view(385)
    assert.equal(of('scan').at(-1).stampMs, MS + 380)
    assert.equal(of('room').length, 1)
})

test('scans that wait to be displayed are added after the button', () => {
    const { worker, view, pose, drive, of, total } = makeRoom()
    drive(3)
    for (const ms of [350, 360, 370]) worker({ type: 'message', buffer: cloud(ms, [WALL]) })
    worker({ type: 'clearRoom' })
    view(375, { poses: [pose(400, 0)] })
    assert.equal(of('roomCleared').length, 1)
    assert.equal(total(), 1)
    assert.equal(of('room').length, 2)
})

test('a scan that comes after a later one was added is not added', () => {
    const { worker, view, poses, of } = makePeople()
    for (const [ms, showMs] of [[100, 100], [300, 300], [200, 310], [400, 400]]) {
        worker({ type: 'message', buffer: cloud(ms, [WALL]) })
        view(showMs, { poses })
    }
    assert.equal(of('room').at(-1)?.total, 1)
    const late = makePeople()
    for (const [ms, showMs] of [[100, 100], [300, 300], [200, 310]]) {
        late.worker({ type: 'message', buffer: cloud(ms, [WALL]) })
        late.view(showMs, { poses })
    }
    assert.equal(late.of('room').length, 0)
})

test('a scan that comes before its own display time is added, though a later one was prepared', () => {
    const { worker, view, poses, of } = makePeople()
    const scan = (ms) => worker({ type: 'message', buffer: cloud(ms, [WALL]) })
    scan(100)
    scan(300)
    view(100, { poses })
    scan(200)
    view(200)
    view(300)
    assert.equal(of('room').at(-1)?.total, 1)
})

test('scans from before a jump are not added however far the display is behind it', () => {
    const { worker, view, pose, of } = makePeople()
    const at = (ms, points) => worker({ type: 'message', buffer: cloud(ms, points) })
    const poses = Array.from({ length: 41 }, (_, i) => pose(i * 100, 0))
    for (let ms = 100; ms <= 4000; ms += 100) at(ms, [WALL])
    view(100, { poses })
    view(200, { poses: [pose(4050, 5)] })
    for (const ms of [1000, 1100, 1200, 1300]) view(ms)
    assert.equal(of('scan').at(-1).stampMs, MS + 1300)
    assert.equal(of('room').length, 0)
})

for (const [name, change] of [['', {}], [' and a new map before it', { mapStamp: 2 }]]) {
    test(`the room grows on after a step back of the clock${name}`, () => {
        const { worker, view, pose, of } = makePeople()
        const show = (ms, points, extra) => {
            worker({ type: 'message', buffer: cloud(ms, points) })
            view(ms, { poses: [pose(ms, 0)], mapStamp: 1, ...extra })
        }
        for (const ms of [3700, 3800, 3900]) show(ms, [WALL])
        assert.equal(of('room').at(-1).total, 1)
        if (change.mapStamp) show(4000, [], change)
        const before = of('room').length
        for (const ms of [100, 200, 300]) show(ms, [{ ...WALL, y: -1 }], change)
        assert.equal(of('scan').at(-1).stampMs, MS + 300)
        assert.equal(of('room').length, before + 1)
        for (let ms = 400; ms <= 2600; ms += 100) show(ms, ms < 2400 ? [] : [{ ...WALL, y: -2 }], change)
        assert.equal(of('room').length, before + 2)
    })
}

test('a new map seen while the display is still before a step back of the clock does not hold back the room', () => {
    const { worker, view, pose, of } = makePeople()
    const scan = (ms) => worker({ type: 'message', buffer: cloud(ms, [WALL]) })
    scan(3900)
    view(3900, { poses: [pose(3900, 0)], mapStamp: 1 })
    scan(100)
    view(3950, { mapStamp: 2 })
    for (const ms of [200, 300, 400]) {
        scan(ms)
        view(ms, { poses: [pose(ms, 0)], mapStamp: 2 })
    }
    assert.equal(of('room').at(-1)?.total, 1)
})

for (const [name, stepsBack] of [['', false], [', also on a clock that went back earlier', true]]) {
    test(`scans from before a jump that come more than two seconds late are not added${name}`, () => {
        const { worker, view, pose, of, drive, total } = makeRoom()
        const scan = (ms) => worker({ type: 'message', buffer: cloud(ms, [WALL]) })
        if (stepsBack) {
            scan(9000)
            view(9000, { poses: [pose(9000, 0)] })
        }
        drive(4)
        const before = of('room').length
        for (let ms = 500; ms <= 2500; ms += 100) view(ms, { poses: [pose(ms, 0)] })
        view(2600, { poses: [pose(2600, 5)] })
        assert.deepEqual(of('roomCleared').map(({ reason }) => reason).at(-1), 'poseJump')
        for (let ms = 500; ms <= 2500; ms += 100) scan(ms)
        view(2600)
        assert.equal(of('room').length, before)
        for (const ms of [2700, 2800, 2900]) {
            scan(ms)
            view(ms, { poses: [pose(ms, 5)] })
        }
        assert.equal(total(), 1)
    })
}

test('a new frame seen while the display is still before a step back of the clock does not hold back the room', () => {
    const { worker, view, pose, of } = makePeople()
    const scan = (ms) => worker({ type: 'message', buffer: cloud(ms, [WALL]) })
    scan(3900)
    view(3900, { poses: [pose(3900, 0)] })
    scan(100)
    view(3950, { frame: 'map' })
    for (const ms of [200, 300, 400]) {
        scan(ms)
        view(ms, { frame: 'map', poses: [pose(ms, 0)] })
    }
    assert.equal(of('room').at(-1)?.total, 1)
})

test('the room carries the last start of the map that was known', () => {
    const { drive, of } = makeRoom()
    drive(3, [WALL], { mapStamp: 7 })
    drive(3, [{ ...WALL, y: -1 }], { mapStamp: null })
    assert.deepEqual(of('room').map(({ mapStamp }) => mapStamp), [7, 7])
})

test('without memory for the room the scans are shown and one message says so', () => {
    const { error } = console
    const errors = []
    console.error = (...text) => errors.push(text.join(' '))
    const { Float64Array: Kept } = globalThis
    globalThis.Float64Array = class extends Kept {
        constructor(...given) {
            if (given[0] > 1e6) throw new RangeError('no memory')
            super(...given)
        }
    }
    try {
        const { drive, of } = makeRoom()
        drive(4)
        assert.deepEqual([of('scan').length, of('room').length], [4, 0])
        assert.equal(errors.length, 1)
        assert.match(errors[0], /memory/)
    } finally {
        globalThis.Float64Array = Kept
        console.error = error
    }
})

test('the button clears the room, and an empty room needs no answer', () => {
    const { worker, drive, of } = makeRoom()
    worker({ type: 'clearRoom' })
    assert.deepEqual(of('roomCleared'), [])
    drive(3)
    worker({ type: 'clearRoom' })
    assert.deepEqual(of('roomCleared'), [{ type: 'roomCleared', reason: 'button' }])
    drive(3)
    assert.equal(of('room').length, 2)
})

test('the room is kept over a close, and while it is switched off', () => {
    const { worker, drive, of } = makeRoom()
    drive(3)
    worker({ type: 'close' })
    drive(1)
    worker({ type: 'settings', room: false })
    drive(2, [{ ...WALL, y: -1 }])
    assert.equal(of('room').length, 1)
    assert.equal(of('roomCleared').length, 0)
    worker({ type: 'settings', room: true })
    drive(2, [{ ...WALL, y: -1 }])
    assert.equal(of('room').length, 1)
    drive(1, [{ ...WALL, y: -1 }])
    assert.equal(of('room').at(-1).total, 2)
})

test('there is no room in a frame that moves with the robot, nor before the floor is known', () => {
    for (const extra of [{ frame: 'base_footprint' }, { frame: 'base_link' }, { floorZ: null }]) {
        const { drive, of } = makeRoom()
        drive(6, [WALL], extra)
        assert.ok(of('scan').length > 0)
        assert.deepEqual([of('room').length, of('roomCleared').length], [0, 0])
    }
})

const DEVICE = 'maivin.local'
const NOW = 1_800_000_000_000
/** Two walls, 1.21 m above the floor. */
const WALLS = [...row(3, 40), ...row(5, 40)]

/** The points over and over, at least 500 of them. */
const repeated = (points) => Array.from({ length: Math.ceil(500 / points.length) }, () => points).flat()

/** A page's visit to a device whose rooms are kept in `storage`: a scan each 100 ms, all shown as they come. */
function visit(storage, { place = {}, base = 0, clock = { ms: NOW }, open = true } = {}) {
    const sent = []
    const layer = createRoomLayer({ capacity: 2000 })
    const cache = createRoomCache({ storage: () => storage, now: () => clock.ms })
    const worker = createScanWorker((message) => {
        sent.push(message)
        if (message.type === 'roomCleared') layer.clear()
        if (message.type === 'room') layer.update(message)
    }, { openSocket: () => ({ stop() {} }), cache })
    worker({ type: 'settings', radius: 0.5, personClass: 0 })
    if (open) worker({ type: 'open', url: '', device: DEVICE })
    let ms = 0
    const visited = {
        worker, sent, clock, base, layer, facing: LEVEL,
        of: (type) => sent.filter((m) => m.type === type),
        async drive(times, points = WALLS, extra = {}, message = {}) {
            for (let i = 0; i < times; i++) {
                ms += 100
                clock.ms += 100
                worker({ type: 'message', buffer: cloud(ms, repeated(points)), ...message })
                const pose = { stampMs: MS + ms, p: [visited.base, 0, 1], q: visited.facing }
                worker({ type: 'view', displayMs: MS + ms, frame: 'odom', scanFrame: 'lidar', floorZ: 0, mapStamp: 1, poses: [pose], ...place, ...extra })
                await settled()
            }
        },
    }
    return visited
}

/** A storage with the room of WALLS, which a visit left there as its page was hidden. */
async function leftRoom({ points } = {}) {
    const storage = createIndexedDb()
    const before = visit(storage)
    await before.drive(4, points)
    before.worker({ type: 'hidden' })
    await settled()
    assert.equal(storage.writes, 1)
    return storage
}

const keptRooms = (storage) => [...(storage.kept.get('rooms')?.values() ?? [])]

test('after a reload the whole room is sent once three scans have matched it', async () => {
    const storage = await leftRoom()
    const { drive, of, layer } = visit(storage)
    await drive(3, row(3, 40))
    assert.equal(of('room').at(-1).total, 40)
    await drive(1, row(3, 40))
    assert.deepEqual(of('roomCleared'), [{ type: 'roomCleared', reason: 'saved' }])
    const { first, count, total } = of('room').at(-1)
    assert.deepEqual({ first, count, total }, { first: 0, count: 80, total: 80 })
    assert.equal(layer.count, 80)
    await drive(3, row(7, 5))
    assert.equal(of('room').at(-1).total, 85)
    assert.equal(of('roomCleared').length, 1)
})

test('a saved room comes without a clear when the page has no points', async () => {
    const storage = await leftRoom()
    const { worker, drive, of } = visit(storage)
    worker({ type: 'view', displayMs: MS, frame: 'odom', scanFrame: 'lidar', floorZ: 0, mapStamp: 1, poses: [] })
    await settled()
    await drive(3)
    assert.equal(of('room').at(-1).total, 80)
    assert.equal(of('roomCleared').length, 0)
})

for (const [name, options] of [
    ['a new map stamp', { place: { mapStamp: 2 } }],
    ['a new frame', { place: { frame: 'map' } }],
    ['a room over a day old', { clock: { ms: NOW + 25 * 60 * 60 * 1000 } }],
    ['odometry that began again with the same map stamp', { base: 1.5 }],
    ['odometry that began again 30 cm away', { base: 0.3 }],
]) {
    test(`${name}: the saved room is never sent and a new one is built and saved`, async () => {
        const storage = await leftRoom()
        const { worker, drive, of } = visit(storage, options)
        await drive(6, row(3, 30))
        assert.deepEqual(of('roomCleared'), [])
        assert.deepEqual(of('room').map(({ total }) => total), [30])
        assert.deepEqual(keptRooms(storage), [])
        worker({ type: 'hidden' })
        await settled()
        assert.deepEqual(keptRooms(storage).map(({ positions }) => positions.length), [90])
    })
}

test('another device does not get the saved room', async () => {
    const storage = await leftRoom()
    const { worker, drive, of } = visit(storage, { open: false })
    worker({ type: 'open', url: '', device: '10.0.0.7' })
    await drive(6, row(3, 30))
    assert.deepEqual(of('room').map(({ total }) => total), [30])
    assert.equal(keptRooms(storage).length, 1)
})

test('messages of the page name the device as well', async () => {
    const storage = createIndexedDb()
    const before = visit(storage, { open: false })
    await before.drive(4, WALLS, {}, { device: 'simulated' })
    before.worker({ type: 'hidden' })
    await settled()
    assert.deepEqual(keptRooms(storage).map(({ device }) => device), ['simulated'])
})

test('messages without a device leave the storage alone', async () => {
    const storage = await leftRoom()
    const { open } = storage
    let opened = 0
    storage.open = (...given) => {
        opened++
        return open(...given)
    }
    const { worker, drive, of } = visit(storage, { open: false })
    await drive(110, row(3, 30))
    worker({ type: 'hidden' })
    worker({ type: 'clearRoom' })
    await drive(5, row(3, 30))
    worker({ type: 'hidden' })
    await settled()
    assert.equal(opened, 0)
    assert.equal(storage.writes, 1)
    assert.equal(keptRooms(storage).length, 1)
    assert.deepEqual(of('room').map(({ total }) => total), [30, 30])
    assert.deepEqual(of('roomCleared').map(({ reason }) => reason), ['button'])
})

test('the saved room waits for the floor, for a frame fixed to it and for the room to be switched on', async () => {
    const storage = await leftRoom()
    const { worker, drive, of } = visit(storage)
    await drive(3, WALLS, { frame: 'base_footprint' })
    await drive(3, WALLS, { floorZ: null })
    worker({ type: 'settings', room: false })
    await drive(3)
    assert.equal(keptRooms(storage).length, 1)
    worker({ type: 'settings', room: true })
    await drive(4)
    assert.equal(of('room').at(-1).total, 80)
    assert.equal(of('roomCleared').at(-1)?.reason, 'saved')
})

test('a saved room turned by 2 degrees about the sensor is dropped', async () => {
    const round = [
        ...Array.from({ length: 100 }, (_, i) => [3, i * 0.03]),
        ...Array.from({ length: 30 }, (_, i) => [5 + i * 0.03, 1]),
    ].map(([metres, angle]) => ({ x: metres * Math.cos(angle), y: metres * Math.sin(angle), z: 0.21, vision_class: 255 }))
    for (const [degrees, given] of [[0, true], [2, false], [-2, false]]) {
        const storage = createIndexedDb()
        const before = visit(storage, { base: 4 })
        await before.drive(4, round)
        before.worker({ type: 'hidden' })
        await settled()
        const next = visit(storage, { base: 4 })
        const half = (degrees * Math.PI) / 360
        next.facing = [0, 0, Math.sin(half), Math.cos(half)]
        await next.drive(4, round)
        assert.equal(keptRooms(storage).length, given ? 1 : 0, `${degrees} degrees`)
        assert.equal(next.of('roomCleared').some(({ reason }) => reason === 'saved'), given, `${degrees} degrees`)
    }
})

test('people do not count when scans are compared with the saved room', async () => {
    const storage = await leftRoom()
    const { drive, of } = visit(storage)
    const crowd = Array.from({ length: 60 }, (_, i) => ({ x: 2, y: -1 + i * 0.002, z: 0.2, vision_class: 0, instance_id: 1, track_id: 7 }))
    await drive(4, [...repeated(row(3, 40)), ...repeated(crowd)])
    assert.equal(of('room').at(-1).total, 80)
})

test('a jump while the saved room is compared drops it', async () => {
    const storage = await leftRoom()
    const visited = visit(storage)
    await visited.drive(2)
    visited.base = 1.5
    await visited.drive(1)
    assert.deepEqual(keptRooms(storage), [])
    visited.base = 0
    await visited.drive(5)
    assert.equal(visited.of('roomCleared').some(({ reason }) => reason === 'saved'), false)
})

for (const [name, place] of [['map stamp', { mapStamp: 2 }], ['frame', { frame: 'map' }]]) {
    test(`a new ${name} while the saved room is loaded or compared drops it`, async () => {
        for (const scans of [0, 1, 2]) {
            const storage = await leftRoom()
            const { worker, drive, of } = visit(storage)
            worker({ type: 'view', displayMs: MS, frame: 'odom', scanFrame: 'lidar', floorZ: 0, mapStamp: 1, poses: [] })
            if (scans > 0) await settled()
            await drive(scans)
            await drive(6, WALLS, place)
            assert.deepEqual(keptRooms(storage), [], `after ${scans} scans`)
            assert.equal(of('roomCleared').some(({ reason }) => reason === 'saved'), false, `after ${scans} scans`)
        }
    })
}

test('a saved room with fewer points than the page has takes their place', async () => {
    const storage = await leftRoom({ points: [...row(3, 40), ...row(5, 20)] })
    const { drive, of, layer } = visit(storage)
    await drive(4, WALLS, { mapStamp: null })
    assert.equal(layer.count, 80)
    await drive(4)
    assert.deepEqual(of('room').map(({ total }) => total).slice(0, 2), [80, 60])
})

test('nothing is saved when the page is hidden after Clear room', async () => {
    const storage = createIndexedDb()
    const { worker, drive } = visit(storage)
    await drive(4)
    worker({ type: 'clearRoom' })
    worker({ type: 'hidden' })
    await settled()
    assert.equal(storage.writes, 0)
})

test('Clear room clears the saved room, also before the page has points', async () => {
    for (const scans of [1, 6]) {
        const storage = await leftRoom()
        const first = visit(storage)
        await first.drive(scans)
        first.worker({ type: 'clearRoom' })
        await settled()
        assert.deepEqual(keptRooms(storage), [], `after ${scans} scans`)
        const next = visit(storage)
        await next.drive(3, row(7, 5))
        assert.equal(next.of('room').at(-1).total, 5)
    }
})

test('Clear room deletes the saved room of a device whose room was never switched on', async () => {
    const storage = await leftRoom()
    const page = visit(storage)
    page.worker({ type: 'settings', room: false })
    await page.drive(2)
    page.worker({ type: 'clearRoom' })
    await settled()
    assert.deepEqual(keptRooms(storage), [])
})

test('the room is saved every 10 s while it is hit, and as the page is hidden', async () => {
    const storage = createIndexedDb()
    const { worker, drive } = visit(storage)
    await drive(100)
    assert.equal(storage.writes, 0)
    await drive(2)
    assert.equal(storage.writes, 1)
    await drive(98)
    assert.equal(storage.writes, 1)
    await drive(2)
    assert.equal(storage.writes, 2)
    await drive(5)
    worker({ type: 'hidden' })
    await settled()
    assert.equal(storage.writes, 3)
    worker({ type: 'hidden' })
    worker({ type: 'settings', room: false })
    await drive(120)
    assert.equal(storage.writes, 3)
})

for (const fault of ['refused', 'blocked', 'silent', 'full', 'aborted', 'cut']) {
    test(`with storage ${fault} the page is sent the same as without a saved room`, async () => {
        const { warn } = console
        console.warn = () => {}
        try {
            const run = async (storage) => {
                const { worker, drive, sent } = visit(storage)
                await drive(110)
                worker({ type: 'hidden' })
                worker({ type: 'close' })
                await drive(5)
                worker({ type: 'clearRoom' })
                await drive(5)
                return sent
            }
            assert.deepEqual(await run(Object.assign(createIndexedDb(), { fault })), await run(createIndexedDb()))
        } finally {
            console.warn = warn
        }
    })
}
