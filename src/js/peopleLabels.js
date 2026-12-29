// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { NO_CLASS } from './navCodec.js'

// People in one LiDAR scan, from the class labels of its points. No DOM or three.js dependency.

/** Label of the class people have. */
export const PERSON_LABEL = 'person'
/** Radius of people without a usable setting, metres. */
export const DEFAULT_RADIUS_M = 0.5
/** How long a person without labels is kept, ms. */
export const HOLD_MS = 1200

const SMALLEST_RADIUS_M = 0.1
const LARGEST_RADIUS_M = 3

const LOWEST_M = 0.1
const HIGHEST_M = 2.2
const NEAR_QUANTILE = 0.15
const FILL_START_M = 0.3
const CELL_M = 0.1
const FILL_REACH = 1
const MIN_CORE = 10

/** Fewest scans with labels after which a person is kept without them. */
const MIN_SCANS = 2
/** How many times the centre of a kept person is taken in one scan. */
const HELD_PASSES = 3
/** Farthest a person without a track moves between two scans, metres. */
const MATCH_M = 0.8

const trim = (text) => text.replace(/^[ \t]+|[ \t]+$/g, '')

/** The radii of a non-empty text by lower-case label, null when an entry is malformed. */
function readRadii(text) {
    const radii = new Map()
    for (const entry of text.split(',')) {
        const at = entry.indexOf('=')
        if (at < 0) return null
        const label = trim(entry.slice(0, at)).toLowerCase()
        const digits = trim(entry.slice(at + 1))
        const metres = Number(digits)
        const valid = /^\d+(\.\d+)?$/.test(digits) && metres >= SMALLEST_RADIUS_M && metres <= LARGEST_RADIUS_M
        if (label === '' || !valid || radii.has(label)) return null
        radii.set(label, metres)
    }
    return radii
}

/**
 * The radius a `CLASS_RADIUS` setting gives a class.
 * @param {string|null|undefined} text `label=metres` entries separated by commas, or `none`. Letter case, and spaces
 *   and tabs around a part, are ignored. Metres is a plain decimal number from 0.1 to 3.
 * @param {string} label The class.
 * @returns {number|null} Metres, null for no radius. A text that is missing, empty or malformed anywhere gives
 *   DEFAULT_RADIUS_M for PERSON_LABEL and null for any other label.
 */
export function parseClassRadius(text, label) {
    const wanted = label.toLowerCase()
    const value = typeof text === 'string' ? trim(text) : ''
    if (value.toLowerCase() === 'none') return null
    const radii = value === '' ? null : readRadii(value)
    if (radii === null) return wanted === PERSON_LABEL ? DEFAULT_RADIUS_M : null
    return radii.get(wanted) ?? null
}

/** Value at a quantile of a non-empty list, interpolated between the two nearest ranks. */
function quantile(values, q) {
    const sorted = Float64Array.from(values).sort()
    const rank = q * (sorted.length - 1)
    const low = Math.floor(rank)
    const high = Math.min(low + 1, sorted.length - 1)
    return sorted[low] + (sorted[high] - sorted[low]) * (rank - low)
}

function middleOf({ positions }, indices) {
    return {
        x: quantile(indices.map((i) => positions[i * 3]), 0.5),
        y: quantile(indices.map((i) => positions[i * 3 + 1]), 0.5),
    }
}

/** The points labelled as people, by track, or by instance without one. */
function labelledGroups({ count, classes, instances, tracks, personClass }) {
    const groups = new Map()
    if (personClass === null) return []
    for (let i = 0; i < count; i++) {
        if (classes[i] !== personClass) continue
        const key = tracks[i] === 0 ? `instance ${instances[i]}` : tracks[i]
        if (!groups.has(key)) groups.set(key, { track: tracks[i], indices: [] })
        groups.get(key).indices.push(i)
    }
    return [...groups.values()]
}

/**
 * Give each place an id: its track, without one the id of the nearest person before within MATCH_M, or a new
 * negative number.
 */
