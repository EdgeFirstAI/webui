// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { encodePointCloud2 } from '../../src/js/navCodec.js'
import { decodePackedAsync } from '../../src/js/packedCloud.js'
import createReconnectingSocket from '../../src/js/reconnectingSocket.js'
import { createScanTiming } from '../../src/js/scanTiming.js'
import { createScanWorker } from '../../src/js/scanWorker.js'
import { arrayBufferOf, encodePacked, packedHeader } from './fixtures/packedCloud.mjs'
import { LAYOUTS } from './fixtures/pointCloud.mjs'

const EPOCH_S = 1700000000
const MS = EPOCH_S * 1000
const OPEN = 1
const CLOSED = 3
const FIELDS = LAYOUTS.fusionReflect.slice(3).map(([name, datatype]) => ({ name, datatype }))
const POINTS = [{ x: 1, y: 2, z: 3, reflect: 9 }]

const stampOf = (ms) => ({ sec: EPOCH_S + Math.floor(ms / 1000), nanosec: (ms % 1000) * 1e6 })
const packed = (ms, { points = POINTS, fields = FIELDS, compressed = true } = {}) => encodePacked({ ...stampOf(ms), points, fields }, { compressed })
const load = (name) => arrayBufferOf(readFileSync(new URL(`./fixtures/packed/${name}`, import.meta.url)))
const decoding = new Set()

function decode(buffer) {
    const running = decodePackedAsync(buffer)
    decoding.add(running)
    running.catch(() => {}).finally(() => decoding.delete(running))
    return running
}

/** Resolves once no scan is being decoded or waits to be. */
async function settled() {
    do {
        await Promise.allSettled(decoding)
        await new Promise((resolve) => setImmediate(resolve))
    } while (decoding.size > 0)
}

function plain(ms, points = POINTS, layout = 'fusionReflect') {
    const fields = LAYOUTS[layout].map(([name, datatype]) => ({ name, datatype, count: 1 }))
    const filled = points.map((p) => Object.fromEntries(fields.map(({ name }) => [name, p[name] ?? 0])))
    return encodePointCloud2({ header: { stamp: stampOf(ms), frameId: 'lidar' }, fields, points: filled }).slice().buffer
}

function make() {
    const opened = []
    const waiting = []
    const delays = []
    const sent = []
    const timers = []
    class FakeWebSocket {
        constructor(url) {
            Object.assign(this, { url, readyState: OPEN, texts: [], closed: 0 })
            opened.push(this)
        }
        send(text) {
            assert.equal(this.readyState, OPEN)
            this.texts.push(JSON.parse(text))
        }
        close() { this.closed++; this.readyState = CLOSED }
        drop() { this.readyState = CLOSED; this.onclose({}) }
        get acks() { return this.texts.filter((t) => t.ack).map(({ ack }) => ack) }
    }
    const worker = createScanWorker((message) => sent.push(message), {
        openSocket: (options) => createReconnectingSocket({
            ...options,
            WebSocketImpl: FakeWebSocket,
            setTimer: (fn, ms) => { waiting.push(fn); delays.push(ms) },
            clearTimer() {},
            logger: { log() {}, warn() {} },
        }),
        decode,
        openTiming: (options) => createScanTiming({ ...options, now: () => 5, setTimer: (fn) => timers.push(fn), clearTimer() {} }),
    })
    const open = (extra = {}) => {
        worker({ type: 'open', url: 'wss://a/fusion/?format=packed', device: 'a', ...extra })
        opened.at(-1).onopen()
        return opened.at(-1)
    }
    const view = (ms, extra = {}) => worker({
        type: 'view', displayMs: MS + ms, frame: 'odom', floorZ: 0, mapStamp: null, poses: [{ stampMs: MS + ms, p: [0, 0, 0], q: [0, 0, 0, 1] }], ...extra,
    })
    const of = (type) => sent.filter((m) => m.type === type)
    return { worker, opened, delays, sent, timers, open, view, of, reconnect: () => { waiting.pop()(); opened.at(-1).onopen(); return opened.at(-1) } }
}

/** The warnings on the console while `run` runs. */
async function warnings(t, run) {
    const { mock } = t.mock.method(console, 'warn', () => {})
    await run()
    return mock.calls.map(({ arguments: args }) => args.join(' '))
}

for (const compressed of [true, false]) {
    test(`a packed scan is shown as the plain one is, body compressed: ${compressed}`, async () => {
        const points = Array.from({ length: 300 }, (_, i) => ({
            x: 2 + i / 100, y: -1, z: 0.25, vision_class: i % 3 ? 255 : 0, instance_id: 1, track_id: 7, reflect: i % 100,
        })).concat({ x: NaN, y: NaN, z: NaN }, { x: 0, y: 0, z: 0 })
        const [a, b] = [make(), make()]
        for (const { worker } of [a, b]) worker({ type: 'settings', radius: 0.5, personClass: 0 })
        a.open().onmessage({ data: plain(100, points) })
        b.open().onmessage({ data: packed(100, { points, compressed }) })
        await settled()
        for (const { view } of [a, b]) view(100)
        for (const type of ['arrived', 'people']) assert.deepEqual(b.of(type), a.of(type), type)
        const [shown] = a.of('scan')
        const [scan] = b.of('scan')
        assert.equal(scan.count, 300)
        assert.deepEqual(scan.labels, shown.labels)
        assert.ok(scan.labels.includes(1))
        scan.positions.forEach((v, i) => assert.ok(Math.abs(v - shown.positions[i]) <= 0.001 + 1e-6))
    })
}

