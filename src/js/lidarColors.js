// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Colour modes of the LiDAR points on the LiDAR and Camera pages: the colour
// of each point and whether it is drawn. No DOM or three.js dependency.

/** Distance that maps onto the end of the distance colour scale. */
export const DISTANCE_RANGE_M = 30

const NOISE_CLUSTER = 0
const GROUND_CLUSTER = 1

/** Colour modes that need a PointCloud2 field, with that field's name. */
export const ENRICHED_COLOR_MODES = [
    { value: 'cluster',      label: 'Cluster',      field: 'cluster_id' },
    { value: 'vision_class', label: 'Vision Class', field: 'vision_class' },
    { value: 'track_id',     label: 'Track ID',     field: 'track_id' },
    { value: 'instance_id',  label: 'Instance ID',  field: 'instance_id' },
]

/** The PointCloud2 field a colour mode reads, or null. */
export function fieldForMode(mode) {
    return ENRICHED_COLOR_MODES.find((m) => m.value === mode)?.field ?? null
}

/** Position on the distance colour scale, 0 at the sensor to 1 at 30 m and beyond. */
export function distanceFraction(x, y, z) {
    return Math.min(Math.sqrt(x * x + y * y + z * z) / DISTANCE_RANGE_M, 1)
}

/**
 * @typedef {{r:number, g:number, b:number}} Rgb
 * @typedef {object} Palette
 * @property {Rgb} fixed
 * @property {(t:number) => Rgb} distance colour at a position on the distance scale
 * @property {(id:number) => Rgb} id colour of a cluster, track or instance
 * @property {Rgb|null} unassigned colour of a point with no track or instance; null hides it
 * @property {(cls:number) => Rgb} visionClass
 * @property {(cls:number) => boolean} isBackground
 * @property {Rgb|null} background colour of a background point; null hides it
 */

/**
 * Fill `colors` and `visible` for the first `count` points.
 * @param {object} options
 * @param {string} options.mode `fixed`, `distance` or a value of ENRICHED_COLOR_MODES
 * @param {Float32Array} options.positions x, y, z of each point, metres
 * @param {Int32Array|Uint32Array|null} options.ids the mode's field; a missing value reads as 0
 * @param {number} options.count
 * @param {Palette} options.palette
 * @param {boolean} [options.showNoise] draw cluster 0 in cluster mode
 * @param {boolean} [options.showGround] draw cluster 1 in cluster mode
 * @param {Float32Array} options.colors r, g, b of each point
 * @param {Uint8Array} options.visible 1 for a point to draw, else 0
 */
export function colorPoints({
    mode, positions, ids, count, palette, showNoise = true, showGround = true, colors, visible,
}) {
    const idAt = (i) => (ids && i < ids.length ? ids[i] : 0)
    const assigned = (id) => (id === 0 ? palette.unassigned : palette.id(id))

    const colorOf = {
        fixed: () => palette.fixed,
        cluster: (i) => {
            const id = idAt(i)
            if (id === NOISE_CLUSTER && !showNoise) return null
            if (id === GROUND_CLUSTER && !showGround) return null
            return palette.id(id)
        },
        vision_class: (i) => {
            const cls = idAt(i)
            return palette.isBackground(cls) ? palette.background : palette.visionClass(cls)
        },
        track_id: (i) => assigned(idAt(i)),
        instance_id: (i) => assigned(idAt(i)),
    }[mode] ?? ((i) => palette.distance(
        distanceFraction(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]),
    ))

    for (let i = 0; i < count; i++) {
        const c = colorOf(i)
        visible[i] = c ? 1 : 0
        if (!c) continue
        colors[i * 3] = c.r
        colors[i * 3 + 1] = c.g
        colors[i * 3 + 2] = c.b
    }
}
