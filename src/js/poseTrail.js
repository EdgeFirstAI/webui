// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { JUMP_M, isFixedFrame } from './poseTrack.js'

const SPACING_M = 0.06
const DROPPED_SHARE = 0.25

/**
 * Dots on the floor where the module has been.
 * @param {{capacity?: number}} [options] Dots kept; the oldest go first.
 * @returns {{update: function({frameId: (string|null), mapStampMs: (number|null),
 *   module: ({x: number, y: number}|null), floorZ: number}): void, clear: function(): void,
 *   positions: Float32Array, count: number, version: number, available: boolean}}
 *   update takes the frame drawn in, the stamp the map began at, the module's place and the floor's height in that
 *   frame, metres. Dots lie SPACING_M apart along the way. A change of frame or map stamp, or a move of more than
 *   JUMP_M, clears them; a null map stamp is no change. available is false, and there are no dots, while the frame
 *   is not fixed to the floor. positions holds x, y and z of the first `count` dots, and version changes whenever
 *   they do.
 */
export function createPoseTrail({ capacity = 4096 } = {}) {
    const positions = new Float32Array(capacity * 3)
    let count = 0
    let version = 0
    let frame = null
    let mapStamp = null
    let last = null
    let dot = null

    function clear() {
        if (count > 0) version++
        count = 0
        last = null
        dot = null
    }

    function add(x, y, z) {
        if (count === capacity) {
            const dropped = Math.ceil(capacity * DROPPED_SHARE)
            positions.copyWithin(0, dropped * 3)
            count -= dropped
        }
        positions.set([x, y, z], count * 3)
        dot = { x, y }
        count++
        version++
    }

    function update({ frameId, mapStampMs, module, floorZ }) {
        if (frameId !== frame) clear()
        frame = frameId
        if (mapStampMs !== null) {
            if (mapStamp !== null && mapStampMs !== mapStamp) clear()
            mapStamp = mapStampMs
        }
        if (!module || !isFixedFrame(frame)) return
        if (last && Math.hypot(module.x - last.x, module.y - last.y) > JUMP_M) clear()
        last = { x: module.x, y: module.y }
        if (!dot) add(module.x, module.y, floorZ)
        const from = dot
        const metres = Math.hypot(module.x - from.x, module.y - from.y)
        for (let m = SPACING_M; m <= metres + 1e-9; m += SPACING_M) {
            const share = m / metres
            add(from.x + (module.x - from.x) * share, from.y + (module.y - from.y) * share, floorZ)
        }
    }

    return {
        update,
        clear,
        positions,
        get count() {
            return count
        },
        get version() {
            return version
        },
        get available() {
            return isFixedFrame(frame)
        },
    }
}
