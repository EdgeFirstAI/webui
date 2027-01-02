// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

const COLUMNS = 320
const ROWS = 64
const LOWEST_RAD = -0.9
const HIGHEST_RAD = 0.2
const RANGE_NOISE_M = 0.01
const BOX_MARGIN = 1.15
const FLOOR_REFLECT = 40
const PERSON_SHAPE = [
    { fromM: 0, toShare: 0.48, radiusShare: 0.6 },
    { fromM: 0.48, toShare: 0.84, radiusShare: 0.9 },
    { fromM: 0.87, toShare: 1, radiusShare: 0.38 },
]
const PERSON = 0

/** The upright cylinders a disc is made of: legs, body and head for a person, the disc itself for anything else. */
function cylindersOf(disc) {
    if (disc.classId !== PERSON) return [{ ...disc, lowM: 0, highM: disc.heightM }]
    return PERSON_SHAPE.map(({ fromM, toShare, radiusShare }) => ({
        x: disc.x, y: disc.y, radius: disc.radius * radiusShare, lowM: fromM * disc.heightM, highM: toShare * disc.heightM,
    }))
}

/** Metres along a ray to a cylinder's side or top, Infinity when it misses. The ray starts at the sensor. */
function hitCylinder({ x, y, radius, lowM, highM }, ray, heightM) {
    const along = x * ray.x + y * ray.y
    const level = ray.x * ray.x + ray.y * ray.y
    const root = along * along - level * (x * x + y * y - radius * radius)
    if (root < 0) return Infinity
    const near = (along - Math.sqrt(root)) / level
    const far = (along + Math.sqrt(root)) / level
    if (near <= 0) return Infinity
    const z = heightM + near * ray.z
    if (z >= lowM && z <= highM) return near
    const top = (highM - heightM) / ray.z
    return z > highM && top >= near && top <= far ? top : Infinity
}

/** Metres along a ray to an upright wall, Infinity when it misses. The ray starts at the sensor. */
function hitWall({ from, to, heightM: highM }, ray, heightM) {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const across = ray.x * dy - ray.y * dx
    if (across === 0) return Infinity
    const metres = (from.x * dy - from.y * dx) / across
    const share = (from.x * ray.y - from.y * ray.x) / across
    const z = heightM + metres * ray.z
    return metres > 0 && share >= 0 && share <= 1 && z >= 0 && z <= highM ? metres : Infinity
}

/** The directions inside a disc's box in the camera image, with the box's margin. */
function boxOf(disc, heightM) {
    const distance = Math.hypot(disc.x, disc.y)
    if (distance <= disc.radius) return null
    const low = Math.atan2(-heightM, distance - disc.radius)
    const high = Math.atan2(disc.heightM - heightM, distance)
    const middle = (low + high) / 2
    return {
        disc,
        distance,
        bearing: Math.atan2(disc.y, disc.x),
        half: Math.asin(disc.radius / distance) * BOX_MARGIN,
        middle,
        halfRise: ((high - low) / 2) * BOX_MARGIN,
    }
}

const inBox = (box, bearing, rise) => Math.abs(bearing - box.bearing) <= box.half && Math.abs(rise - box.middle) <= box.halfRise

/**
 * One scan of a level floor and the people, boxes and walls on it, cast ray by ray. A point is labelled by the nearest
 * object whose box in the camera image holds it, so labels reach the floor and the things behind.
 * @param {object} options Lengths in metres, angles in radians.
 * @param {{id: number, classId: number, x: number, y: number, radius: number, heightM: number, missed?: boolean}[]} options.discs
 *   One with classId noClass, or missed by the camera, gives points and no labels.
 * @param {{from: {x: number, y: number}, to: {x: number, y: number}, heightM: number}[]} [options.walls] Upright walls,
 *   without labels of their own.
 * @param {{x: number, y: number, yaw: number}} options.pose Place and heading of the sensor on the floor.
 * @param {number} options.heightM The sensor's height above the floor.
 * @param {{fovRad: number, rangeM: number}} options.sensor
 * @param {number} options.noClass vision_class of a point without a label.
 * @param {function(): number} options.random Numbers in [0, 1).
 * @returns {{x: number, y: number, z: number, vision_class: number, instance_id: number, track_id: number,
 *   reflect: number}[]} Points in the sensor's frame, x forward, y left and z up; a ray that hits nothing gives none.
 */
export function castScan({ discs, walls = [], pose, heightM, sensor, noClass, random }) {
    const cos = Math.cos(pose.yaw)
    const sin = Math.sin(pose.yaw)
    const toSensor = (p) => {
        const dx = p.x - pose.x
        const dy = p.y - pose.y
        return { ...p, x: cos * dx + sin * dy, y: cos * dy - sin * dx }
    }
    const seen = discs.map(toSensor)
    const upright = walls.map(({ from, to, heightM: highM }) => ({ from: toSensor(from), to: toSensor(to), heightM: highM }))
    const cylinders = seen.flatMap(cylindersOf)
    const boxes = seen.filter((d) => d.classId !== noClass && !d.missed).map((d) => boxOf(d, heightM)).filter(Boolean).sort((a, b) => a.distance - b.distance)
    const points = []
    for (let column = 0; column < COLUMNS; column++) {
        const bearing = sensor.fovRad * ((column + 0.5) / COLUMNS - 0.5)
        const near = cylinders.filter((c) => c.x * Math.cos(bearing) + c.y * Math.sin(bearing) > 0)
        for (let row = 0; row < ROWS; row++) {
            const rise = LOWEST_RAD + ((HIGHEST_RAD - LOWEST_RAD) * (row + 0.5)) / ROWS
            const ray = { x: Math.cos(rise) * Math.cos(bearing), y: Math.cos(rise) * Math.sin(bearing), z: Math.sin(rise) }
            const floorM = ray.z < 0 ? -heightM / ray.z : Infinity
            const discM = near.reduce((least, c) => Math.min(least, hitCylinder(c, ray, heightM)), Infinity)
            const objectM = upright.reduce((least, w) => Math.min(least, hitWall(w, ray, heightM)), discM)
            const hitM = Math.min(floorM, objectM)
            const noise = (random() - 0.5) * 2 * RANGE_NOISE_M
            if (hitM > sensor.rangeM) continue
            const label = boxes.find((box) => inBox(box, bearing, rise))?.disc
            const metres = hitM + noise
            points.push({
                x: ray.x * metres,
                y: ray.y * metres,
                z: ray.z * metres,
                vision_class: label?.classId ?? noClass,
                instance_id: label?.id ?? 0,
                track_id: label?.id ?? 0,
                reflect: objectM < floorM ? 90 + Math.floor(random() * 120) : FLOOR_REFLECT,
            })
        }
    }
    return points
}
