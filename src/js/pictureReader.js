// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import StampBuffer from './StampBuffer.js'

// Reads the camera's picture back for the scans, at a reduced size. No DOM or three.js dependency.

/** Size a picture is read at, pixels. */
export const PICTURE_SIZE = Object.freeze({ width: 480, height: 270 })
/** Average time that reading may take for each scan, ms. */
export const READ_BUDGET_MS = 4
/** A picture is read for a scan at most this far from its stamp, ms. */
export const PICTURE_REACH_MS = 60
const READS_AVERAGED = 10
const SCANS_KEPT = 32
const LONGEST_PERIOD_MS = 200

/**
 * Chooses which of the pictures displayed are read, one for each scan at most, and reads them.
 * @param {object} options
 * @param {function(): (CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D)} options.createContext Makes the
 *   context of a PICTURE_SIZE canvas, at the first reading.
 * @param {function(): number} [options.now] Clock in ms.
 * @returns {{arrived: function(number): void, read: function(number, function(object, object): (object|null)):
 *   (object|null), clear: function(): void, readMs: (number|null), scansPerRead: number}}
 *   arrived takes the stamp of each scan received, ms. read(stampMs, draw) is called with the stamp of the picture on
 *   display, in every frame: when that is the picture nearest to a scan that has none, `draw(context, PICTURE_SIZE)`
 *   draws it, and the result is `{stampMs, width, height, pixels, calibration}` with its RGBA values and what draw
 *   returned; null otherwise, when draw returns null, and when the picture cannot be drawn or read. When reading takes longer than READ_BUDGET_MS, only every
 *   scansPerRead-th scan gets a picture, so that a scan costs no more than that on average. readMs is the average time
 *   of the last READS_AVERAGED readings, null before one. clear forgets the scans.
 */
export function createPictureReader({ createContext, now = () => performance.now() }) {
    const scans = new StampBuffer({ capacity: SCANS_KEPT })
    const reads = []
    let context = null
    let shownMs = null
    let periodMs = 0
    let scansSinceRead = Infinity
    let warned = false

    const averageMs = () => (reads.length === 0 ? null : reads.reduce((sum, ms) => sum + ms, 0) / reads.length)
    const scansPerRead = () => Math.max(1, Math.ceil((averageMs() ?? 0) / READ_BUDGET_MS))

    function follow(stampMs) {
        if (stampMs === shownMs) return
        const apart = shownMs === null ? 0 : stampMs - shownMs
        periodMs = apart > 0 && apart <= LONGEST_PERIOD_MS ? apart : 0
        shownMs = stampMs
    }

    /** How many scans have no nearer picture than the one on display. */
    function takeDue() {
        const untilMs = shownMs + Math.min(periodMs / 2, PICTURE_REACH_MS)
        const due = scans.entries.filter(({ stampMs }) => stampMs <= untilMs)
        scans.entries.splice(0, due.length)
        return due.filter(({ stampMs }) => shownMs - stampMs <= PICTURE_REACH_MS).length
    }

    /** The pixels and calibration of the picture on display, null when it has no place or cannot be read. */
    function readBack(draw) {
        try {
            context ??= createContext()
            const calibration = draw(context, PICTURE_SIZE)
            if (!calibration) return null
            const { data: pixels } = context.getImageData(0, 0, PICTURE_SIZE.width, PICTURE_SIZE.height)
            return { pixels, calibration }
        } catch (error) {
            if (!warned) console.warn('Navigation: the camera picture was not read:', error.message)
            warned = true
            return null
        }
    }

    return {
        arrived(stampMs) {
            scans.push(stampMs, true)
        },
        read(stampMs, draw) {
            follow(stampMs)
            const due = takeDue()
            if (due === 0) return null
            scansSinceRead += due
            if (scansSinceRead < scansPerRead()) return null
            const startMs = now()
            const taken = readBack(draw)
            if (!taken) return null
            reads.push(now() - startMs)
            if (reads.length > READS_AVERAGED) reads.shift()
            scansSinceRead = 0
            return { stampMs, ...PICTURE_SIZE, ...taken }
        },
        clear() {
            scans.clear()
            shownMs = null
            periodMs = 0
        },
        get readMs() {
            return averageMs()
        },
        get scansPerRead() {
            return scansPerRead()
        },
    }
}
