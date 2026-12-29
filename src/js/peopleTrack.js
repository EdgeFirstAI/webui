// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import StampBuffer from './StampBuffer.js'
import { createPoseTrack } from './poseTrack.js'

// The people of the scans received, and where they are between scans. No DOM or three.js dependency.

const SCANS_KEPT = 32
const CENTRES_KEPT = 16
const LEVEL = [0, 0, 0, 1]

/**
 * The people a scanWorker.js reports, by the stamp of their scan.
 * @returns {{push: function(object): void, of: function(number): object, movedBy: function(object[], number): object[],
 *   clear: function(): void}}
 *   push takes the worker's `people` message, in place of one with the same stamp.
 *   of(stampMs) is the message for a scan, `{people, surfaces}` without anyone when there is none.
 *   movedBy(people, displayMs) gives `{x, y}` for each person of a message, metres from their place there to their
 *   place at the display time, by the rules of createPoseTrack; 0 for a person without a radius.
 *   clear forgets everyone.
 */
export function createPeopleTrack() {
    const scans = new StampBuffer({ capacity: SCANS_KEPT })
    const centres = new Map()

    function of(stampMs) {
        const entry = scans.entries.findLast((e) => e.stampMs <= stampMs)
        return entry?.value ?? { people: [], surfaces: [] }
    }

    return {
        push({ stampMs, people, surfaces }) {
            scans.push(stampMs, { people, surfaces })
            for (const { id, x, y, radius } of people) {
                if (radius === null) continue
                if (!centres.has(id)) centres.set(id, createPoseTrack({ capacity: CENTRES_KEPT }))
                centres.get(id).push(stampMs, { p: [x, y, 0], q: LEVEL })
            }
            const oldestMs = scans.entries[0].stampMs
            for (const [id, track] of centres) {
                if (track.entries.at(-1).stampMs < oldestMs) centres.delete(id)
            }
        },
        of,
        movedBy(people, displayMs) {
            return people.map(({ id, x, y, radius }) => {
                const now = radius === null ? null : centres.get(id)?.at(displayMs)
                return now ? { x: now.p[0] - x, y: now.p[1] - y } : { x: 0, y: 0 }
            })
        },
        clear() {
            scans.clear()
            centres.clear()
        },
    }
}
