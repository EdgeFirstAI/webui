// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    BoundedList, ClockOffset, StreamRecord, startStreamTiming, timingRequested, topicOf, withTiming,
} from '../../src/js/streamTiming.js'

const LIDAR_URL = '/api/rt/fusion/lidar/?compress=false'
const EPSILON_MS = 0.001
const START_MS = 1798578000000

/** A deterministic pseudo-random generator in [0, 1). */
function random(seed) {
    let s = seed
    return () => {
        s = (s * 1664525 + 1013904223) % 4294967296
        return s / 4294967296
    }
}

/** A CDR message that starts with a header stamp, `bytes` long. */
function scanMessage(sec, nanosec, bytes = 64) {
    const buffer = new ArrayBuffer(bytes)
    const view = new DataView(buffer)
    view.setUint8(1, 1)
    view.setInt32(4, sec, true)
    view.setUint32(8, nanosec, true)
    return buffer
}

function timingText(sec, nanosec, received, written) {
    return `{"timing":{"sec":${sec},"nanosec":${nanosec},"received_ns":${received},"written_ns":${written}}}`
}

/** A record with a clock the test sets. */
function record(options = {}) {
    const clock = { ms: START_MS }
    const rec = new StreamRecord({ page: 'lidar', now: () => clock.ms, ...options })
    rec.setTopic('fusion/lidar')
    return { rec, clock }
}

/** Exchange pings with a simulated device and return the estimate. */
function simulateOffset({ offsetMs, outMs, backMs, count = 60 }) {
    const offset = new ClockOffset()
    for (let i = 0; i < count; i++) {
        const t0 = START_MS + i * 1000
        const handled = t0 + outMs(i)
        offset.add(t0, (handled + offsetMs) * 1e6, handled + backMs(i))
    }
    return offset.estimate()
}

function assertWithinUncertainty(estimate, offsetMs) {
    const error = Math.abs(estimate.deviceMinusPageMs - offsetMs)
    assert.ok(error <= estimate.uncertaintyMs + EPSILON_MS, `error ${error} exceeds ${estimate.uncertaintyMs}`)
}

test('the offset is within its uncertainty when both directions take the same time', () => {
    for (const offsetMs of [0, 12.4, -3500, 86400000]) {
        const next = random(7)
        const delays = Array.from({ length: 60 }, () => 0.5 + next() * 20)
        const estimate = simulateOffset({ offsetMs, outMs: (i) => delays[i], backMs: (i) => delays[i] })
        assertWithinUncertainty(estimate, offsetMs)
        assert.ok(Math.abs(estimate.deviceMinusPageMs - offsetMs) < EPSILON_MS)
        assert.ok(Math.abs(estimate.uncertaintyMs - Math.min(...delays)) < EPSILON_MS)
        assert.equal(estimate.samples, 60)
    }
})

test('the offset is within its uncertainty when one direction is slower', () => {
    for (const [out, back] of [[1, 30], [30, 1], [0, 25], [25, 0]]) {
        const next = random(11)
        const estimate = simulateOffset({
            offsetMs: 12.4, outMs: () => out * (1 + next()), backMs: () => back * (1 + next()),
        })
        assertWithinUncertainty(estimate, 12.4)
    }
})

test('the offset comes from the shortest round trip of the last 60 samples', () => {
    const offset = new ClockOffset()
    offset.add(START_MS, (START_MS + 1 + 500) * 1e6, START_MS + 2)
    for (let i = 1; i <= 59; i++) {
        const t0 = START_MS + i * 1000
        offset.add(t0, (t0 + 10 + 40) * 1e6, t0 + 20)
    }
    assert.ok(Math.abs(offset.estimate().deviceMinusPageMs - 500) < EPSILON_MS)
    const t0 = START_MS + 60000
    offset.add(t0, (t0 + 10 + 40) * 1e6, t0 + 20)
    const estimate = offset.estimate()
    assert.ok(Math.abs(estimate.deviceMinusPageMs - 40) < EPSILON_MS)
    assert.ok(Math.abs(estimate.uncertaintyMs - 10) < EPSILON_MS)
    assert.equal(estimate.samples, 60)
})