function identify(places, previous) {
    const used = new Set(places.map(({ track }) => track).filter((track) => track !== 0))
    let fresh = Math.min(0, ...previous.map(({ id }) => id))
    return places.map(({ track, ...place }) => {
        if (track !== 0) return { id: track, ...place }
        let id = null
        let nearest = MATCH_M
        for (const p of previous) {
            const distance = Math.hypot(p.x - place.x, p.y - place.y)
            if (distance > nearest || used.has(p.id)) continue
            nearest = distance
            id = p.id
        }
        id ??= --fresh
        used.add(id)
        return { id, ...place }
    })
}

/** The people of a scan being found: which points each one takes, the nearest centre first. */
function createClaims(scan, { radius, floorZ }) {
    const { count, positions, classes } = scan
    const owner = new Int32Array(count).fill(-1)
    const nearest = new Float64Array(count).fill(Infinity)

    const inBand = (i) => {
        const height = positions[i * 3 + 2] - floorZ
        return height >= LOWEST_M && height <= HIGHEST_M
    }
    const distanceTo = ({ x, y }, i) => Math.hypot(positions[i * 3] - x, positions[i * 3 + 1] - y)

    function take(i, distance, person) {
        if (distance >= nearest[i]) return
        nearest[i] = distance
        owner[i] = person
    }

    /** Take the points without a class in and beside the floor cells of the core. */
    function fill(centre, core, person) {
        const side = Math.ceil((2 * radius) / CELL_M) + 4
        const x0 = centre.x - radius - CELL_M
        const y0 = centre.y - radius - CELL_M
        const columnOf = (i) => Math.floor((positions[i * 3] - x0) / CELL_M)
        const rowOf = (i) => Math.floor((positions[i * 3 + 1] - y0) / CELL_M)
        const reached = new Uint8Array(side * side)
        for (const i of core) {
            if (distanceTo(centre, i) > Math.min(FILL_START_M, radius)) continue
            for (let row = rowOf(i) - FILL_REACH; row <= rowOf(i) + FILL_REACH; row++) {
                for (let column = columnOf(i) - FILL_REACH; column <= columnOf(i) + FILL_REACH; column++) {
                    reached[row * side + column] = 1
                }
            }
        }
        for (let i = 0; i < count; i++) {
            if (classes[i] !== NO_CLASS) continue
            const distance = distanceTo(centre, i)
            if (distance <= radius && inBand(i) && reached[rowOf(i) * side + columnOf(i)]) take(i, distance, person)
        }
    }

    return { owner, inBand, distanceTo, take, fill }
}

function findLabelled(scan, { radius, previous }, claims) {
    const { ranges } = scan
    const places = []
    for (const { track, indices } of labelledGroups(scan)) {
        const candidates = indices.filter(claims.inBand)
        if (candidates.length === 0) continue
        const limit = quantile(candidates.map((i) => ranges[i]), NEAR_QUANTILE) + radius
        const core = candidates.filter((i) => ranges[i] < limit)
        const centre = middleOf(scan, core)
        for (const i of candidates) {
            const distance = claims.distanceTo(centre, i)
            if (distance <= radius) claims.take(i, distance, places.length)
        }
        if (core.length >= MIN_CORE) claims.fill(centre, core, places.length)
        places.push({ track, ...centre })
    }
    const scansOf = new Map(previous.map(({ id, scans }) => [id, scans]))
    return identify(places, previous).map((person) => (
        { ...person, seenMs: scan.stampMs, scans: (scansOf.get(person.id) ?? 0) + 1 }
    ))
}

/** The points around a person without labels and their centre, null when too few are left. */
function followMissed(scan, last, unclassed, claims) {
    let centre = last
    let core = []
    for (let pass = 0; pass < HELD_PASSES; pass++) {
        core = unclassed.filter((i) => claims.distanceTo(centre, i) <= FILL_START_M)
        if (core.length < MIN_CORE) return null
        centre = middleOf(scan, core)
    }
    return { core, centre }
}

