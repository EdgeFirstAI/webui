// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** Speed of the pulse outward from the sensor, metres per second. */
export const PULSE_SPEED_MPS = 7
/** Shortest time between two pulses, seconds. */
export const PULSE_EVERY_S = 2

const REACH_M = 18

/**
 * A pulse that leaves the sensor when a scan is shown.
 * @returns {{scanShown: function(number[], number): void,
 *   at: function(number): ({from: number[], reachedM: number}|null), reset: function(): void}}
 *   scanShown(from, seconds) says that a new scan is on screen, with the sensor's position; it launches a pulse
 *   when none has left for PULSE_EVERY_S. at(seconds) is where the last pulse left from and how far it has
 *   reached in metres, null before one and once it has gone past what it lights. reset forgets the last pulse.
 */
export function createScanPulse() {
    let from = null
    let leftS = -Infinity
    return {
        scanShown(position, seconds) {
            if (seconds - leftS < PULSE_EVERY_S) return
            from = [...position]
            leftS = seconds
        },
        at(seconds) {
            const reachedM = (seconds - leftS) * PULSE_SPEED_MPS
            return from && reachedM <= REACH_M ? { from, reachedM } : null
        },
        reset() {
            from = null
            leftS = -Infinity
        },
    }
}
