// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { encodePointCloud2 } from '../../src/js/navCodec.js'
import { decodePackedAsync, readPackedHeader } from '../../src/js/packedCloud.js'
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
        type: 'view', displayMs: MS + ms, frame: 'odom', scanFrame: 'lidar', floorZ: 0, mapStamp: null, poses: [{ stampMs: MS + ms, p: [0, 0, 0], q: [0, 0, 0, 1] }], ...extra,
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
        a.open({ url: 'wss://a/fusion/?compress=false' }).onmessage({ data: plain(100, points) })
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

test('of a field with several values a point the first is used', async () => {
    const { worker, open, view, of } = make()
    worker({ type: 'settings', radius: null, personClass: 0 })
    const fields = LAYOUTS.fusionReflect.slice(3).map(([name, datatype]) => ({ name, datatype, count: 2 }))
    const points = [255, 0, 255, 0].map((label, i) => ({ x: 2, y: i / 10, z: 1, vision_class: [label, 0], instance_id: [1, 5], track_id: [7, 9] }))
    open().onmessage({ data: packed(100, { points, fields }) })
    await settled()
    view(100)
    const [{ labels }] = of('scan')
    assert.deepEqual([...labels], [0, 1, 0, 1])
    assert.deepEqual(of('people')[0].people.map(({ id }) => id), [7])
})

test('a scan whose header is rejected is not said to have arrived', async (t) => {
    const { open, of } = make()
    const ws = open()
    await warnings(t, async () => {
        ws.onmessage({ data: arrayBufferOf(packedHeader({ version: 9, ...stampOf(100) })) })
        ws.onmessage({ data: packed(200).slice(0, -3) })
        await settled()
    })
    assert.deepEqual(of('arrived').map((s) => s.stampMs), [MS + 200])
    assert.deepEqual(ws.acks, [100, 200].map(stampOf))
})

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

const PACKED_URL = 'wss://a/fusion/?format=packed'
const PLAIN_URL = 'wss://a/fusion/?compress=false'
const urls = (opened) => opened.map((ws) => ws.url)

test('a server that answers with a plain scan is asked once for plain ones, which are shown and not confirmed', () => {
    const { opened, delays, open, view, of } = make()
    const first = open()
    first.onmessage({ data: plain(100) })
    assert.deepEqual(urls(opened), [PACKED_URL, PLAIN_URL])
    assert.equal(first.closed, 1)
    assert.equal(first.onmessage, null)
    assert.deepEqual(of('arrived'), [])
    opened[1].onopen()
    for (const ms of [200, 300]) {
        opened[1].onmessage({ data: plain(ms) })
        view(ms)
    }
    assert.deepEqual(of('scan').map((s) => s.stampMs), [MS + 200, MS + 300])
    assert.deepEqual(delays, [])
    assert.equal(opened.length, 2)
    assert.deepEqual(opened.flatMap((ws) => ws.texts), [])
    assert.deepEqual(of('state').map((s) => [s.connected, s.packed, s.topicHasReflect]), [
        [false, false, false], [true, false, false], [false, false, false], [true, false, false], [true, false, true],
    ])
})

test('packed scans are asked for again after a lost connection, with one more connection for each at most', () => {
    const { opened, delays, open, reconnect } = make()
    open()
    for (let turn = 1; turn <= 4; turn++) {
        opened.at(-1).onmessage({ data: plain(turn * 100) })
        assert.equal(opened.length, turn * 2)
        opened.at(-1).onopen()
        opened.at(-1).onmessage({ data: plain(turn * 100 + 10) })
        opened.at(-1).drop()
        assert.equal(opened.length, turn * 2)
        reconnect()
    }
    assert.deepEqual(urls(opened), [...Array(4).fill([PACKED_URL, PLAIN_URL]).flat(), PACKED_URL])
    assert.deepEqual(delays, [1000, 1000, 1000, 1000])
})

test('a server that packs after it was updated is asked for nothing else', async () => {
    const { opened, open, reconnect } = make()
    open().onmessage({ data: plain(100) })
    opened[1].onopen()
    opened[1].drop()
    const ws = reconnect()
    ws.onmessage({ data: packed(200) })
    await settled()
    assert.deepEqual(ws.acks, [stampOf(200)])
    assert.equal(opened.length, 3)
})

test('a plain scan after a packed one, or after a damaged one, keeps the connection', async (t) => {
    for (const data of [packed(100), packed(100).slice(0, -3)]) {
        const { opened, open, view, of } = make()
        const ws = open()
        await warnings(t, async () => {
            ws.onmessage({ data })
            ws.onmessage({ data: plain(200) })
            await settled()
        })
        view(200)
        assert.equal(of('scan').length, 1)
        assert.deepEqual(ws.acks, [stampOf(100)])
        assert.equal(opened.length, 1)
    }
})

test('text before the first scan does not decide the form', () => {
    const { opened, open } = make()
    const ws = open({ timing: true })
    ws.onmessage({ data: '{"pong":1,"device_ns":2}' })
    assert.equal(opened.length, 1)
    ws.onmessage({ data: plain(100) })
    assert.deepEqual(urls(opened), [`${PACKED_URL}&timing=true`, `${PLAIN_URL}&timing=true`])
})

