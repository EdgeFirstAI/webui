// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScanTiming, withTiming } from '../../src/js/scanTiming.js'

const OPEN = 1

function make() {
    const clock = { ms: 1000 }
    const timers = []
    const posted = []
    const ws = { readyState: OPEN, sent: [], send(text) { this.sent.push(JSON.parse(text)) } }
    const connection = { ws }
    const timing = createScanTiming({
        post: (message) => posted.push(message),
        connection: () => connection.ws,
        now: () => clock.ms,
        setTimer: (fn, ms) => timers.push({ fn, ms, on: true }),
        clearTimer: (id) => { timers[id - 1].on = false },
    })
    const text = (message) => timing.text(JSON.stringify(message))
    const written = (sec, nanosec = 0) => text({ timing: { sec, nanosec, received_ns: sec * 1e9 + 5, written_ns: sec * 1e9 + 9 } })
    return { clock, timers, posted, ws, connection, timing, text, written, turn: () => timers[0].fn() }
}

test('timing is asked for on an address with and without parameters', () => {
    assert.equal(withTiming('wss://a/fusion/?format=packed'), 'wss://a/fusion/?format=packed&timing=true')
    assert.equal(withTiming('wss://a/fusion/'), 'wss://a/fusion/?timing=true')
})

test('a scan is reported once with its times on the page and on the device', () => {
    const { clock, timers, posted, timing, written, turn } = make()
    assert.equal(timers[0].ms, 1000)
    const scan = timing.arrived({ sec: 7, nanosec: 3 }, 500, true)
    clock.ms = 1004
    timing.decoded(scan)
    written(7, 3)
    turn()
    turn()
    assert.deepEqual(posted, [{
        type: 'timing',
        scans: [{ sec: 7, nanosec: 3, bytes: 500, packed: true, arrivedMs: 1000, decodedMs: 1004, receivedNs: 7e9 + 5, writtenNs: 7e9 + 9 }],
        pongs: [],
    }])
})

test('the times of the device go to the scan with the same stamp', () => {
    const { posted, timing, written, turn } = make()
    for (const [sec, nanosec] of [[7, 1], [7, 2], [8, 1]]) timing.decoded(timing.arrived({ sec, nanosec }, 1))
    written(7, 2)
    written(8, 1)
    written(9, 1)
    written(7, 1)
    turn()
    assert.deepEqual(posted[0].scans.map((s) => s.receivedNs), [7e9 + 5, 7e9 + 5, 8e9 + 5])
})

test('a scan waits one report for the times of the device, and then goes without them', () => {
    const { posted, timing, turn } = make()
    timing.decoded(timing.arrived({ sec: 7, nanosec: 0 }, 1))
    turn()
    assert.equal(posted.length, 0)
    turn()
    assert.equal(posted[0].scans[0].receivedNs, null)
    assert.equal(posted[0].scans[0].writtenNs, null)
})

test('a scan is not reported while it is being decoded, and one that failed has no decoding time', () => {
    const { posted, timing, written, turn } = make()
    const scan = timing.arrived({ sec: 7, nanosec: 0 }, 1)
    written(7)
    turn()
    turn()
    assert.equal(posted.length, 0)
    timing.failed(scan)
    turn()
    assert.equal(posted[0].scans[0].decodedMs, null)
})

test('a scan that took long to decode still waits one report for the times of the device', () => {
    const { posted, timing, turn } = make()
    const scan = timing.arrived({ sec: 7, nanosec: 0 }, 1)
    turn()
    timing.decoded(scan)
    turn()
    assert.equal(posted.length, 0)
    turn()
    assert.equal(posted.length, 1)
})

test('of two scans with one stamp each gets the times that came after it', () => {
    const { posted, timing, text, turn } = make()
    for (const received of [1, 2]) {
        timing.decoded(timing.arrived({ sec: 7, nanosec: 0 }, received))
        text({ timing: { sec: 7, nanosec: 0, received_ns: received, written_ns: received } })
    }
    turn()
    assert.deepEqual(posted[0].scans.map((s) => s.receivedNs), [1, 2])
})

test('a ping goes out each second on an open connection and its answer is reported', () => {
    const { clock, posted, ws, connection, text, turn } = make()
    clock.ms = 2000.5
    turn()
    assert.deepEqual(ws.sent, [{ ping: 2000.5 }])
    clock.ms = 2004
    text({ pong: 2000.5, device_ns: 77 })
    turn()
    assert.deepEqual(posted, [{ type: 'timing', scans: [], pongs: [{ t0: 2000.5, t1: 2004, deviceNs: 77 }] }])
    ws.readyState = 0
    turn()
    assert.equal(posted.length, 1)
    connection.ws = null
    turn()
    assert.equal(ws.sent.length, 2)
})

test('text that is not understood is ignored', () => {
    const { posted, timing, text, turn } = make()
    for (const message of [null, 5, {}, { pong: 'a', device_ns: 1 }, { pong: 1 }, { timing: null }, { timing: { sec: 1 } }]) text(message)
    timing.text('not json')
    turn()
    assert.deepEqual(posted, [])
})

test('stopping reports what is left and ends the pings', () => {
    const { posted, timers, timing } = make()
    timing.decoded(timing.arrived({ sec: 7, nanosec: 0 }, 1))
    timing.arrived({ sec: 8, nanosec: 0 }, 1)
    timing.stop()
    assert.deepEqual(posted[0].scans.map((s) => s.sec), [7, 8])
    assert.equal(timers[0].on, false)
})