/** Add the people before who have no labels now and whose points are still there. */
function keepMissed(scan, { radius, previous }, people, claims) {
    const { stampMs, count, classes } = scan
    const labelled = [...people]
    const tracks = new Set(labelledGroups(scan).map(({ track }) => track))
    const unclassed = []
    for (let i = 0; i < count; i++) {
        if (classes[i] === NO_CLASS && claims.inBand(i)) unclassed.push(i)
    }
    for (const last of previous) {
        const age = stampMs - last.seenMs
        if (last.scans < MIN_SCANS || age < 0 || age > HOLD_MS) continue
        const near = ({ x, y }) => labelled.some((p) => Math.hypot(p.x - x, p.y - y) <= radius)
        if (tracks.has(last.id) || labelled.some(({ id }) => id === last.id) || near(last)) continue
        const kept = followMissed(scan, last, unclassed, claims)
        if (!kept || near(kept.centre)) continue
        claims.fill(kept.centre, kept.core, people.length)
        people.push({ id: last.id, ...kept.centre, seenMs: last.seenMs, scans: last.scans })
    }
}

/**
 * The people in a scan and the points that are theirs.
 *
 * The points labelled as people are taken by track, or by instance without one. Of each group, the points within the
 * radius of its centre stay, and points without a class join from the floor cells at and beside the middle of the
 * person. A person of `previous` who has had labels in MIN_SCANS scans is kept without them for up to HOLD_MS after the
 * last ones, while MIN_CORE points without a class remain around their centre and no labelled person is within the
 * radius of it.
 * @param {object} scan
 * @param {number} scan.stampMs Header stamp, ms.
 * @param {number} scan.count Points.
 * @param {Float32Array} scan.positions x, y and z of each point, metres, z up, in a frame fixed since `previous`.
 * @param {Float32Array} scan.ranges Distance of each point from the sensor, metres.
 * @param {ArrayLike<number>} scan.classes `vision_class` of each point.
 * @param {ArrayLike<number>} scan.instances `instance_id` of each point.
 * @param {ArrayLike<number>} scan.tracks `track_id` of each point, 0 without a track.
 * @param {number|null} scan.personClass The `vision_class` of people, null when there is none.
 * @param {object} options
 * @param {number|null} options.radius Metres.
 * @param {number|null} options.floorZ Height of the floor in the frame of the positions, metres.
 * @param {object[]} [options.previous] The result for the scan before.
 * @returns {{id: number, x: number, y: number, indices: number[], seenMs: number, scans: number}[]} The centre of each
 *   person on the floor, metres; their points, each belonging to one person at most; the stamp of the last scan that
 *   labelled them, ms; and the number of scans that have, since they were first in a result. id is the track, or a
 *   negative number that stays while the person is followed. Empty without a radius or a floor height.
 */
export function findPeople(scan, { radius, floorZ, previous = [] }) {
    if (radius === null || floorZ === null) return []
    const claims = createClaims(scan, { radius, floorZ })
    const people = findLabelled(scan, { radius, previous }, claims)
    keepMissed(scan, { radius, previous }, people, claims)
    const taken = people.map(() => [])
    claims.owner.forEach((person, i) => {
        if (person >= 0) taken[person].push(i)
    })
    return people.map((person, k) => ({ ...person, indices: taken[k] })).filter(({ indices }) => indices.length > 0)
}

/**
 * The people of a scan exactly as its points are labelled.
 * @param {object} scan As findPeople takes it.
 * @returns {object[]} As findPeople; x and y are the medians of the points, id is new for each scan without a track, and
 *   there is no count of scans.
 */
export function publishedPeople(scan) {
    const places = labelledGroups(scan).map(({ track, indices }) => ({ track, ...middleOf(scan, indices), indices }))
    return identify(places, []).map((person) => ({ ...person, seenMs: scan.stampMs }))
}