test('a scan of a connection that is given up is not timed, and those of the next are', () => {
    const { opened, open, timers, of } = make()
    open({ timing: true }).onmessage({ data: plain(100) })
    opened[1].onopen()
    opened[1].onmessage({ data: plain(200) })
    timers[0]()
    timers[0]()
    assert.deepEqual(of('timing').flatMap((m) => m.scans.map((s) => [s.nanosec, s.packed])), [[2e8, false]])
    assert.deepEqual(opened[1].texts, [{ ping: 5 }, { ping: 5 }])
})

test('an address without packed scans is kept', () => {
    const { opened, open } = make()
    open({ url: PLAIN_URL }).onmessage({ data: plain(100) })
    assert.deepEqual(urls(opened), [PLAIN_URL])
})

for (const [what, Missing] of [
    ['no DecompressionStream', undefined],
    ['one that does not know the format', class { constructor() { throw new TypeError('format') } }],
]) {
    test(`a browser with ${what} asks for plain scans from the start and after a lost connection`, (t) => {
        const Original = globalThis.DecompressionStream
        t.after(() => { globalThis.DecompressionStream = Original })
        globalThis.DecompressionStream = Missing
        const { opened, open, view, of, reconnect } = make()
        const ws = open()
        ws.onmessage({ data: plain(100) })
        view(100)
        assert.equal(of('scan').length, 1)
        ws.drop()
        reconnect()
        assert.deepEqual(urls(opened), [PLAIN_URL, PLAIN_URL])
    })
}

test('the state says packed from the first packed scan of each connection', async () => {
    const { open, of, reconnect } = make()
    const ws = open()
    ws.onmessage({ data: packed(100) })
    await settled()
    ws.onmessage({ data: plain(200) })
    ws.drop()
    reconnect().onmessage({ data: packed(300) })
    await settled()
    assert.deepEqual(of('state').map((s) => [s.connected, s.packed, s.topicHasReflect]), [
        [false, false, false], [true, false, false], [true, true, false], [true, true, true], [false, true, true], [true, false, true], [true, true, true],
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
    assert.deepEqual(ws.acks, [100, 200, 300].map(stampOf))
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

const seesTrailing = await new Response(
    new Blob([deflateRawSync(Buffer.alloc(9)), Buffer.alloc(1)]).stream().pipeThrough(new DecompressionStream('deflate-raw')),
).arrayBuffer().then(() => false, () => true)

for (const [name, isShown, skip] of [
    ['fusion-lidar.deflated', true],
    ['truncated', false],
    ['too-long.deflated', false],
    ['short.deflated', false],
    ['trailing.deflated', false, seesTrailing ? false : 'this Node.js ignores bytes after a compressed stream'],
]) {
    test(`the file ${name} is ${isShown ? 'shown' : 'rejected, and the scan after it is shown'}`, { skip: skip ?? false }, async (t) => {
        const { open, of, view } = make()
        const ws = open()
        const buffer = load(`${name}.packed`)
        const { sec, nanosec } = readPackedHeader(buffer).stamp
        const atMs = sec * 1000 + nanosec / 1e6 - MS
        await warnings(t, async () => {
            ws.onmessage({ data: buffer })
            await settled()
        })
        assert.deepEqual(ws.acks, [{ sec, nanosec }])
        view(atMs)
        assert.equal(of('scan').length, isShown ? 1 : 0)
        ws.onmessage({ data: packed(atMs + 100) })
        await settled()
        view(atMs + 100)
        assert.equal(of('scan').at(-1).stampMs, MS + atMs + 100)
    })
}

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

test('a scan too short to say its form closes a connection for packed scans, which opens again', async (t) => {
    for (const before of [[], [packed(100)]]) {
        const { opened, open, view, of, reconnect } = make()
        const ws = open()
        for (const data of before) ws.onmessage({ data })
        await settled()
        const said = await warnings(t, () => ws.onmessage({ data: packed(200).slice(0, 3) }))
        t.mock.restoreAll()
        assert.equal(said.length, 1)
        assert.equal(ws.closed, 1)
        ws.onclose({})
        const next = reconnect()
        assert.equal(opened.length, 2)
        assert.equal(next.url, 'wss://a/fusion/?format=packed')
        next.onmessage({ data: packed(300) })
        await settled()
        view(300)
        assert.equal(of('scan').at(-1).stampMs, MS + 300)
    }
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
    open({ url: PLAIN_URL, timing: true }).onmessage({ data: plain(100) })
    assert.equal(of('timing').length, 0)
    worker({ type: 'close' })
    assert.deepEqual(of('timing').map((m) => m.scans.length), [1])
    open({ url: PLAIN_URL }).onmessage({ data: plain(200) })
    timers[0]()
    timers[0]()
    worker({ type: 'close' })
    assert.equal(of('timing').length, 1)
    assert.deepEqual(opened.flatMap((ws) => ws.texts), [])
})
