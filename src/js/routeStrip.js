// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

const MERGE_EPS = 1e-6
const MAX_MITRE_FACTOR = 2

/**
 * A strip of floor along a path: a left and a right vertex for each point, joined by mitred corners.
 * @param {{x: number, y: number, z?: number}[]} points Metres; z is 0 when absent. A point within 1e-6 m of the
 *   one kept before it is left out.
 * @param {number} widthM Width of the strip in metres.
 * @param {{x: number, y: number}[]} [measured] The path `along` is measured on, one point for each of `points`;
 *   `points` itself by default.
 * @returns {{positions: Float32Array, side: Float32Array, along: Float32Array}} For each vertex: x, y and z in
 *   metres; 1 on the left edge and -1 on the right; metres from the start. All empty when fewer than two distinct
 *   points remain.
 */
export function buildStrip(points, widthM, measured = points) {
    const kept = []
    points.forEach((p, i) => {
        const last = points[kept.at(-1)]
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= MERGE_EPS) kept.push(i)
    })
    const n = kept.length < 2 ? 0 : kept.length
    const positions = new Float32Array(n * 6)
    const side = new Float32Array(n * 2)
    const along = new Float32Array(n * 2)
    let metres = 0
    let before = null
    for (let i = 0; i < n; i++) {
        const p = points[kept[i]]
        const next = points[kept[i + 1]]
        let after = null
        if (next) {
            const length = Math.hypot(next.x - p.x, next.y - p.y)
            after = { x: -(next.y - p.y) / length, y: (next.x - p.x) / length }
        }
        const offset = cornerOffset(before ?? after, after ?? before, widthM / 2)
        before = after
        if (i > 0) {
            const a = measured[kept[i - 1]]
            const b = measured[kept[i]]
            metres += Math.hypot(b.x - a.x, b.y - a.y)
        }
        positions.set([p.x + offset.x, p.y + offset.y, p.z ?? 0, p.x - offset.x, p.y - offset.y, p.z ?? 0], i * 6)
        side.set([1, -1], i * 2)
        along.fill(metres, i * 2, i * 2 + 2)
    }
    return { positions, side, along }
}

/** The left edge's offset from a corner between segments with the given left normals. */
function cornerOffset(before, after, half) {
    const x = before.x + after.x
    const y = before.y + after.y
    const length = Math.hypot(x, y)
    if (length < MERGE_EPS) return { x: before.x * half, y: before.y * half }
    const cosHalf = length / 2
    const mitre = half * Math.min(1 / cosHalf, MAX_MITRE_FACTOR)
    return { x: (x / length) * mitre, y: (y / length) * mitre }
}

/** The distance of a point from a path, and the metres along the path of the place nearest to it. */
function nearestOn(path, p) {
    let distance = Infinity
    let along = 0
    let walked = 0
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]
        const dx = path[i].x - a.x
        const dy = path[i].y - a.y
        const length = Math.hypot(dx, dy)
        if (length === 0) continue
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (length * length)))
        const d = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
        if (d < distance) {
            distance = d
            along = walked + t * length
        }
        walked += length
    }
    return { distance, along }
}

/**
 * Whether a plan is a different route from the one before it.
 * @param {{x: number, y: number}[]|null} previous Metres; null or empty for none.
 * @param {{x: number, y: number}[]} next Metres.
 * @param {number} [thresholdM]
 * @returns {boolean} True when any point of `next` lies more than thresholdM from the line through `previous`, or
 *   `next` has points and `previous` has no length.
 */
export function isNewRoute(previous, next, thresholdM = 0.28) {
    return next.some((p) => nearestOn(previous ?? [], p).distance > thresholdM)
}

/**
 * How far along the plan before it a plan starts.
 * @param {{x: number, y: number}[]} previous Metres.
 * @param {{x: number, y: number}[]} next Metres.
 * @returns {number} Metres; negative when `next` starts before `previous`, 0 when either is empty.
 */
export function advanceAlong(previous, next) {
    if (previous.length === 0 || next.length === 0) return 0
    return nearestOn(previous, next[0]).along || -nearestOn(next, previous[0]).along || 0
}

/**
 * How much of a plan is drawn solid; the rest is drawn faded.
 * @param {{plannerState: string, planIncomplete: (boolean|undefined), clearLength: number}} state clearLength is
 *   the length of the plan known to be clear, metres.
 * @returns {number|null} Metres from the start, Infinity for all of it; null when the plan is not drawn.
 */
export function solidLength({ plannerState, planIncomplete, clearLength }) {
    if (plannerState === 'following' || plannerState === 'no_goal' || planIncomplete) return Infinity
    return plannerState === 'replanning' ? clearLength : null
}
