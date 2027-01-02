// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPeopleTrack } from '../../src/js/peopleTrack.js'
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
    const { scan, view, pose, of } = makePeople()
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
