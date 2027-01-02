// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Measures when each scan of a point cloud stream was received, written,
// decoded and drawn, for a page opened with ?timing=true. Page times are
// milliseconds since the Unix epoch. Nothing runs on import; only
// startStreamTiming() uses the browser window.

const REPORT_VERSION = 1
const OFFSET_SAMPLES = 60
const MAX_SCANS = 20000
const MAX_FRAME_INTERVALS = 200000
const MAX_LONG_TASKS = 20000
const MAX_MEMORY_SAMPLES = 20000
const PING_INTERVAL_MS = 1000
const MEMORY_INTERVAL_MS = 10000
const SOCKET_OPEN = 1
const STAMP_OFFSET = 4
const STAMP_END = 12

/** True when a page address query string asks for timing. */
export function timingRequested(search) {
    return new URLSearchParams(search).get('timing') === 'true'
}

/** A topic connection address with `timing=true` added. */
export function withTiming(url) {
    return `${url}${url.includes('?') ? '&' : '?'}timing=true`
}

/** The topic a `/api/rt/<topic>/` connection address names. */
export function topicOf(url) {
    return url.split('?')[0].replace(/^\/api\/rt\//, '').replace(/\/$/, '')
}

/** A list that holds the newest `capacity` items. */
export class BoundedList {
    constructor(capacity) {
        this.capacity = capacity
        this.clear()
    }

    get length() { return this.items.length }

    clear() {
        this.items = []
        this.oldest = 0
    }

    push(item) {
        if (this.items.length < this.capacity) {
            this.items.push(item)
            return
        }
        this.items[this.oldest] = item
        this.oldest = (this.oldest + 1) % this.capacity
    }

    /** The items, oldest first, in a new array. */
    toArray() {
        return [...this.items.slice(this.oldest), ...this.items.slice(0, this.oldest)]
    }

    /** The newest item that satisfies `test`, or undefined. */
    findNewest(test) {
        const n = this.items.length
        for (let i = n - 1; i >= 0; i--) {
            const item = this.items[(this.oldest + i) % n]
            if (test(item)) return item
        }
        return undefined
    }
}

/** Estimates device time minus page time from the last 60 ping round trips. */
export class ClockOffset {
    constructor() {
        this.samples = new BoundedList(OFFSET_SAMPLES)
    }

    /**
     * @param {number} sentMs page time the ping was sent
     * @param {number} deviceNs device time the ping was handled, nanoseconds
     * @param {number} receivedMs page time the answer arrived
     */
    add(sentMs, deviceNs, receivedMs) {
        this.samples.push({
            roundTripMs: receivedMs - sentMs,
            offsetMs: deviceNs / 1e6 - (sentMs + receivedMs) / 2,
        })
    }

    /**
     * The estimate from the shortest round trip, uncertain by half of it.
     * @returns {{deviceMinusPageMs: number|null, uncertaintyMs: number|null, samples: number}}
     */
    estimate() {
        const samples = this.samples.toArray()
        if (samples.length === 0) return { deviceMinusPageMs: null, uncertaintyMs: null, samples: 0 }
        const best = samples.reduce((a, b) => (b.roundTripMs < a.roundTripMs ? b : a))
        return {
            deviceMinusPageMs: best.offsetMs,
            uncertaintyMs: best.roundTripMs / 2,
            samples: samples.length,
        }
    }
}

function readStamp(arrayBuffer) {
    if (arrayBuffer.byteLength < STAMP_END) return null
    const view = new DataView(arrayBuffer)
    const littleEndian = (view.getUint8(1) & 1) === 1
    return {
        sec: view.getInt32(STAMP_OFFSET, littleEndian),
        nanosec: view.getUint32(STAMP_OFFSET + 4, littleEndian),
    }
}

function parseMessage(text) {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}

/** The measurements of one page and its point cloud topic. */
export class StreamRecord {
    /**
     * @param {object} options
     * @param {string} options.page
     * @param {() => number} options.now page clock, milliseconds
     */
    constructor({ page, now }) {
        this.page = page
        this.now = now
        this.topic = null
        this.offset = new ClockOffset()
        this.scans = new BoundedList(MAX_SCANS)
        this.intervals = new BoundedList(MAX_FRAME_INTERVALS)
        this.longTasks = new BoundedList(MAX_LONG_TASKS)
        this.memorySamples = new BoundedList(MAX_MEMORY_SAMPLES)
        this.reset()
    }

    /** Empty the lists and start again from now. The clock offset is kept. */
    reset() {
        this.startedMs = this.now()
        this.scans.clear()
        this.intervals.clear()
        this.longTasks.clear()
        this.memorySamples.clear()
        this.frameCount = 0
        this.lastFrameMs = null
        this.undrawn = null
    }

    /** Name the topic being measured. A different topic resets the record. */
    setTopic(topic) {
        if (topic === this.topic) return
        this.topic = topic
        this.reset()
    }

    /**
     * Record the arrival of a scan's binary message.
     * @param {ArrayBuffer} arrayBuffer
     * @returns {object|null} the scan to pass to scanDecoded(); null when the message holds no stamp
     */
    scanArrived(arrayBuffer) {
        const arrivedMs = this.now()
        const stamp = readStamp(arrayBuffer)
        if (!stamp) return null
        const scan = {
            sec: stamp.sec,
            nanosec: stamp.nanosec,
            bytes: arrayBuffer.byteLength,
            receivedNs: null,
            writtenNs: null,
            arrivedMs,
            decodedMs: null,
            drawnMs: null,
        }
        this.scans.push(scan)
        return scan
    }

    /** Record that a scan is decoded and is the one the next frame draws. */
    scanDecoded(scan) {
        if (!scan) return
        scan.decodedMs = this.now()
        this.undrawn = scan
    }

    /**
     * Record the start of an animation frame, before it draws.
     * @param {number} frameMs the frame's requestAnimationFrame timestamp
     */
    frame(frameMs) {
        this.frameCount++
        if (this.lastFrameMs !== null) this.intervals.push(frameMs - this.lastFrameMs)
        this.lastFrameMs = frameMs
        if (this.undrawn) {
            this.undrawn.drawnMs = this.now()
            this.undrawn = null
        }
    }

    /** Take a text message from the connection. One that is not understood is ignored. */
    text(text) {
        const receivedMs = this.now()
        const message = parseMessage(text)
        const timing = message?.timing
        if (Number.isFinite(timing?.received_ns) && Number.isFinite(timing.written_ns)) {
            const scan = this.scans.findNewest((s) => s.sec === timing.sec && s.nanosec === timing.nanosec)
            if (scan) {
                scan.receivedNs = timing.received_ns
                scan.writtenNs = timing.written_ns
            }
        } else if (Number.isFinite(message?.pong) && Number.isFinite(message.device_ns)) {
            this.offset.add(message.pong, message.device_ns, receivedMs)
        }
    }

    /** Record a long task. One that started before the last reset is ignored. */
    longTask(startMs, durationMs) {
        if (startMs < this.startedMs) return
        this.longTasks.push({ startMs, durationMs })
    }

    memory(usedBytes) {
        this.memorySamples.push({ atMs: this.now(), usedBytes })
    }

    /** The measurements since the last reset, as a plain object. */
    report() {
        return {
            version: REPORT_VERSION,
            page: this.page,
            topic: this.topic,
            startedMs: this.startedMs,
            offset: this.offset.estimate(),
            scans: this.scans.toArray().map((scan) => ({ ...scan })),
            frames: { count: this.frameCount, intervalsMs: this.intervals.toArray() },
            longTasks: this.longTasks.toArray(),
            memory: this.memorySamples.toArray(),
        }
    }
}

/**
 * Start measuring when the page address asks for it, and set
 * `window.streamTiming` with `report()` and `reset()`.
 * @param {object} options
 * @param {string} options.page name of the page in the report
 * @param {Window} [options.win]
 * @returns {object|null} null when the page address does not ask for timing
 */
export function startStreamTiming({ page, win = globalThis.window }) {
    if (!timingRequested(win.location.search)) return null

    const { performance, PerformanceObserver } = win
    const record = new StreamRecord({ page, now: () => performance.timeOrigin + performance.now() })
    let socket = null

    win.setInterval(() => {
        if (socket?.readyState === SOCKET_OPEN) socket.send(JSON.stringify({ ping: record.now() }))
    }, PING_INTERVAL_MS)

    if (performance.memory) {
        win.setInterval(() => record.memory(performance.memory.usedJSHeapSize), MEMORY_INTERVAL_MS)
    }

    if (PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                record.longTask(performance.timeOrigin + entry.startTime, entry.duration)
            }
        }).observe({ type: 'longtask' })
    }

    win.streamTiming = {
        report: () => record.report(),
        reset: () => record.reset(),
    }

    return {
        /** The address to open for a topic, with timing asked for. */
        connectionUrl(url) {
            record.setTopic(topicOf(url))
            return withTiming(url)
        },
        /** Send pings on this connection from now on. */
        connected(ws) { socket = ws },
        text: (text) => record.text(text),
        scanArrived: (arrayBuffer) => record.scanArrived(arrayBuffer),
        scanDecoded: (scan) => record.scanDecoded(scan),
        frame: (frameMs) => record.frame(frameMs),
    }
}
