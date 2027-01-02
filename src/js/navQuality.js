// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Drawing levels of the 3D view, best first: the highest pixel density drawn, whether bright parts glow, and the
 * share of the room's points shown.
 */
export const QUALITY_LEVELS = Object.freeze([
    { density: 2, glow: true, roomShare: 1 },
    { density: 1.5, glow: true, roomShare: 1 },
    { density: 1, glow: true, roomShare: 1 },
    { density: 1, glow: false, roomShare: 1 },
    { density: 1, glow: false, roomShare: 0.5 },
].map(Object.freeze))

/** Average time between frames above which a level is too much for the machine, ms. */
export const SLOW_FRAME_MS = 33
const SLOW_FOR_MS = 2000
const PAUSE_MS = 1000
/** Time from the first frame, and from the first after a pause, that is not measured, ms. */
export const SETTLE_MS = 5000
const HALF_RATE_FRAME_MS = 1000 / 30
const HALF_RATE_SPREAD_MS = 1.5
const DISPLAY_MARGIN = 1.1
const LONGEST_TRIED_MS = 40
const UNDRAWN_FRAMES = 7
const UNDRAWN_LEFT_OUT = 2

const isHalfRate = (ms) => Math.abs(ms - HALF_RATE_FRAME_MS) <= HALF_RATE_SPREAD_MS

/**
 * A level given as a page parameter.
 * @param {string|null|undefined} raw The parameter's text.
 * @returns {number|null} An index into QUALITY_LEVELS; null for any other text.
 */
export function qualityParam(raw) {
    return /^\d$/.test(raw ?? '') && Number(raw) < QUALITY_LEVELS.length ? Number(raw) : null
}

/**
 * The drawing level, lowered while frames are slow.
 * @param {object} options
 * @param {function(): number} options.screenDensity The screen's pixel ratio.
 * @param {number|null} [options.pinned] A level to stay at.
 * @returns {{level: number, settings: {density: number, glow: boolean, roomShare: number},
 *   frame: function(number): boolean, pause: function(): void}}
 *   frame takes the time of each frame in ms and gives whether to draw it. When frames take over SLOW_FRAME_MS on
 *   average for two seconds the level goes to the next one that looks different on the screen; it never goes back.
 *   Before that, frames under LONGEST_TRIED_MS apart are tried without drawing for UNDRAWN_FRAMES of them. If they are
 *   1/30 s apart that is the display's own interval, and frames are slow above it by DISPLAY_MARGIN. At the last
 *   level every frame is drawn. A second or more without a frame starts the measurement again, and a call to pause also
 *   starts SETTLE_MS again. settings are those of the level, the density no higher than the screen's.
 */
export function createQuality({ screenDensity, pinned = null }) {
    let level = pinned ?? 0
    let times = []
    let undrawn = null
    let startedMs = null
    let displayMs = null

    function settingsOf(index) {
        const settings = QUALITY_LEVELS[index]
        return { ...settings, density: Math.min(settings.density, screenDensity() || 1) }
    }

    function lower() {
        const now = settingsOf(level)
        while (level < QUALITY_LEVELS.length - 1) {
            const next = settingsOf(++level)
            if (Object.keys(now).some((name) => next[name] !== now[name])) return
        }
    }

    function pause() {
        times = []
        undrawn = null
        startedMs = null
        displayMs = null
    }

    function judgeUndrawn(timeMs) {
        undrawn.push(timeMs)
        if (undrawn.length < UNDRAWN_FRAMES) return false
        const apart = undrawn.slice(1).map((t, i) => t - undrawn[i]).slice(UNDRAWN_LEFT_OUT).sort((a, b) => a - b)
        const median = apart[Math.floor(apart.length / 2)]
        undrawn = null
        if (isHalfRate(median)) displayMs = median
        else lower()
        return true
    }

    function frame(timeMs) {
        if (pinned !== null || level === QUALITY_LEVELS.length - 1) return true
        startedMs ??= timeMs
        if (timeMs - startedMs < SETTLE_MS) return true
        if (timeMs - (undrawn ?? times).at(-1) >= PAUSE_MS) {
            times = []
            undrawn = null
        }
        if (undrawn) return judgeUndrawn(timeMs)
        times.push(timeMs)
        while (times.length > 2 && timeMs - times[1] >= SLOW_FOR_MS) times.shift()
        const spanMs = timeMs - times[0]
        const averageMs = spanMs / (times.length - 1)
        const slowMs = displayMs === null ? SLOW_FRAME_MS : displayMs * DISPLAY_MARGIN
        if (spanMs < SLOW_FOR_MS || averageMs <= slowMs) return true
        times = []
        if (displayMs === null && averageMs < LONGEST_TRIED_MS) {
            undrawn = [timeMs]
            return false
        }
        lower()
        return true
    }

    return {
        get level() {
            return level
        },
        get settings() {
            return settingsOf(level)
        },
        frame,
        pause,
    }
}
