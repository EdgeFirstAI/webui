// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { AGE_NEVER } from './navCodec.js'

export const REMEMBER_FULL_S = 10
/** A cell whose age in seconds is above this is remembered rather than seen now. */
export const REMEMBERED_AGE_S = 0.15
const REMEMBER_MAX_BLEND = 0.7
/** Lowest and highest cost of free floor that is remembered rather than seen now. */
export const REMEMBERED_COST = { min: 1, max: 98 }

/**
 * Classify an occupancy cost.
 * @param {number} cost -1 unknown, 0 free, 1..98 remembered free, 99 and above occupied
 * @returns {'unknown'|'free'|'remembered'|'occupied'}
 */
export function cellKind(cost) {
    if (cost < 0) return 'unknown'
    if (cost === 0) return 'free'
    if (cost <= REMEMBERED_COST.max) return 'remembered'
    return 'occupied'
}

/**
 * Whether a cell is remembered rather than seen now.
 * @param {number} cost The cell's occupancy cost.
 * @param {number} [ageS] Seconds since the cell was observed, when known.
 * @returns {boolean} True for a cost in REMEMBERED_COST or an age above REMEMBERED_AGE_S.
 */
export function isRemembered(cost, ageS) {
    return (cost >= REMEMBERED_COST.min && cost <= REMEMBERED_COST.max) || ageS > REMEMBERED_AGE_S
}

function usableAge(age, count) {
    return age instanceof Float32Array && age.length === count ? age : null
}

function mix(a, b, t) {
    return a + (b - a) * t
}

/**
 * Render a grid to RGBA pixels, row 0 first. Free floor that is remembered has the remembered colour at
 * REMEMBERED_COST.min, blended in a straight line to the unknown colour at REMEMBERED_COST.max; an occupied
 * cell is blended towards the unknown colour by its age.
 * @param {{data: ArrayLike<number>, width: number, height: number}} grid
 * @param {{free: number[], remembered: number[], occupied: number[], unknown: number[]}} palette Each colour
 *   is [r, g, b].
 * @param {Float32Array|null} [age] Seconds since each cell was observed; ignored unless one value per cell.
 * @returns {Uint8ClampedArray} width * height * 4 values
 */
export function gridToRgba({ data, width, height }, palette, age = null) {
    const count = width * height
    const ages = usableAge(age, count)
    const out = new Uint8ClampedArray(count * 4)
    for (let i = 0; i < count; i++) {
        const cost = data[i]
        const kind = cellKind(cost)
        let rgb
        if (kind === 'unknown') rgb = palette.unknown
        else if (kind === 'free') rgb = isRemembered(cost, ages?.[i]) ? palette.remembered : palette.free
        else if (kind === 'remembered') {
            const blend = (cost - REMEMBERED_COST.min) / (REMEMBERED_COST.max - REMEMBERED_COST.min)
            rgb = [0, 1, 2].map((c) => mix(palette.remembered[c], palette.unknown[c], blend))
        } else {
            rgb = palette.occupied
            if (ages && ages[i] > REMEMBERED_AGE_S) {
                const blend = Math.min(ages[i] / REMEMBER_FULL_S, 1) * REMEMBER_MAX_BLEND
                rgb = [0, 1, 2].map((c) => mix(rgb[c], palette.unknown[c], blend))
            }
        }
        const o = i * 4
        out[o] = rgb[0]
        out[o + 1] = rgb[1]
        out[o + 2] = rgb[2]
        out[o + 3] = 255
    }
    return out
}

/**
 * Fractions of cells currently seen, remembered from earlier (isRemembered), and never observed.
 * @param {{data: ArrayLike<number>, width: number, height: number}} grid
 * @param {Float32Array|null} age Seconds since each cell was observed, or AGE_NEVER; ignored unless one value per cell.
 * @returns {{seen: number, remembered: number, never: number}} fractions summing to 1
 */
export function gridShares({ data, width, height }, age) {
    const count = width * height
    const ages = usableAge(age, count)
    let seen = 0
    let remembered = 0
    let never = 0
    for (let i = 0; i < count; i++) {
        if (data[i] < 0 && (!ages || ages[i] === AGE_NEVER)) never++
        else if (isRemembered(data[i], ages?.[i])) remembered++
        else seen++
    }
    const n = count || 1
    return { seen: seen / n, remembered: remembered / n, never: never / n }
}
