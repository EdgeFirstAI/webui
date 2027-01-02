// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_RADIUS_M, HOLD_MS, findPeople, parseClassRadius, publishedPeople } from '../../src/js/peopleLabels.js'

const PERSON = 0
const NONE = 255
const FLOOR_Z = -0.3
const SENSOR = [0, 0, FLOOR_Z + 1]

const range = (from, to, step) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step)

/** The half of an upright cylinder toward the sensor, a point each `step` metres in height. */
function body(x, y, { radius = 0.2, low = 0.15, high = 1.7, step = 0.05, ...labels } = {}) {
    const facing = Math.atan2(-y, -x)
    return range(low, high, step).flatMap((h) => range(-1.4, 1.4, 0.2).map((a) => ({
        x: x + radius * Math.cos(facing + a), y: y + radius * Math.sin(facing + a), z: FLOOR_Z + h, ...labels,
    })))
}

const sheet = (xs, ys, zs, labels = {}) => xs.flatMap((x) => ys.flatMap((y) => zs.map((h) => ({ x, y, z: FLOOR_Z + h, ...labels }))))

function scanOf(points, stampMs = 0) {
    const get = (name, other) => points.map((p) => p[name] ?? other)
    return {
        stampMs,
        count: points.length,
        positions: new Float32Array(points.flatMap((p) => [p.x, p.y, p.z])),
        ranges: new Float32Array(points.map((p) => Math.hypot(p.x - SENSOR[0], p.y - SENSOR[1], p.z - SENSOR[2]))),
        classes: get('label', NONE),
        instances: get('instance', 0),
        tracks: get('track', 0),
        personClass: PERSON,
    }
}

const knownWith = new WeakMap()

/** The people of points; `previous` is what this gave for the scan before. */
function find(points, { stampMs = 0, previous, ...options } = {}) {
    const { people, known } = findPeople(scanOf(points, stampMs), { radius: 0.5, floorZ: FLOOR_Z, known: knownWith.get(previous), ...options })
    knownWith.set(people, known)
    return people
}
const labelled = { label: PERSON, instance: 1, track: 7 }
/** The people of the second of two scans of the same points. */
const findTwice = (points, { stampMs = 0, ...options } = {}) => (
    find(points, { ...options, stampMs, previous: find(points, { ...options, stampMs: stampMs - 100 }) })
)
const ids = (people) => people.map((p) => p.id)

/** How many of a list of points, given as its place in the scan, a person has. */
const share = (person, from, count) => person.indices.filter((i) => i >= from && i < from + count).length

for (const [text, label, metres] of [
    ['person=0.5', 'person', 0.5],
    ['person=0.4', 'person', 0.4],
    ['Person = 0.4 , chair=0.6', 'person', 0.4],
    ['Person = 0.4 , chair=0.6', 'CHAIR', 0.6],
    ['\t person\t=\t1 ', 'person', 1],
    ['traffic light=1.0', 'Traffic Light', 1],
    ['person=0.1', 'person', 0.1],
    ['person=3.0', 'person', 3],
    ['none', 'person', null],
    [' NONE ', 'person', null],
    ['chair=0.6', 'person', null],
    ['person=0.6', 'chair', null],
    [undefined, 'person', 0.5],
    [null, 'person', 0.5],
    ['', 'person', 0.5],
    [' \t', 'person', 0.5],
    ['', 'chair', null],
]) {
    test(`${JSON.stringify(text)} gives ${label} ${metres}`, () => assert.equal(parseClassRadius(text, label), metres))
}

for (const text of [
    'person', 'person=', '=0.4', 'person=0.05', 'person=3.01', 'person=0.4,PERSON=0.3', 'person=0.4,', ',person=0.4', 'person=0.4,none',
    'person=.4', 'person=1.', 'person=+0.4', 'person=-0.4', 'person=4e-1', 'person=0.4m', 'person=0,4', 'person=0x1', 'person=0.4=0.4',
    'person=\u00a00.4', 'person=0.4\n', 'person=0.4;chair=1', 'person=0.4,chair', 'person=0.4,chair=9',
]) {
    test(`the malformed ${JSON.stringify(text)} gives the default`, () => {
        assert.equal(parseClassRadius(text, 'person'), DEFAULT_RADIUS_M)
        assert.equal(parseClassRadius(text, 'chair'), null)
    })
}