test('without samples the offset is null', () => {
    assert.deepEqual(new ClockOffset().estimate(), { deviceMinusPageMs: null, uncertaintyMs: null, samples: 0 })
})

test('a bounded list keeps the newest items in order', () => {
    const list = new BoundedList(3)
    assert.deepEqual(list.toArray(), [])
    for (const n of [1, 2, 3, 4, 5]) list.push(n)
    assert.equal(list.length, 3)
    assert.deepEqual(list.toArray(), [3, 4, 5])
    assert.equal(list.findNewest((n) => n < 5), 4)
    assert.equal(list.findNewest((n) => n > 5), undefined)
    list.clear()
    assert.deepEqual(list.toArray(), [])
    list.push(6)
    assert.deepEqual(list.toArray(), [6])
})

test('timing messages are matched to scans by stamp', () => {
    const { rec } = record()
    rec.scanArrived(scanMessage(100, 1))
    rec.scanArrived(scanMessage(100, 2))
    rec.scanArrived(scanMessage(101, 1))
    rec.text(timingText(100, 2, 2000, 3000))
    rec.text(timingText(101, 1, 4000, 5000))
    rec.text(timingText(102, 1, 6000, 7000))
    const scans = rec.report().scans
    assert.deepEqual(scans.map((s) => [s.sec, s.nanosec, s.receivedNs, s.writtenNs]), [
        [100, 1, null, null],
        [100, 2, 2000, 3000],
        [101, 1, 4000, 5000],
    ])
})

test('a repeated stamp gives its timing to the newest scan', () => {
    const { rec } = record()
    rec.scanArrived(scanMessage(100, 1))
    rec.text(timingText(100, 1, 10, 20))
    rec.scanArrived(scanMessage(100, 1))
    rec.text(timingText(100, 1, 30, 40))
    assert.deepEqual(rec.report().scans.map((s) => s.receivedNs), [10, 30])
})

test('a scan is drawn by the first frame after it is decoded', () => {
    const { rec, clock } = record()
    clock.ms = START_MS + 5
    const scan = rec.scanArrived(scanMessage(100, 1, 80))
    clock.ms = START_MS + 9
    rec.scanDecoded(scan)
    clock.ms = START_MS + 16
    rec.frame(16)
    clock.ms = START_MS + 33
    rec.frame(33)
    const [s] = rec.report().scans
    assert.equal(s.bytes, 80)
    assert.deepEqual([s.arrivedMs, s.decodedMs, s.drawnMs], [START_MS + 5, START_MS + 9, START_MS + 16])
})

test('a scan replaced before a frame, or never decoded, is not drawn', () => {
    const { rec } = record()
    rec.scanDecoded(rec.scanArrived(scanMessage(100, 1)))
    rec.scanDecoded(rec.scanArrived(scanMessage(100, 2)))
    rec.scanArrived(scanMessage(100, 3))
    rec.frame(16)
    const scans = rec.report().scans
    assert.deepEqual(scans.map((s) => s.drawnMs), [null, START_MS, null])
    assert.equal(scans[2].decodedMs, null)
})

test('a message too short to hold a stamp is not recorded', () => {
    const { rec } = record()
    const scan = rec.scanArrived(new ArrayBuffer(6))
    rec.scanDecoded(scan)
    rec.frame(16)
    assert.deepEqual(rec.report().scans, [])
})

