// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScanFeed } from '../../src/js/scanFeed.js'
import { createTfTracks } from '../../src/js/tfTracks.js'

const LEVEL = { x: 0, y: 0, z: 0, w: 1 }

function make({ mock = false } = {}) {
    const workers = []
    const subscriptions = []
    const events = []
    let chooseTopic = null
    const feed = createScanFeed({
        createWorker() {
            const worker = { posted: [], transfers: [], postMessage(m, t) { this.posted.push(m); this.transfers.push(t) }, terminate() { this.ended = true } }
            workers.push(worker)
            return worker
        },
        topicWatch: mock ? null : (onTopic) => {
            chooseTopic = onTopic
            return { start: () => onTopic('fusion/lidar'), stop: () => events.push('watch stopped') }
        },
        subscribe: (key, onBytes) => {
            const entry = { key, onBytes, open: true }
            subscriptions.push(entry)
            return () => { entry.open = false }
        },
        location: { protocol: 'https:', host: 'maivin.local' },
        onScan: (scan) => events.push(['scan', scan.stampMs]),
        onPeople: ({ stampMs, people }) => events.push(['people', stampMs, people.length]),
        onRoom: ({ total }) => events.push(['room', total]),
        onRoomCleared: () => events.push(['room cleared']),
        onArrived: (topic, stampMs) => events.push(['arrived', topic, stampMs]),
        onFailed: (error) => events.push(['failed', error.message]),
    })
    const say = (data) => workers[0].onmessage({ data })
    const posted = (type) => workers.flatMap((w) => w.posted).filter((m) => m.type === type)
    return { feed, workers, subscriptions, events, say, posted, choose: (topic) => chooseTopic(topic) }
}

test('nothing is connected until the view shows', () => {
    const { workers, subscriptions } = make()
    assert.equal(workers.length, 0)
    assert.equal(subscriptions.length, 0)
})

test('showing opens the stream, hiding closes it, and showing again reopens it', () => {
    const { feed, workers, posted, events } = make()
    feed.show()
    feed.show()
    assert.deepEqual(posted('open'), [
        { type: 'open', url: 'wss://maivin.local/api/rt/fusion/lidar/?compress=false', device: 'maivin.local' },
    ])
    feed.hide()
    feed.hide()
    assert.equal(posted('close').length, 1)
    assert.deepEqual(events, ['watch stopped'])
    feed.show()
    assert.equal(posted('open').length, 2)
    assert.equal(workers.length, 1)
})

test('another topic opens the stream again', () => {
    const { feed, posted, choose, events, say } = make()
    feed.show()
    choose('lidar/points')
    assert.ok(posted('open')[1].url.includes('/lidar/points/'))
    say({ type: 'arrived', stampMs: 5, frameId: 'lidar' })
    assert.deepEqual(events.at(-1), ['arrived', 'lidar/points', 5])
    assert.equal(feed.topic, 'lidar/points')
})

test('messages still on their way after hiding are ignored', () => {
    const { feed, say, events } = make()
    feed.show()
    feed.hide()
    say({ type: 'arrived', stampMs: 5, frameId: 'lidar' })
    say({ type: 'scan', stampMs: 5, positions: new Float32Array(3), count: 1 })
    assert.deepEqual(events, ['watch stopped'])
    assert.equal(feed.newestMs, null)
})

test('messages from before the view was hidden are ignored after it shows again', () => {
    for (const mock of [true, false]) {
        const { feed, say, events } = make({ mock })
        feed.show()
        for (let i = 0; i < 2; i++) {
            feed.hide()
            feed.show()
        }
        events.length = 0
        feed.view({ displayMs: 5, frame: 'odom', floorZ: 0, mapStampMs: null }, createTfTracks())
        say({ type: 'people', stampMs: 5, frame: 'odom', people: [{ id: 1 }], surfaces: [] })
        say({ type: 'closed' })
        say({ type: 'arrived', stampMs: 5, frameId: 'lidar' })
        say({ type: 'scan', stampMs: 5, frame: 'odom', positions: new Float32Array(3), count: 1 })
        assert.deepEqual(events, [])
        assert.equal(feed.newestMs, null)
        say({ type: 'closed' })
        say({ type: 'scan', stampMs: 6, frame: 'odom', positions: new Float32Array(3), count: 1 })
        assert.deepEqual(events, [['scan', 6]])
    }
})

