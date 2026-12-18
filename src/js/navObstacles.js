// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { readField } from './pointcloud2.js'
import { NO_CLASS } from './navCodec.js'

export { NO_CLASS }

/**
 * Positions and classes of every point of a parsed PointCloud2, fields looked up by name.
 * @param {object} parsed Result of parsePointCloud2.
 * @returns {Array<{x: number, y: number, z: number, classId: number|null}>} Metres in the cloud's frame;
 *   z is 0 without a `z` field; classId is null without a `vision_class` field or for NO_CLASS.
 *   Empty when the cloud has no `x` or `y` field.
 */
export function readPoints(parsed) {
    const { x, y, z, vision_class: visionClass } = parsed.fieldMap
    if (!x || !y) return []
    const points = new Array(parsed.totalPoints)
    for (let i = 0; i < parsed.totalPoints; i++) {
        const classId = visionClass ? readField(parsed, i, visionClass) : NO_CLASS
        points[i] = {
            x: readField(parsed, i, x),
            y: readField(parsed, i, y),
            z: z ? readField(parsed, i, z) : 0,
            classId: classId === NO_CLASS ? null : classId,
        }
    }
    return points
}

/** Label of the class whose obstacles have a fixed size. */
export const PERSON_LABEL = 'person'
/** Size of a person in metres. */
export const PERSON_SIZE_M = 0.5
/** Share of a group's points inside its size. */
export const OBSTACLE_SIZE_SHARE = 0.9

function median(values) {
    const sorted = Float64Array.from(values).sort()
    const mid = sorted.length >> 1
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function majorityClass(counts) {
    let best = null
    for (const [classId, count] of counts) {
        if (best === null || count > counts.get(best) || (count === counts.get(best) && classId < best)) best = classId
    }
    return best
}

/**
 * Dynamic obstacles from obstacle points grouped by `cluster_id`, or in a cloud without it by `vision_class`,
 * `instance_id` and `track_id` together; there, a point with no class belongs to no obstacle.
 * @param {object} parsed Result of parsePointCloud2.
 * @param {string[]} labels Class names indexed by `vision_class`.
 * @param {{x: number, y: number}|null} origin Point distances are measured from, metres in the cloud's frame.
 * @param {Array<{x: number, y: number, classId: number|null}>} [points] readPoints(parsed), when already read.
 * @returns {Array<{id: number, classId: number|null, label: string, position: {x: number, y: number},
 *   size: number, distance: (number|null), speed: null}>} One entry per group, nearest first; distance is null
 *   and the order is that of the groups' first points when origin is null. id is the `cluster_id`, or without
 *   that field the `track_id`, or the `instance_id` when the track is 0. position is the median x and the
 *   median y of the group's points, and size PERSON_SIZE_M for a PERSON_LABEL obstacle, otherwise twice the
 *   distance from position that holds OBSTACLE_SIZE_SHARE of the points, both in metres in the cloud's frame.
 *   classId is the
 *   most frequent class among the cluster's classified points (lowest on a tie), null when none is classified;
 *   label is its name, or 'unknown'. Empty when the cloud has no `x` or `y` field, or neither a `cluster_id`
 *   nor a `track_id` field.
 */
export function obstaclesFromPoints(parsed, labels, origin, points = null) {
    const { cluster_id: clusterField, track_id: trackField, instance_id: instanceField } = parsed.fieldMap
    if (!clusterField && !trackField) return []
    if (points === null) points = readPoints(parsed)
    const clusters = new Map()
    points.forEach((p, i) => {
        let key
        let id
        if (clusterField) {
            id = readField(parsed, i, clusterField)
            key = id
        } else {
            if (p.classId === null) return
            const track = readField(parsed, i, trackField)
            const instance = instanceField ? readField(parsed, i, instanceField) : 0
            id = track || instance
            key = `${p.classId}:${instance}:${track}`
        }
        let c = clusters.get(key)
        if (!c) {
            c = { id, xs: [], ys: [], classes: new Map() }
            clusters.set(key, c)
        }
        c.xs.push(p.x)
        c.ys.push(p.y)
        if (p.classId !== null) c.classes.set(p.classId, (c.classes.get(p.classId) ?? 0) + 1)
    })
    const obstacles = []
    for (const c of clusters.values()) {
        const position = { x: median(c.xs), y: median(c.ys) }
        const reach = Float64Array.from(c.xs, (x, i) => Math.hypot(x - position.x, c.ys[i] - position.y)).sort()
        const classId = majorityClass(c.classes)
        const label = (classId !== null && labels[classId]) || 'unknown'
        obstacles.push({
            id: c.id,
            classId,
            label,
            position,
            size: label === PERSON_LABEL ? PERSON_SIZE_M : 2 * reach[Math.ceil(OBSTACLE_SIZE_SHARE * reach.length) - 1],
            distance: origin ? Math.hypot(position.x - origin.x, position.y - origin.y) : null,
            speed: null,
        })
    }
    return origin ? obstacles.sort((a, b) => a.distance - b.distance) : obstacles
}