test('text that is not understood is ignored', () => {
    const { rec } = record()
    rec.scanArrived(scanMessage(100, 1))
    const before = rec.report()
    for (const text of ['', 'not json', '{"timing":', 'null', '3', '[]', '"timing"', '{}', '{"other":{"sec":100}}',
        '{"timing":null}', '{"timing":{"sec":100,"nanosec":1}}', '{"pong":null,"device_ns":1}', '{"pong":5}',
        '{"pong":"5","device_ns":5}']) {
        rec.text(text)
    }
    assert.deepEqual(rec.report(), before)
})

test('without timing messages and pongs the report holds nulls', () => {
    const { rec } = record()
    rec.scanDecoded(rec.scanArrived(scanMessage(100, 1)))
    rec.frame(16)
    const report = rec.report()
    assert.equal(report.offset.samples, 0)
    assert.equal(report.scans[0].receivedNs, null)
    assert.equal(report.scans[0].writtenNs, null)
    assert.equal(report.scans[0].drawnMs, START_MS)
})

test('a pong adds an offset sample at the time it arrives', () => {
    const { rec, clock } = record()
    clock.ms = START_MS + 4
    rec.text(`{"pong":${START_MS},"device_ns":${START_MS + 14}000000}`)
    const { offset } = rec.report()
    assert.ok(Math.abs(offset.deviceMinusPageMs - 12) < EPSILON_MS)
    assert.equal(offset.uncertaintyMs, 2)
    assert.equal(offset.samples, 1)
})

test('the lists keep their newest entries up to their limits', () => {
    const { rec } = record()
    for (let i = 0; i < 20010; i++) rec.scanArrived(scanMessage(i, 0, 16))
    for (let i = 0; i <= 200010; i++) rec.frame(i * 10)
    const report = rec.report()
    assert.equal(report.scans.length, 20000)
    assert.equal(report.scans[0].sec, 10)
    assert.equal(report.frames.intervalsMs.length, 200000)
    assert.equal(report.frames.count, 200011)
})

test('reset empties the lists, moves the start and keeps the clock offset', () => {
    const { rec, clock } = record()
    rec.text(`{"pong":${START_MS},"device_ns":${START_MS}000000}`)
    rec.scanDecoded(rec.scanArrived(scanMessage(100, 1)))
    rec.longTask(START_MS, 61)
    rec.memory(1000)
    rec.frame(0)
    rec.frame(16)
    clock.ms = START_MS + 60000
    rec.reset()
    const report = rec.report()
    assert.equal(report.startedMs, START_MS + 60000)
    assert.deepEqual([report.scans, report.longTasks, report.memory], [[], [], []])
    assert.deepEqual(report.frames, { count: 0, intervalsMs: [] })
    assert.equal(report.offset.samples, 1)
    rec.text(timingText(100, 1, 10, 20))
    rec.frame(60000)
    assert.deepEqual(rec.report().frames, { count: 1, intervalsMs: [] })
    assert.deepEqual(rec.report().scans, [])
})

test('changing the topic starts a new record and reconnecting to the same one does not', () => {
    const { rec, clock } = record()
    rec.scanArrived(scanMessage(100, 1))
    clock.ms = START_MS + 500
    rec.setTopic('fusion/lidar')
    assert.equal(rec.report().scans.length, 1)
    assert.equal(rec.report().startedMs, START_MS)
    rec.setTopic('lidar/points')
    const report = rec.report()
    assert.equal(report.topic, 'lidar/points')
    assert.equal(report.scans.length, 0)
    assert.equal(report.startedMs, START_MS + 500)
})