test('each decoded packed scan is confirmed once', async () => {
    const { open, of } = make()
    const ws = open()
    for (const ms of [100, 200, 300]) ws.onmessage({ data: packed(ms) })
    assert.deepEqual(ws.acks, [])
    assert.equal(of('arrived').length, 3)
    await settled()
    assert.deepEqual(ws.acks, [100, 200, 300].map(stampOf))
})

test('a scan can be shown as soon as it is confirmed', async () => {
    const { open, view, of } = make()
    const ws = open()
    const send = ws.send.bind(ws)
    ws.send = (text) => {
        send(text)
        view(100)
    }
    ws.onmessage({ data: packed(100) })
    await settled()
    assert.equal(of('scan').length, 1)
})

test('a stamp before 1970 is confirmed as it came', async () => {
    const { open } = make()
    const ws = open()
    ws.onmessage({ data: encodePacked({ sec: -5, nanosec: 4000000000, points: POINTS }) })
    await settled()
    assert.deepEqual(ws.acks, [{ sec: -5, nanosec: 4000000000 }])
})

test('plain scans on a connection that asked for packed ones are shown and not confirmed', () => {
    const { open, view, of } = make()
    const ws = open()
    ws.onmessage({ data: plain(100) })
    view(100)
    assert.equal(of('scan').length, 1)
    assert.deepEqual(ws.texts, [])
    assert.deepEqual(of('state').at(-1), { type: 'state', connected: true, packed: false, topicHasReflect: true })
})

test('the state says packed from the first packed scan of each connection', async () => {
    const { open, of, reconnect } = make()
    const ws = open()
    ws.onmessage({ data: packed(100) })
    await settled()
    ws.onmessage({ data: plain(200) })
    ws.drop()
    reconnect().onmessage({ data: plain(300) })
    assert.deepEqual(of('state').map((s) => [s.connected, s.packed, s.topicHasReflect]), [
        [false, false, false], [true, false, false], [true, true, false], [true, true, true], [false, true, true], [true, false, true],
    ])
})

test('a scan is decoded after those that came before it', async () => {
    const { open, of } = make()
    const ws = open()
    ws.onmessage({ data: packed(100) })
    ws.onmessage({ data: plain(200, [{ x: 1, y: 1, z: 1 }], 'xyz') })
    await settled()
    assert.deepEqual(of('state').map((s) => s.topicHasReflect), [false, false, false, true, false])
})

test('rejected scans whose stamp can be read are confirmed, and the scans after them are shown', async (t) => {
    const { open, view, of } = make()
    const ws = open()
    const said = await warnings(t, async () => {
        ws.onmessage({ data: packed(100).slice(0, -3) })
        ws.onmessage({ data: arrayBufferOf(packedHeader({ version: 9, ...stampOf(200) })) })
        ws.onmessage({ data: packed(300) })
        await settled()
    })
    assert.deepEqual([...ws.acks].sort((a, b) => a.nanosec - b.nanosec), [100, 200, 300].map(stampOf))
    assert.equal(ws.closed, 0)
    view(300)
    assert.deepEqual(of('scan').map((s) => s.stampMs), [MS + 300])
    assert.ok(said.length >= 1)
})

for (const [what, damaged] of [
    ['body', (ms) => packed(ms).slice(0, -3)],
    ['header', (ms) => arrayBufferOf(packedHeader({ version: 9, ...stampOf(ms) }))],
]) {
    test(`a server that waits at two unconfirmed scans goes on after several with a damaged ${what}`, async (t) => {
        const { open, view, of } = make()
        const ws = open()
        const queue = [100, 200, 300, 400].map(damaged).concat(packed(500))
        await warnings(t, async () => {
            let written = 0
            for (let turn = 0; turn < 5; turn++) {
                while (written < queue.length && written - ws.acks.length < 2) ws.onmessage({ data: queue[written++] })
                await settled()
            }
        })
        assert.deepEqual(ws.acks, [100, 200, 300, 400, 500].map(stampOf))
        view(500)
        assert.deepEqual(of('scan').map((s) => s.stampMs), [MS + 500])
    })
}

test('every damaged file is rejected and does not stop the worker', async (t) => {
    const { open, of, view } = make()
    const ws = open()
    await warnings(t, async () => {
        for (const name of ['truncated', 'too-long.deflated', 'short.deflated', 'trailing.deflated']) ws.onmessage({ data: load(`${name}.packed`) })
        await settled()
    })
    assert.equal(ws.acks.length, 4)
    view(100)
    assert.equal(of('scan').length, 0)
    ws.onmessage({ data: packed(100) })
    await settled()
    view(100)
    assert.equal(of('scan').length, 1)
})

