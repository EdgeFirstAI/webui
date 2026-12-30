// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Times of the scans of one connection, and of the pings that compare the clocks. No DOM dependency.

const REPORT_EVERY_MS = 1000
const SOCKET_OPEN = 1

/** A topic connection's address with timing asked for. */
export function withTiming(url) {
    return `${url}${url.includes('?') ? '&' : '?'}timing=true`
}

function parse(text) {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}

/**
 * Times the scans of a connection opened with withTiming, and sends a ping on it every second.
 * @param {object} options
 * @param {function(object): void} options.post Takes `timing` {scans, pongs}, about once a second when there are any.
 *   scans are `{sec, nanosec, bytes, packed, arrivedMs, decodedMs, receivedNs, writtenNs}`, each given once:
 *   decodedMs is null for a scan that failed, receivedNs and writtenNs when the device did not send them. pongs are
 *   `{t0, t1, deviceNs}`: when a ping was sent and answered, and the device's time between.
 * @param {function(): (WebSocket|null)} options.connection The connection, null while there is none.
 * @param {function(): number} [options.now] The page's clock, ms since the Unix epoch.
 * @param {function(function(): void, number): *} [options.setTimer] Calls a function again and again.
 * @param {function(*): void} [options.clearTimer]
 * @returns {{arrived: function({sec: number, nanosec: number}, number, boolean): object, decoded: function(object): void,
 *   failed: function(object): void, text: function(string): void, stop: function(): void}}
 *   arrived takes a scan's stamp, size in bytes and whether it was packed, and gives the scan for decoded or failed. text takes a
 *   text message of the connection; one that is not understood is ignored. stop reports what is left and ends the timing.
 */
export function createScanTiming({
    post,
    connection,
    now = () => performance.timeOrigin + performance.now(),
    setTimer = (fn, ms) => setInterval(fn, ms),
    clearTimer = (id) => clearInterval(id),
}) {
    let waiting = []
    let pongs = []

    function report(all) {
        const ready = waiting.filter(({ settled, times, late }) => all || (settled && (late || times.receivedNs !== null)))
        waiting = waiting.filter((scan) => !ready.includes(scan))
        for (const scan of waiting) if (scan.settled) scan.late = true
        if (ready.length > 0 || pongs.length > 0) post({ type: 'timing', scans: ready.map(({ times }) => times), pongs })
        pongs = []
    }

    const timer = setTimer(() => {
        report(false)
        const ws = connection()
        if (ws?.readyState === SOCKET_OPEN) ws.send(JSON.stringify({ ping: now() }))
    }, REPORT_EVERY_MS)

    return {
        arrived({ sec, nanosec }, bytes, packed) {
            const times = { sec, nanosec, bytes, packed, arrivedMs: now(), decodedMs: null, receivedNs: null, writtenNs: null }
            const scan = { times, settled: false, late: false }
            waiting.push(scan)
            return scan
        },
        decoded(scan) {
            scan.times.decodedMs = now()
            scan.settled = true
        },
        failed(scan) {
            scan.settled = true
        },
        text(text) {
            const t1 = now()
            const message = parse(text)
            const written = message?.timing
            if (Number.isFinite(written?.received_ns) && Number.isFinite(written.written_ns)) {
                const scan = waiting.findLast(({ times }) => times.sec === written.sec && times.nanosec === written.nanosec)
                if (scan) Object.assign(scan.times, { receivedNs: written.received_ns, writtenNs: written.written_ns })
            } else if (Number.isFinite(message?.pong) && Number.isFinite(message.device_ns)) {
                pongs.push({ t0: message.pong, t1, deviceNs: message.device_ns })
            }
        },
        stop() {
            clearTimer(timer)
            report(true)
        },
    }
}