test('the report has the documented shape and survives JSON', () => {
    const example = {
        version: 1,
        page: 'lidar',
        topic: 'fusion/lidar',
        startedMs: 1798578000000,
        offset: { deviceMinusPageMs: 12, uncertaintyMs: 2, samples: 1 },
        scans: [{
            sec: 1798578000, nanosec: 250000000, bytes: 512,
            receivedNs: 1798578000331000000, writtenNs: 1798578000334500000,
            arrivedMs: 1798578000323, decodedMs: 1798578000329, drawnMs: 1798578000341,
        }],
        frames: { count: 2, intervalsMs: [16.5] },
        longTasks: [{ startMs: 1798578001000, durationMs: 61 }],
        memory: [{ atMs: 1798578000341, usedBytes: 81200000 }],
    }
    const { rec, clock } = record()
    clock.ms = START_MS + 4
    rec.text(`{"pong":${START_MS},"device_ns":${START_MS + 14}000000}`)
    clock.ms = 1798578000323
    const scan = rec.scanArrived(scanMessage(1798578000, 250000000, 512))
    clock.ms = 1798578000329
    rec.scanDecoded(scan)
    rec.text(timingText(1798578000, 250000000, '1798578000331000000', '1798578000334500000'))
    clock.ms = 1798578000341
    rec.frame(100)
    rec.frame(116.5)
    rec.longTask(1798578001000, 61)
    rec.memory(81200000)
    const report = rec.report()
    report.offset.deviceMinusPageMs = Math.round(report.offset.deviceMinusPageMs)
    assert.deepEqual(report, example)
    assert.deepEqual(Object.keys(report), Object.keys(example))
    assert.deepEqual(Object.keys(report.scans[0]), Object.keys(example.scans[0]))
    assert.deepEqual(JSON.parse(JSON.stringify(report)), example)
})

test('a report is not changed by later events', () => {
    const { rec } = record()
    rec.scanArrived(scanMessage(100, 1))
    const report = rec.report()
    rec.text(timingText(100, 1, 10, 20))
    assert.equal(report.scans[0].receivedNs, null)
})

test('timing is requested only by timing=true in the page address', () => {
    assert.equal(timingRequested('?timing=true'), true)
    assert.equal(timingRequested('?a=1&timing=true'), true)
    for (const search of ['', '?', '?timing', '?timing=', '?timing=false', '?timing=1', '?other=true']) {
        assert.equal(timingRequested(search), false, search)
    }
})

test('the timing parameter is added to an address with or without parameters', () => {
    assert.equal(withTiming(LIDAR_URL), '/api/rt/fusion/lidar/?compress=false&timing=true')
    assert.equal(withTiming('/api/rt/fusion/lidar/'), '/api/rt/fusion/lidar/?timing=true')
})

test('the topic is read from the connection address', () => {
    assert.equal(topicOf(LIDAR_URL), 'fusion/lidar')
    assert.equal(topicOf('/api/rt/lidar/points'), 'lidar/points')
})

/**
 * A stand-in for the browser window that records its timers. Each reading of
 * its clock is 0.5 ms after the last, which `elapsedMs` holds.
 */
function fakeWindow(search) {
    const intervals = []
    const win = {
        location: { search },
        performance: { timeOrigin: START_MS, now: () => (win.elapsedMs += 0.5) },
        setInterval: (fn, ms) => { intervals.push({ fn, ms }) },
        intervals,
        elapsedMs: 2500,
    }
    return win
}

function fakeSocket(readyState) {
    return { readyState, sent: [], send(text) { this.sent.push(text) } }
}

test('without the parameter nothing is started and the window is unchanged', () => {
    const win = fakeWindow('')
    const keys = Object.keys(win)
    assert.equal(startStreamTiming({ page: 'lidar', win }), null)
    assert.deepEqual(Object.keys(win), keys)
    assert.equal(win.intervals.length, 0)
})

test('with the parameter the window gains report and reset only', () => {
    const win = fakeWindow('?timing=true')
    const timing = startStreamTiming({ page: 'lidar', win })
    assert.deepEqual(Object.keys(win.streamTiming), ['report', 'reset'])
    assert.equal(timing.connectionUrl(LIDAR_URL), `${LIDAR_URL}&timing=true`)
    const report = win.streamTiming.report()
    assert.equal(report.topic, 'fusion/lidar')
    assert.deepEqual([report.longTasks, report.memory], [[], []])
})