test('a packed scan whose stamp cannot be read closes the connection, which opens again', async (t) => {
    const { opened, open, view, of, reconnect } = make()
    const ws = open()
    await warnings(t, () => ws.onmessage({ data: packed(100).slice(0, 9) }))
    assert.equal(ws.closed, 1)
    assert.deepEqual(ws.texts, [])
    ws.onclose({})
    const next = reconnect()
    assert.equal(opened.length, 2)
    next.onmessage({ data: packed(200) })
    await settled()
    view(200)
    assert.equal(of('scan').length, 1)
    assert.deepEqual(next.acks, [stampOf(200)])
})

test('a server that sends only scans whose stamp cannot be read is connected to once a second', async (t) => {
    const { opened, delays, open, reconnect } = make()
    let ws = open()
    await warnings(t, () => {
        for (let turn = 1; turn <= 5; turn++) {
            ws.onmessage({ data: packed(100).slice(0, 9) })
            assert.equal(opened.length, turn)
            ws.onclose({})
            assert.equal(opened.length, turn)
            ws = reconnect()
        }
    })
    assert.deepEqual(delays, [1000, 1000, 1000, 1000, 1000])
    assert.deepEqual(opened.flatMap((socket) => socket.texts), [])
})

test('a scan still being decoded when its connection is lost is shown and confirmed nowhere', async (t) => {
    const { open, view, of, reconnect } = make()
    const ws = open()
    ws.onmessage({ data: packed(100) })
    ws.drop()
    const next = reconnect()
    assert.deepEqual(await warnings(t, settled), [])
    assert.deepEqual([ws.texts, next.texts], [[], []])
    view(100)
    assert.equal(of('scan').length, 1)
})

test('a scan still being decoded when another topic is opened or the stream is closed is dropped', async () => {
    for (const leave of [({ open }) => open({ url: 'wss://a/points' }), ({ worker }) => worker({ type: 'close' })]) {
        const all = make()
        const ws = all.open()
        ws.onmessage({ data: packed(100) })
        ws.onmessage({ data: plain(200) })
        leave(all)
        await settled()
        all.view(200)
        assert.equal(all.of('scan').length, 0)
        assert.deepEqual(all.opened.flatMap((ws) => ws.texts), [])
        assert.equal(all.of('state').at(-1).topicHasReflect, false)
    }
})

test('a packed message of the page is shown', async (t) => {
    const { worker, view, of } = make()
    worker({ type: 'message', buffer: packed(100), device: 'a simulated' })
    await warnings(t, () => worker({ type: 'message', buffer: packed(200).slice(0, 9) }))
    await settled()
    view(100)
    assert.equal(of('scan').length, 1)
})

test('without timing nothing but confirmations is sent', async () => {
    const { open, timers, of } = make()
    const ws = open()
    assert.equal(ws.url, 'wss://a/fusion/?format=packed')
    ws.onmessage({ data: packed(100) })
    ws.onmessage({ data: '{"pong":1,"device_ns":2}' })
    await settled()
    assert.equal(timers.length, 0)
    assert.equal(ws.texts.length, 1)
    assert.equal(of('timing').length, 0)
})

test('with timing the address asks for it and each scan is reported with its size as received', async (t) => {
    const { open, timers, of } = make()
    const ws = open({ timing: true })
    assert.equal(ws.url, 'wss://a/fusion/?format=packed&timing=true')
    const unknown = arrayBufferOf(packedHeader({ version: 9, ...stampOf(400) }))
    const messages = [packed(100), plain(200), packed(300).slice(0, -3), unknown]
    await warnings(t, async () => {
        messages.forEach((data, i) => {
            ws.onmessage({ data })
            ws.onmessage({ data: JSON.stringify({ timing: { ...stampOf((i + 1) * 100), received_ns: 1, written_ns: 2 } }) })
        })
        await settled()
    })
    timers[0]()
    const [{ scans }] = of('timing')
    assert.deepEqual(scans.map((s) => [s.nanosec, s.bytes, s.packed, s.arrivedMs, s.decodedMs, s.receivedNs, s.writtenNs]), [
        [1e8, messages[0].byteLength, true, 5, 5, 1, 2], [2e8, messages[1].byteLength, false, 5, 5, 1, 2], [3e8, messages[2].byteLength, true, 5, null, 1, 2],
        [4e8, unknown.byteLength, true, 5, null, 1, 2],
    ])
    assert.deepEqual(ws.texts.at(-1), { ping: 5 })
    assert.equal(of('state').at(-1).packed, true)
})

test('closing or opening again reports what is left and ends the timing of the connection before', () => {
    const { worker, open, timers, opened, of } = make()
    open({ timing: true }).onmessage({ data: plain(100) })
    assert.equal(of('timing').length, 0)
    worker({ type: 'close' })
    assert.deepEqual(of('timing').map((m) => m.scans.length), [1])
    open().onmessage({ data: plain(200) })
    timers[0]()
    timers[0]()
    worker({ type: 'close' })
    assert.equal(of('timing').length, 1)
    assert.deepEqual(opened.flatMap((ws) => ws.texts), [])
})
