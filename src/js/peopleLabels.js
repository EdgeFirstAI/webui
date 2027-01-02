// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { NO_CLASS } from './navCodec.js'

// People in one LiDAR scan, from the class labels of its points. No DOM or three.js dependency.

/** Label of the class people have. */
export const PERSON_LABEL = 'person'
/** Radius of people without a usable setting, metres. */
export const DEFAULT_RADIUS_M = 0.5
/** How long after their last labels a person is remembered, ms. */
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

/** Fewest scans with labels, in the HOLD_MS up to the last of them, for which a person is kept without labels. */
const MIN_SCANS = 2
/** How many times the centre of a kept person is taken in one scan. */
const HELD_PASSES = 3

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

/** Which person each group is: the one with its track, else the nearest within the radius. A person is one group at most. */
function matchGroups(groups, known, radius) {
    const people = new Map()
    const free = new Set(known)
    const match = (group, person) => {
        if (people.has(group) || !free.delete(person)) return
        people.set(group, person)
    }
    const pairs = groups.flatMap((group) => known.map((person) => (
        { group, person, distance: Math.hypot(person.x - group.x, person.y - group.y) }
    )))
    const matchWhere = (test) => pairs.filter(test).forEach(({ group, person }) => match(group, person))
    pairs.sort((a, b) => a.distance - b.distance)
    matchWhere(({ group, person }) => group.track !== 0 && group.track === person.track)
    matchWhere(({ distance }) => distance <= radius)
    return people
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

/** Take the points of each group, and give the groups with their centres. */
function placeGroups(scan, groups, radius, claims) {
    const { ranges } = scan
    return groups.map(({ track, candidates }, k) => {
        const limit = quantile(candidates.map((i) => ranges[i]), NEAR_QUANTILE) + radius
        const core = candidates.filter((i) => ranges[i] < limit)
        const centre = middleOf(scan, core)
        for (const i of candidates) {
            const distance = claims.distanceTo(centre, i)
            if (distance <= radius) claims.take(i, distance, k)
        }
        if (core.length >= MIN_CORE) claims.fill(centre, core, k)
        return { track, ...centre }
    })
}

/** Gives negative numbers below the ids of the people known. */
function idsBelow(known) {
    let lowest = Math.min(0, ...known.map(({ id }) => id))
    return () => --lowest
}

/** The people the groups are. `labelledMs` are the stamps of the scans of the last HOLD_MS that labelled each one. */
function identify(placed, matches, known, { stampMs, newId }) {
    const taken = new Set(known.map(({ id }) => id))
    return placed.map((group) => {
        const { track, x, y } = group
        const before = matches.get(group)
        return {
            id: before?.id ?? (track === 0 || taken.has(track) ? newId() : track),
            track: track || (before?.track ?? 0),
            x,
            y,
            labelledMs: [...(before?.labelledMs ?? []).filter((ms) => stampMs - ms <= HOLD_MS), stampMs],
            lost: false,
        }
    })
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

/**
 * Keep the people without a group in the height band whose points are still there. Gives them at their new centres, the
 * others as `lost`. `outside` are the groups without points in the band.
 */
function keepMissed(scan, { outside, labelled, missed, radius }, claims) {
    const { count, classes } = scan
    const unclassed = []
    for (let i = 0; i < count; i++) {
        if (classes[i] === NO_CLASS && claims.inBand(i)) unclassed.push(i)
    }
    const near = ({ x, y }) => labelled.some((p) => Math.hypot(p.x - x, p.y - y) <= radius)
    const grouped = (person) => outside.some(({ track }) => track !== 0 && track === person.track)
    let kept = labelled.length
    return missed.map((person) => {
        if (person.lost || person.labelledMs.length < MIN_SCANS) return person
        const found = grouped(person) || near(person) ? null : followMissed(scan, person, unclassed, claims)
        if (!found || near(found.centre)) return { ...person, lost: true }
        claims.fill(found.centre, found.core, kept++)
        return { ...person, ...found.centre }
    })
}

/**
 * The people in a scan and the points that are theirs.
 *
 * The points labelled as people are taken by track, or by instance without one. Of each group, the points within the
 * radius of its centre stay, and points without a class join from the floor cells at and beside the middle of the
 * person. A group with the track of a person of the scans before, else the nearest within the radius of their centre, is
 * that person. A person without a group is kept for up to HOLD_MS after their last labels, when MIN_SCANS scans of the
 * HOLD_MS up to those had labels, while MIN_CORE points without a class remain around their centre and no labelled
 * person is within the radius of it.
 * @param {object} scan
 * @param {number} scan.stampMs Header stamp, ms.
 * @param {number} scan.count Points.
 * @param {Float32Array} scan.positions x, y and z of each point, metres, z up, in a frame fixed since `known`.
 * @param {Float32Array} scan.ranges Distance of each point from the sensor, metres.
 * @param {ArrayLike<number>} scan.classes `vision_class` of each point.
 * @param {ArrayLike<number>} scan.instances `instance_id` of each point.
 * @param {ArrayLike<number>} scan.tracks `track_id` of each point, 0 without a track.
 * @param {number|null} scan.personClass The `vision_class` of people, null when there is none.
 * @param {object} options
 * @param {number|null} options.radius Metres.
 * @param {number|null} options.floorZ Height of the floor in the frame of the positions, metres.
 * @param {object[]} [options.known] The `known` of the scan before.
 * @param {function(): number} [options.newId] Gives a negative number for a person who cannot have their track as id, a
 *   new one each time. By default one that nobody in `known` has.
 * @returns {{people: {id: number, x: number, y: number, indices: number[], held: boolean}[], known: object[]}} `people`
 *   have their centre on the floor, metres; their points, each belonging to one person at most; and whether they are
 *   kept without labels. id stays while the person is followed, also when their track changes: it is the track they were
 *   first seen with, or a negative number without one or when somebody followed has that id. `known` is for the next
 *   scan. Both are empty without a radius or a floor height.
 */
export function findPeople(scan, { radius, floorZ, known = [], newId = idsBelow(known) }) {
    if (radius === null || floorZ === null) return { people: [], known: [] }
    const { stampMs } = scan
    const claims = createClaims(scan, { radius, floorZ })
    const groups = labelledGroups(scan).map((group) => ({ ...group, candidates: group.indices.filter(claims.inBand) }))
    const outside = groups.filter(({ candidates }) => candidates.length === 0)
    const recent = known.filter(({ labelledMs }) => {
        const age = stampMs - labelledMs.at(-1)
        return age >= 0 && age <= HOLD_MS
    })
    const placed = placeGroups(scan, groups.filter(({ candidates }) => candidates.length > 0), radius, claims)
    const matches = matchGroups(placed, recent, radius)
    const labelled = identify(placed, matches, recent, { stampMs, newId })
    const matched = new Set(matches.values())
    const missed = keepMissed(scan, { outside, labelled, missed: recent.filter((p) => !matched.has(p)), radius }, claims)
    const held = missed.filter((person) => !person.lost && person.labelledMs.length >= MIN_SCANS)
    const taken = [...labelled, ...held].map(({ id, x, y }, k) => ({ id, x, y, indices: [], held: k >= labelled.length }))
    claims.owner.forEach((person, i) => {
        if (person >= 0) taken[person].indices.push(i)
    })
    return { people: taken.filter(({ indices }) => indices.length > 0), known: [...labelled, ...missed] }
}

/**
 * The people of a scan exactly as its points are labelled.
 * @param {object} scan As findPeople takes it.
 * @returns {object[]} As the `people` of findPeople, none of them held; x and y are the medians of the points, and id is
 *   new for each scan without a track.
 */
export function publishedPeople(scan) {
    return labelledGroups(scan).map(({ track, indices }, k) => ({ id: track || -1 - k, ...middleOf(scan, indices), indices, held: false }))
}