test('one ping a second goes to the open connection', () => {
    const win = fakeWindow('?timing=true')
    const timing = startStreamTiming({ page: 'lidar', win })
    const [ping] = win.intervals.filter((t) => t.ms === 1000)
    ping.fn()
    const first = fakeSocket(0)
    timing.connected(first)
    ping.fn()
    assert.deepEqual(first.sent, [])
    first.readyState = 1
    ping.fn()
    const firstPingMs = START_MS + win.elapsedMs
    assert.deepEqual(first.sent, [`{"ping":${firstPingMs}}`])
    win.elapsedMs += 1000
    const second = fakeSocket(1)
    timing.connected(second)
    ping.fn()
    assert.equal(first.sent.length, 1)
    assert.deepEqual(second.sent, [`{"ping":${START_MS + win.elapsedMs}}`])
    assert.ok(JSON.parse(second.sent[0]).ping - firstPingMs >= 1000)
})

test('scan times are the time origin plus the time since it', () => {
    const win = fakeWindow('?timing=true')
    const timing = startStreamTiming({ page: 'lidar', win })
    timing.connectionUrl(LIDAR_URL)
    const expected = {}
    const scan = timing.scanArrived(scanMessage(100, 1))
    expected.arrivedMs = START_MS + win.elapsedMs
    win.elapsedMs += 6
    timing.scanDecoded(scan)
    expected.decodedMs = START_MS + win.elapsedMs
    win.elapsedMs += 11
    timing.frame(16)
    expected.drawnMs = START_MS + win.elapsedMs
    const [{ arrivedMs, decodedMs, drawnMs }] = win.streamTiming.report().scans
    assert.deepEqual({ arrivedMs, decodedMs, drawnMs }, expected)
    assert.ok(START_MS < arrivedMs && arrivedMs < decodedMs && decodedMs < drawnMs)
})

test('memory is sampled every ten seconds where the browser reports it', () => {
    const win = fakeWindow('?timing=true')
    win.performance.memory = { usedJSHeapSize: 81200000 }
    startStreamTiming({ page: 'lidar', win })
    const [sample] = win.intervals.filter((t) => t.ms === 10000)
    sample.fn()
    assert.deepEqual(win.streamTiming.report().memory, [{ atMs: START_MS + win.elapsedMs, usedBytes: 81200000 }])
})

/** Start timing in a window that reports long tasks, delivered by calling `deliver` with their entries. */
function startWithLongTasks() {
    const win = fakeWindow('?timing=true')
    let callback
    win.PerformanceObserver = class {
        static supportedEntryTypes = ['longtask']
        constructor(fn) { callback = fn }
        observe(options) { assert.equal(options.type, 'longtask') }
    }
    const timing = startStreamTiming({ page: 'lidar', win })
    return { win, timing, deliver: (...entries) => callback({ getEntries: () => entries }) }
}

test('long tasks are recorded where the browser reports them', () => {
    const { win, deliver } = startWithLongTasks()
    deliver({ startTime: 3000, duration: 61 })
    assert.deepEqual(win.streamTiming.report().longTasks, [{ startMs: START_MS + 3000, durationMs: 61 }])
})

test('a long task from before a reset or a topic change is left out when it is delivered late', () => {
    for (const restart of [
        ({ win }) => win.streamTiming.reset(),
        ({ timing }) => timing.connectionUrl('/api/rt/lidar/points/?compress=false'),
    ]) {
        const started = startWithLongTasks()
        const { win, timing, deliver } = started
        timing.connectionUrl(LIDAR_URL)
        win.elapsedMs = 9000
        restart(started)
        deliver({ startTime: 8000, duration: 61 }, { startTime: 8980, duration: 70 }, { startTime: 9100, duration: 55 })
        assert.deepEqual(win.streamTiming.report().longTasks, [{ startMs: START_MS + 9100, durationMs: 55 }])
    }
})