test('a person has their points and their centre', () => {
    const points = body(3, 1, labelled)
    const [person, ...others] = find(points, { stampMs: 40 })
    assert.equal(others.length, 0)
    assert.equal(person.id, 7)
    assert.equal(person.held, false)
    assert.equal(person.indices.length, points.length)
    assert.ok(Math.hypot(person.x - 3, person.y - 1) < 0.2)
})

const SENSOR_HEIGHT_M = SENSOR[2] - FLOOR_Z
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`)

/** Points at places `[x, y]`, at the height of the sensor. */
const level = (places, labels = {}) => places.map(([x, y]) => ({ x, y, z: FLOOR_Z + SENSOR_HEIGHT_M, ...labels }))

/** Whether each of the points after the first `count` belongs to a person. */
const takenAfter = (people, points, count) => points.slice(count).map((_, i) => people.some((p) => p.indices.includes(count + i)))

test('the centre is the median of the points less than the radius beyond the 15th percentile of the range', () => {
    const places = [[1, 0], [1.1, 0], [1.3, 0], [1.4, 0], [1.5, 0], [1.65, 0.002], [1.69, 0.02], [1.71, 0.3], [1.88, 0], [1.95, 0], [3, 0]]
    const [person] = find(level(places, labelled))
    near(person.x, 1.4)
    near(person.y, 0)
    assert.deepEqual(person.indices, [0, 1, 2, 3, 4, 5, 6, 7, 8])
    const [even] = find(level([[1, 0], [1.1, 0.1], [1.2, 0.3], [1.3, 0.9]], labelled), { radius: 1 })
    near(even.x, 1.15)
    near(even.y, 0.2)
})

test('the fill starts from points within 0.3 m of the centre and reaches the next 0.1 m cell, counted from the centre', () => {
    const offsets = [-0.05, 0.05, -0.05, 0.05, -0.05, 0.05]
    const core = level([...offsets.flatMap((x) => offsets.map((y) => [2 + x, y])), [2, 0.28], [2, -0.28], [2, 0.35], [2, -0.35]], labelled)
    const probes = [
        [1.81, 0.05, true], [1.79, 0.05, false], [2.19, 0.05, true], [2.21, 0.05, false],
        [2.05, 0.39, true], [2.05, 0.41, false], [2.05, -0.39, true], [2.05, -0.41, false], [2.15, 0.15, true], [2.15, 0.25, true], [2.25, 0.25, false],
    ]
    const points = [...core, ...level(probes)]
    const people = find(points)
    near(people[0].x, 2)
    near(people[0].y, 0)
    assert.deepEqual(takenAfter(people, points, core.length), probes.map(([, , taken]) => taken))
})

test('a point exactly at the radius belongs to the person, labelled or not', () => {
    const offsets = [-0.1875, 0.1875]
    const core = level(range(1, 6, 1).flatMap(() => offsets.map((y) => [2, y])), labelled)
    const points = [...core, ...level([[1.75, 0], [2.25, 0], [1.7499, 0], [2.2501, 0]], labelled), ...level([[2, 0.25], [2, 0.2501]])]
    const people = find(points, { radius: 0.25 })
    assert.deepEqual([people[0].x, people[0].y], [2, 0])
    assert.deepEqual(takenAfter(people, points, core.length), [true, true, false, false, true, false])
})

test('a point as far from two people belongs to the one whose points come first', () => {
    const at = (y, track) => level(range(1, 6, 1).flatMap(() => [[2, y - 0.125], [2, y + 0.125]]), { ...labelled, track })
    for (const [first, second] of [[at(0.25, 9), at(-0.25, 4)], [at(-0.25, 4), at(0.25, 9)]]) {
        const people = find([...first, ...second, ...level([[2, 0]])])
        assert.deepEqual(people.map(({ id, y }) => [id, Math.abs(y)]), [[first[0].track, 0.25], [second[0].track, 0.25]])
        assert.deepEqual(people.map(({ indices }) => indices.includes(first.length + second.length)), [true, false])
    }
})

test('a chair 0.3 m from a person stays unlabelled', () => {
    const person = body(3, 0, labelled)
    const chair = sheet(range(2.9, 3.3, 0.05), range(0.5, 0.9, 0.05), range(0.15, 0.9, 0.05))
    const [found] = find([...person, ...chair])
    assert.equal(found.indices.length, person.length)
    assert.equal(share(found, 0, person.length), person.length)
})

test('a chair whose points carry the label too loses those outside the radius', () => {
    const person = body(3, 0, labelled)
    const chair = sheet(range(3.7, 4, 0.05), range(0, 0.4, 0.05), range(0.15, 0.9, 0.05), labelled)
    const [found] = find([...person, ...chair])
    assert.equal(share(found, person.length, chair.length), 0)
})

test('a wall 0.3 m behind a person stays unlabelled, with the label on it or not', () => {
    const person = body(3, 0, labelled)
    for (const labels of [{}, labelled]) {
        const wall = sheet([3.55], range(-1.5, 1.5, 0.05), range(0.15, 2.4, 0.05), labels)
        const [found] = find([...person, ...wall])
        assert.equal(share(found, 0, person.length), person.length)
        assert.equal(share(found, person.length, wall.length), 0)
    }
})

test('points of a person that the camera left out are filled in', () => {
    const points = body(3, 0).map((p) => (p.z - FLOOR_Z > 0.6 ? { ...p, ...labelled } : p))
    assert.equal(find(points)[0].indices.length, points.length)
})

test('the fill goes one cell past the middle of the person', () => {
    const person = body(3, 0, labelled)
    const { x, y } = find(person)[0]
    const at = (dy) => ({ x, y: y + dy, z: FLOOR_Z + 1 })
    const row = range(-0.45, 0.45, 0.05).map(at)
    const taken = find([...person, ...row])[0].indices.filter((i) => i >= person.length).map((i) => Math.abs(row[i - person.length].y - y))
    assert.ok(Math.max(...taken) > 0.2 && Math.max(...taken) < 0.4)
})

test('the fill needs ten points to start from', () => {
    const column = (count) => range(0, count - 1, 1).map((i) => ({ x: 3, y: 0, z: FLOOR_Z + 0.5 + i * 0.05, ...labelled }))
    const missed = { x: 3.05, y: 0.02, z: FLOOR_Z + 1 }
    assert.equal(find([...column(9), missed])[0].indices.length, 9)
    assert.equal(find([...column(10), missed])[0].indices.length, 11)
})

test('points with another class are never filled in', () => {
    const person = body(3, 0, labelled)
    const other = body(3, 0, { radius: 0.21, label: 2 })
    assert.equal(find([...person, ...other])[0].indices.length, person.length)
})

test('only heights from 0.10 to 2.2 m above the floor are taken', () => {
    const heights = [0.05, 0.09, 0.101, 1, 2.199, 2.21, 2.5]
    const points = [...body(3, 0, labelled), ...heights.map((h) => ({ x: 2.8, y: 0, z: FLOOR_Z + h, ...labelled }))]
    const first = points.length - heights.length
    assert.deepEqual(find(points)[0].indices.filter((i) => i >= first).map((i) => heights[i - first]), [0.101, 1, 2.199])
})

test('two people 0.6 m apart stay two, each missed point going to the nearer one', () => {
    const left = body(3, 0.3, { ...labelled, track: 1 })
    const right = body(3, -0.3, { ...labelled, track: 2 })
    const between = range(-0.15, 0.15, 0.02).filter((y) => Math.abs(y) > 0.005).map((y) => ({ x: 2.9, y, z: FLOOR_Z + 1 }))
    const people = find([...left, ...right, ...between])
    assert.deepEqual(ids(people), [1, 2])
    assert.equal(share(people[0], 0, left.length), left.length)
    assert.equal(share(people[1], left.length, right.length), right.length)
    const first = left.length + right.length
    for (const [k, sign] of [[0, 1], [1, -1]]) {
        const filled = people[k].indices.filter((i) => i >= first)
        assert.ok(filled.length > 2)
        for (const i of filled) assert.equal(Math.sign(between[i - first].y), sign)
    }
})

test('people without a track are told apart by instance', () => {
    const people = find([...body(3, 1, { label: PERSON, instance: 1 }), ...body(3, -1, { label: PERSON, instance: 2 })])
    assert.equal(people.length, 2)
    assert.equal(new Set(ids(people)).size, 2)
    assert.ok(ids(people).every((id) => id < 0))
})

test('a person without a track keeps their id from scan to scan, whatever their instance', () => {
    const at = (y, instance) => body(3, y, { label: PERSON, instance })
    const first = find([...at(1, 1), ...at(-1, 2)])
    const second = find([...at(-0.9, 1), ...at(1.1, 2)], { stampMs: 100, previous: first })
    assert.deepEqual(ids(second), ids(first).reverse())
    const third = find([...at(-0.8, 1), ...at(1.2, 2), ...at(3, 3)], { stampMs: 200, previous: second })
    assert.deepEqual(ids(third).slice(0, 2), ids(second))
    assert.ok(!ids(second).includes(third[2].id))
})

test('labels that are already clean stay as they are', () => {
    const chair = sheet(range(3, 3.4, 0.05), range(0.35, 0.8, 0.05), range(0.15, 0.9, 0.05))
    const raw = [...body(3, 0).map((p) => (p.z - FLOOR_Z > 0.6 ? { ...p, ...labelled } : p)), ...chair]
    const once = find(raw)[0].indices
    const clean = raw.map((p, i) => ({ ...p, label: once.includes(i) ? PERSON : NONE, track: once.includes(i) ? 7 : 0 }))
    assert.deepEqual(find(clean)[0].indices, once)
})

test('a label seen in one scan is not kept, and one seen in two is', () => {
    const labels = body(3, 0, labelled)
    const once = find(labels)
    assert.equal(once.length, 1)
    const after = find(body(3, 0), { stampMs: 100, previous: once })
    assert.deepEqual(after, [])
    assert.deepEqual(find(body(3, 0), { stampMs: 200, previous: after }), [])
    const twice = find(labels, { stampMs: 100, previous: once })
    assert.deepEqual(ids(find(body(3, 0), { stampMs: 200, previous: twice })), [7])
})

test('a person without a track is kept after two scans too', () => {
    const labels = { label: PERSON, instance: 1 }
    const once = find(body(3, 0, labels))
    const twice = find(body(3, 0.1, { ...labels, instance: 2 }), { stampMs: 100, previous: once })
    assert.deepEqual(ids(find(body(3, 0.1), { stampMs: 200, previous: twice })), ids(once))
})

const untracked = (instance) => ({ label: PERSON, instance })

test('without tracks, a person labelled beyond the radius of a missed one is another person, not kept after one scan', () => {
    const previous = findTwice(body(3, 0, untracked(1)))
    const [first] = ids(previous)
    const both = find([...body(3, 0), ...body(3, 0.7, untracked(2))], { stampMs: 100, previous })
    assert.deepEqual(both.map(({ id, held }) => [id === first, held]), [[false, false], [true, true]])
    const later = find([...body(3, 0), ...body(3, 0.7)], { stampMs: 200, previous: both })
    assert.deepEqual(ids(later), [first])
})

test('without tracks, a person is followed as far as the radius', () => {
    for (const [radius, step, same] of [[0.5, 0.45, true], [0.5, 0.6, false], [0.8, 0.7, true], [0.3, 0.4, false]]) {
        const previous = find(body(3, 0, untracked(1)), { radius })
        const next = find(body(3, step, untracked(2)), { radius, stampMs: 100, previous })
        assert.equal(ids(next)[0] === ids(previous)[0], same, `${radius} ${step}`)
    }
})

test('a group is the nearest person, whatever the instances', () => {
    const at = (y, instance) => body(3, y, untracked(instance))
    const first = find([...at(1, 1), ...at(-1, 2)])
    const swapped = find([...at(1, 2), ...at(-1, 1)], { stampMs: 100, previous: first })
    assert.deepEqual(ids(swapped), ids(first))
})

test('a person beyond the radius with the instance of one who left is new, and not kept after one scan', () => {
    const previous = findTwice(body(3, 0, untracked(1)))
    const other = find(body(3, 3, untracked(1)), { stampMs: 100, previous })
    assert.equal(other.length, 1)
    assert.notEqual(other[0].id, previous[0].id)
    assert.deepEqual(find(body(3, 3), { stampMs: 200, previous: other }), [])
})

test('of two groups beside one person before, the nearer one is that person and the other is new', () => {
    const previous = findTwice(body(3, 0, untracked(1)))
    const [first] = ids(previous)
    for (const [ys, places] of [[[0.2, -0.1], [false, true]], [[-0.1, 0.2], [true, false]]]) {
        const people = find(ys.flatMap((y, i) => body(3, y, untracked(i + 1))), { stampMs: 100, previous })
        assert.equal(new Set(ids(people)).size, 2)
        assert.deepEqual(ids(people).map((id) => id === first), places)
    }
})

test('a group within the radius of two people is the nearer one, whichever came first', () => {
    for (const ys of [[0.4, -0.1], [-0.1, 0.4]]) {
        const previous = find(ys.flatMap((y, i) => body(3, y, untracked(i + 1))))
        const people = find(body(3, 0, untracked(1)), { stampMs: 100, previous })
        assert.deepEqual(ids(people), [ids(previous)[ys.indexOf(-0.1)]])
    }
})

test('a track is the same person though another was nearer', () => {
    const tracked = (y, track) => body(3, y, { ...labelled, track })
    const previous = findTwice([...tracked(0, 1), ...tracked(0.7, 2)])
    const people = find([...body(3, 0), ...tracked(0.65, 1)], { stampMs: 100, previous })
    assert.deepEqual(people.map(({ id, held }) => [id, held]), [[1, false]])
})

test('a missed person is kept though another person now has their instance', () => {
    const previous = findTwice([...body(3, 1, untracked(1)), ...body(3, -1, untracked(2))])
    const people = find([...body(3, 1), ...body(3, -1, untracked(1))], { stampMs: 100, previous })
    assert.deepEqual(people.map(({ id, held }) => [id, held]), [[ids(previous)[1], false], [ids(previous)[0], true]])
})

test('a person labelled in every other scan is kept in the scans between', () => {
    for (const labels of [labelled, untracked(1)]) {
        let previous
        const shown = []
        for (let k = 0; k < 8; k++) {
            previous = find(body(3, k * 0.02, k % 2 === 0 ? labels : {}), { stampMs: k * 100, previous })
            shown.push(previous.map(({ held }) => held))
        }
        assert.deepEqual(shown, [[false], [], [false], [true], [false], [true], [false], [true]])
        assert.equal(new Set(ids(previous)).size, 1)
    }
})

test('two scans with labels count when they are 1.2 s apart at most, whatever comes between them', () => {
    for (const [secondMs, missedMs, kept] of [[1100, 1200, 1], [1200, 1300, 1], [1200, 2400, 1], [1200, 2401, 0], [1201, 1300, 0]]) {
        const once = find(body(3, 0, labelled))
        const between = find([], { stampMs: 500, previous: once })
        assert.deepEqual(between, [])
        const again = find(body(3, 0, labelled), { stampMs: secondMs, previous: between })
        assert.equal(find(body(3, 0), { stampMs: missedMs, previous: again }).length, kept, `${secondMs} ${missedMs}`)
    }
})

test('a person whose points went is not kept when points come back, until they are labelled again', () => {
    const gone = find([], { stampMs: 100, previous: findTwice(body(3, 0, labelled)) })
    const back = find(body(3, 0), { stampMs: 200, previous: gone })
    assert.deepEqual(back, [])
    const again = find(body(3, 0, labelled), { stampMs: 300, previous: back })
    assert.deepEqual(ids(find(body(3, 0), { stampMs: 400, previous: again })), [7])
})

test('a changed track number carries the scans and the id of the person on', () => {
    const once = find(body(3, 0, labelled))
    const changed = find(body(3, 0.1, { ...labelled, track: 8 }), { stampMs: 100, previous: once })
    assert.deepEqual(find(body(3, 0.1), { stampMs: 200, previous: changed }).map(({ id, held }) => [id, held]), [[7, true]])
    const later = find(body(3, 0.8, { ...labelled, track: 8 }), { stampMs: 200, previous: changed })
    assert.deepEqual(ids(later), [7])
})

test('a new person with the track that another one was first seen with gets an id of their own', () => {
    const once = find(body(3, 0, labelled))
    const changed = find(body(3, 0.1, { ...labelled, track: 8 }), { stampMs: 100, previous: once })
    const both = find([...body(3, 0.1, { ...labelled, track: 8 }), ...body(3, 2, labelled)], { stampMs: 200, previous: changed })
    assert.deepEqual(ids(both), [7, -1])
    const next = find([...body(3, 0.1, { ...labelled, track: 8 }), ...body(3, 2.6, labelled)], { stampMs: 300, previous: both })
    assert.deepEqual(ids(next), [7, -1])
})

test('new ids are taken from newId', () => {
    let last = -4
    const people = find([...body(3, 0, untracked(1)), ...body(3, 2, untracked(2))], { newId: () => --last })
    assert.deepEqual(ids(people).sort(), [-5, -6])
})

test('a person the camera misses is kept for 1.2 s and moves with their points', () => {
    let previous = findTwice(body(3, 0, labelled))
    for (let stampMs = 100; stampMs <= HOLD_MS; stampMs += 100) {
        const y = stampMs / 2000
        const points = body(3, y)
        previous = find(points, { stampMs, previous })
        assert.deepEqual(ids(previous), [7], `${stampMs}`)
        assert.equal(previous[0].held, true)
        assert.ok(Math.abs(previous[0].y - y) < 0.1, `${stampMs}: ${previous[0].y}`)
        assert.ok(previous[0].indices.length > points.length * 0.8)
    }
    assert.deepEqual(find(body(3, 0.6), { stampMs: HOLD_MS + 1, previous }), [])
})

test('a missed person walking at 1.5 m/s keeps their points and centre', () => {
    let previous = findTwice(body(3, 0, labelled))
    for (let stampMs = 100; stampMs <= HOLD_MS; stampMs += 100) {
        const y = (1.5 * stampMs) / 1000
        const points = body(3, y)
        previous = find(points, { stampMs, previous })
        assert.equal(previous[0]?.indices.length, points.length, `${stampMs}`)
        assert.ok(Math.abs(previous[0].y - y) < 0.12, `${stampMs}: ${previous[0].y}`)
    }
})

test('a missed person goes at once when their points do', () => {
    const previous = findTwice(body(3, 0, labelled))
    assert.deepEqual(find(sheet(range(3.6, 4, 0.05), range(-1, 1, 0.05), [1]), { stampMs: 100, previous }), [])
    const few = body(3, 0).slice(0, 10)
    assert.deepEqual(find(few.slice(1), { stampMs: 100, previous }), [])
    assert.equal(find(few, { stampMs: 100, previous }).length, 1)
})

test('a chair beside a missed person stays unlabelled', () => {
    const previous = findTwice(body(3, 0, labelled))
    const person = body(3, 0)
    const chair = sheet(range(2.9, 3.3, 0.05), range(0.5, 0.9, 0.05), range(0.15, 0.9, 0.05))
    const [kept] = find([...person, ...chair], { stampMs: 100, previous })
    assert.equal(share(kept, person.length, chair.length), 0)
})

test('a chair 0.3 m outside the circle of a missed person stays unlabelled', () => {
    const previous = findTwice(body(3, 0, labelled))
    const person = body(3, 0)
    const chair = sheet(range(2.8, 3.2, 0.05), range(0.8, 1.2, 0.05), range(0.15, 0.9, 0.05))
    const [kept] = find([...person, ...chair], { stampMs: 100, previous })
    assert.equal(share(kept, 0, person.length), person.length)
    assert.equal(share(kept, person.length, chair.length), 0)
})

test('a person whose track number changes is one person and is not kept as well', () => {
    const previous = findTwice(body(3, 0, labelled))
    const half = body(3, 0.1).map((p, i) => (i % 2 === 0 ? { ...p, ...labelled, track: 8 } : p))
    const people = find(half, { stampMs: 100, previous })
    assert.deepEqual(people.map(({ id, held }) => [id, held]), [[7, false]])
})

test('a labelled person within the radius of a missed one ends the hold, and one farther away does not', () => {
    const missed = body(3, 0)
    const other = body(3, 0.7, { ...labelled, track: 8 })
    for (const [radius, kept] of [[0.5, [8, 7]], [0.8, [7]]]) {
        const previous = findTwice(body(3, 0, labelled), { radius })
        assert.deepEqual(ids(find([...missed, ...other], { radius, stampMs: 100, previous })), kept, `${radius}`)
    }
})

test('a labelled person within the radius of the last centre of a missed one ends the hold, though not of the new centre', () => {
    const other = (y) => body(3, y, { ...labelled, track: 8 })
    const previous = findTwice([...body(3, 0, labelled), ...other(0.7)])
    for (const [y, kept] of [[0.4, [8]], [0.6, [8, 7]]]) {
        assert.deepEqual(ids(find([...body(3, -0.15), ...other(y)], { stampMs: 100, previous })), kept, `${y}`)
    }
})

test('a labelled person within the radius of the new centre of a missed one ends the hold', () => {
    for (const [y, kept] of [[0.6, [8]], [0.7, [8, 7]]]) {
        const previous = findTwice(body(3, 0, labelled))
        const people = find([...body(3, 0.15), ...body(3, y, { ...labelled, track: 8 })], { stampMs: 100, previous })
        assert.deepEqual(ids(people), kept, `${y}`)
    }
})

test('labels of the same track outside the height band end the hold', () => {
    const previous = findTwice(body(3, 0, labelled))
    assert.deepEqual(find([...body(3, 0), { x: 3, y: 0, z: FLOOR_Z, ...labelled }], { stampMs: 100, previous }), [])
})

test('a missed person takes no point of a labelled one', () => {
    const left = (labels) => body(3, 0.3, labels)
    const right = body(3, -0.3, { ...labelled, track: 2 })
    const previous = findTwice([...left({ ...labelled, track: 1 }), ...right])
    const people = find([...left(), ...right], { stampMs: 100, previous })
    assert.deepEqual(ids(people).sort(), [1, 2])
    const all = people.flatMap((p) => p.indices)
    assert.equal(new Set(all).size, all.length)
    assert.equal(share(people.find((p) => p.id === 2), left().length, right.length), right.length)
})

test('a scan stamped before the last labels keeps nobody', () => {
    const previous = findTwice(body(3, 0, labelled), { stampMs: 5000 })
    assert.deepEqual(find(body(3, 0), { stampMs: 100, previous }), [])
})

test('without a floor height, a radius or a class for people nobody is found', () => {
    const points = body(3, 0, labelled)
    assert.deepEqual(find(points, { floorZ: null }), [])
    assert.deepEqual(find(points, { radius: null }), [])
    assert.deepEqual(findPeople({ ...scanOf(points), personClass: null }, { radius: 0.5, floorZ: FLOOR_Z }).people, [])
})

test('the radius limits the points', () => {
    const points = sheet([3], range(-1, 1, 0.05), [1], labelled)
    for (const radius of [0.1, 0.3, 1]) {
        const [{ indices, y }] = find(points, { radius })
        assert.ok(indices.every((i) => Math.abs(points[i].y - y) <= radius + 1e-6))
        assert.ok(Math.abs(indices.length - (2 * radius) / 0.05) <= 1.5, `${radius}: ${indices.length}`)
    }
})

test('published people have every labelled point and no other', () => {
    const person = body(3, 0, labelled)
    const spill = sheet([5], range(-0.3, 0.3, 0.1), [0], labelled)
    const [published, ...others] = publishedPeople(scanOf([...person, ...spill, ...body(3, 0.02)]))
    assert.equal(others.length, 0)
    assert.equal(published.indices.length, person.length + spill.length)
    assert.equal(share(published, 0, person.length + spill.length), person.length + spill.length)
})