test('the simulated source hands its messages to the worker only while shown', () => {
    const { feed, workers, subscriptions, posted } = make({ mock: true })
    feed.show()
    assert.equal(subscriptions[0].key, 'fusion/lidar')
    const buffer = new ArrayBuffer(8)
    subscriptions[0].onBytes(buffer)
    assert.deepEqual(posted('message'), [{ type: 'message', buffer, device: 'maivin.local simulated' }])
    assert.deepEqual(workers[0].transfers.at(-1), [buffer])
    assert.equal(posted('open').length, 0)
    feed.hide()
    assert.equal(subscriptions[0].open, false)
})

test('each view carries the pose samples not sent before, once the scan frame is known', () => {
    const { feed, say, posted } = make()
    const tracks = createTfTracks()
    const view = (displayMs, frame = 'odom') => feed.view({ displayMs, frame, floorZ: 0, mapStampMs: 7 }, tracks)
    tracks.setStatic('base_link', 'lidar', { x: 0, y: 0, z: 1 }, LEVEL)
    tracks.push('odom', 'base_link', 1000, { x: 1, y: 0, z: 0 }, LEVEL)
    feed.show()
    view(1000)
    say({ type: 'arrived', stampMs: 1000, frameId: 'lidar' })
    view(1010)
    view(1020)
    tracks.push('odom', 'base_link', 1100, { x: 2, y: 0, z: 0 }, LEVEL)
    view(1100)
    assert.deepEqual(posted('view').map((v) => v.poses.map((p) => p.stampMs)), [[], [1000], [], [1100]])
    assert.deepEqual(posted('view')[1], {
        type: 'view', displayMs: 1010, frame: 'odom', scanFrame: 'lidar', floorZ: 0, mapStamp: 7,
        poses: [{ stampMs: 1000, p: [1, 0, 1], q: [0, 0, 0, 1] }],
    })
    view(1110, 'base_link')
    view(1120)
    assert.deepEqual(posted('view').at(-1).poses.map((p) => p.stampMs), [1000, 1100])
})

test('a scan placed in another frame than the one asked for is ignored', () => {
    const { feed, say, events } = make()
    const scan = (stampMs, frame) => say({ type: 'scan', stampMs, frame, positions: new Float32Array(3), count: 1 })
    const view = (frame) => feed.view({ displayMs: 5, frame, floorZ: 0, mapStampMs: null }, createTfTracks())
    feed.show()
    view('odom')
    scan(1, 'odom')
    view('map')
    scan(2, 'odom')
    scan(3, 'map')
    assert.deepEqual(events, [['scan', 1], ['room cleared'], ['scan', 3]])
})

test('a worker that fails before it answers is reported, and one that fails later is not', () => {
    const { error } = console
    console.error = () => {}
    try {
        const { feed, workers, say, events } = make()
        feed.show()
        workers[0].onerror({})
        assert.deepEqual(events, [['failed', 'the LiDAR worker did not load']])
        say({ type: 'state', connected: true })
        workers[0].onerror({ message: 'one message' })
        assert.equal(events.length, 1)
    } finally {
        console.error = error
    }
})

test('dispose closes the stream and ends the worker', () => {
    const { feed, workers, posted } = make()
    feed.dispose()
    feed.show()
    feed.dispose()
    assert.equal(posted('close').length, 1)
    assert.equal(workers[0].ended, true)
    assert.equal(feed.shown, false)
})

test('new tracks send every sample again', () => {
    const { feed, say, posted } = make()
    feed.show()
    say({ type: 'arrived', stampMs: 1000, frameId: 'lidar' })
    for (let i = 0; i < 2; i++) {
        const tracks = createTfTracks()
        tracks.push('odom', 'lidar', 1000, { x: 1, y: 0, z: 0 }, LEVEL)
        feed.view({ displayMs: 1000, frame: 'odom', floorZ: 0, mapStampMs: null }, tracks)
    }
    assert.deepEqual(posted('view').map((v) => v.poses.length), [1, 1])
})

test('the newest stamp is known until the topic changes', () => {
    const { feed, say, choose } = make()
    feed.show()
    say({ type: 'arrived', stampMs: 1000, frameId: 'lidar' })
    say({ type: 'arrived', stampMs: 1100, frameId: 'lidar' })
    assert.equal(feed.newestMs, 1100)
    choose('lidar/points')
    assert.equal(feed.newestMs, null)
})

