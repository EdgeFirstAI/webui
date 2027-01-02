// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { DISCONTINUITY_MS } from './stamp.js'

const BEHIND_SCAN_MS = 100
const SCANS_LOST_MS = 1000
const ARRIVALS = 10
const MAX_RATE = 4
const CATCH_UP_S = 0.5

/**
 * Display time without a video: the newest stamps received, moved forward smoothly.
 * @returns {{at: function(number, {gridMs: (number|null), scanMs: (number|null)}): (number|null), reset: function(): void}}
 *   at(nowMs, newest) takes the page's clock and the stamps of the newest grid and scan, in ms, and gives the
 *   stamp to draw. It is never past the newest grid nor within 100 ms of the newest scan, never goes back except
 *   on a step of the stamps of more than DISCONTINUITY_MS, and follows a source that runs faster or slower than
 *   the page. A scan more than 1000 ms older than the grid is left out. null before a grid.
 */
export function createSceneClock() {
    let shownMs = null
    let lastNowMs = 0
    let arrivals = []

    function reset() {
        shownMs = null
        arrivals = []
    }

    function limitOf({ gridMs, scanMs }) {
        if (gridMs === null) return null
        if (scanMs === null || gridMs - scanMs > SCANS_LOST_MS) return gridMs
        return Math.min(gridMs, scanMs - BEHIND_SCAN_MS)
    }

    function pace() {
        const first = arrivals[0]
        const last = arrivals.at(-1)
        if (arrivals.length < 3) return { rate: 1, periodMs: 100 }
        const steps = arrivals.length - 1
        const rate = (last.limitMs - first.limitMs) / Math.max(1, last.nowMs - first.nowMs)
        return { rate: Math.min(MAX_RATE, Math.max(0, rate)), periodMs: (last.limitMs - first.limitMs) / steps }
    }

    function at(nowMs, newest) {
        const limitMs = limitOf(newest)
        if (limitMs === null) return shownMs
        const last = arrivals.at(-1)
        if (last && Math.abs(limitMs - last.limitMs) > DISCONTINUITY_MS) reset()
        if (!last || limitMs > last.limitMs || shownMs === null) {
            arrivals.push({ nowMs, limitMs })
            if (arrivals.length > ARRIVALS) arrivals.shift()
        }
        if (shownMs === null) {
            shownMs = limitMs
        } else {
            const { rate, periodMs } = pace()
            const dtMs = nowMs - lastNowMs
            const aimMs = limitMs + (nowMs - arrivals.at(-1).nowMs) * rate - periodMs
            const nextMs = shownMs + dtMs * rate
            const caughtMs = nextMs + (aimMs - nextMs) * Math.min(1, dtMs / 1000 / CATCH_UP_S)
            shownMs = Math.max(shownMs, Math.min(limitMs, caughtMs))
        }
        lastNowMs = nowMs
        return shownMs
    }

    return { at, reset }
}
