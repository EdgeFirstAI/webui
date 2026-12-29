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

const SLOW_FRAME_MS = 33
const SLOW_FOR_MS = 2000
const PAUSE_MS = 1000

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
 *   frame: function(number): void, pause: function(): void}}
 *   frame takes the time of each frame in ms. When frames take over 33 ms on average for two seconds the level
 *   goes to the next one that looks different on the screen; it never goes back. A second or more without a frame,
 *   and a call to pause, start the measurement again. settings are those of the level, the density no higher than
 *   the screen's.
 */
export function createQuality({ screenDensity, pinned = null }) {
    let level = pinned ?? 0
    let times = []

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
    }

    function frame(timeMs) {
        if (pinned !== null) return
        if (timeMs - times.at(-1) >= PAUSE_MS) pause()
        times.push(timeMs)
        while (times.length > 2 && timeMs - times[1] >= SLOW_FOR_MS) times.shift()
        const spanMs = timeMs - times[0]
        if (spanMs < SLOW_FOR_MS || spanMs / (times.length - 1) <= SLOW_FRAME_MS) return
        lower()
        pause()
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