test('settings are sent to the worker, and again to one made later', () => {
    const { feed, posted } = make()
    feed.settings({ quality: 2 })
    assert.equal(posted('settings').length, 0)
    feed.show()
    feed.settings({ quality: 3 })
    feed.settings({ quality: 3 })
    assert.deepEqual(posted('settings'), [{ type: 'settings', quality: 2 }, { type: 'settings', quality: 3 }])
})

test('a worker that cannot be made leaves the feed closed', () => {
    const feed = createScanFeed({
        createWorker: () => { throw new Error('no worker') },
        topicWatch: null,
        subscribe: () => assert.fail('subscribed'),
        location: { protocol: 'http:', host: 'device' },
        onScan() {},
        onArrived() {},
    })
    assert.throws(feed.show)
    assert.equal(feed.shown, false)
    feed.hide()
})

test('the people of a scan are passed on while the view shows', () => {
    const { feed, say, events } = make()
    feed.show()
    feed.view({ displayMs: 5, frame: 'odom', floorZ: 0, mapStampMs: null }, createTfTracks())
    say({ type: 'people', stampMs: 5, frame: 'odom', people: [{ id: 1 }], surfaces: [] })
    assert.deepEqual(events.at(-1), ['people', 5, 1])
    say({ type: 'people', stampMs: 6, frame: 'map', people: [{ id: 1 }], surfaces: [] })
    assert.deepEqual(events.at(-1), ['people', 5, 1])
    feed.hide()
    const { length } = events
    say({ type: 'people', stampMs: 6, frame: 'odom', people: [], surfaces: [] })
    assert.equal(events.length, length)
})

test('changes of the room are passed on whether or not the view shows', () => {
    const { feed, say, events } = make()
    feed.show()
    feed.view({ displayMs: 0, frame: 'odom', floorZ: 0, mapStampMs: null }, createTfTracks())
    say({ type: 'room', frame: 'odom', mapStamp: null, first: 0, count: 1, total: 4 })
    feed.hide()
    events.length = 0
    say({ type: 'room', frame: 'odom', mapStamp: null, first: 4, count: 1, total: 5 })
    say({ type: 'roomCleared', reason: 'poseJump' })
    assert.deepEqual(events, [['room', 5], ['room cleared']])
})

test('a view with another frame or map clears the room at once, and what was on its way for the one before is left out', () => {
    const { feed, say, events } = make()
    const view = (frame, mapStampMs) => feed.view({ displayMs: 0, frame, floorZ: 0, mapStampMs }, createTfTracks())
    const room = (frame, mapStamp, total) => say({ type: 'room', frame, mapStamp, first: 0, count: 1, total })
    feed.show()
    view('odom', null)
    view('odom', 5)
    room('odom', null, 1)
    view('odom', null)
    room('odom', 5, 2)
    assert.deepEqual(events.splice(0), [['room', 1], ['room', 2]])
    view('odom', 6)
    room('odom', 5, 3)
    room('odom', 6, 4)
    assert.deepEqual(events.splice(0), [['room cleared'], ['room', 4]])
    view('map', 6)
    room('odom', 6, 5)
    room('map', 6, 6)
    assert.deepEqual(events.splice(0), [['room cleared'], ['room', 6]])
})

test('a picture is handed over with its pixels, and the room is cleared on request', () => {
    const { feed, workers, posted } = make()
    const picture = { stampMs: 3, width: 1, height: 1, pixels: new Uint8ClampedArray(4), calibration: {} }
    feed.picture(picture)
    feed.clearRoom()
    feed.view({ displayMs: 0, frame: 'odom', floorZ: 0, mapStampMs: null }, createTfTracks())
    assert.equal(workers.length, 0)
    feed.show()
    feed.picture(picture)
    feed.clearRoom()
    assert.deepEqual(posted('frame'), [{ type: 'frame', ...picture }])
    assert.deepEqual(workers[0].transfers[workers[0].posted.findIndex((m) => m.type === 'frame')], [picture.pixels.buffer])
    assert.deepEqual(posted('clearRoom'), [{ type: 'clearRoom' }])
})

test('the worker is asked to save the room, whether or not the view shows', () => {
    const { feed, workers, posted } = make()
    feed.saveRoom()
    assert.equal(workers.length, 0)
    feed.show()
    feed.saveRoom()
    feed.hide()
    feed.saveRoom()
    assert.deepEqual(posted('hidden'), [{ type: 'hidden' }, { type: 'hidden' }])
})
