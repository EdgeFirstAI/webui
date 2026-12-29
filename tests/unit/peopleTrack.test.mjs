// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPeopleTrack } from '../../src/js/peopleTrack.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)
const at = (stampMs, ...places) => ({ stampMs, surfaces: [], people: places.map(([id, x, radius = 0.5]) => ({ id, x, y: 1, radius, held: false })) })

function track(...messages) {
    const people = createPeopleTrack()
    messages.forEach(people.push)
    return people
}

test('a scan has the people of its own message, or of the last one before it', () => {
    const people = track(at(1000, [7, 2]), at(1100))
    assert.equal(people.of(1000).people[0].id, 7)
    assert.equal(people.of(1050).people[0].id, 7)
    assert.deepEqual(people.of(1300).people, [])
    assert.deepEqual(people.of(900), { people: [], surfaces: [] })
})

test('a person moves evenly to their place in the next scan', () => {
    const people = track(at(1000, [7, 2], [8, 5]), at(1100, [8, 5.2], [7, 1.9]))
    const shown = people.of(1000).people
    for (const [ms, share] of [[1000, 0], [1025, 0.25], [1100, 1]]) {
        const moved = people.movedBy(shown, ms)
        near(moved[0].x, -0.1 * share)
        near(moved[1].x, 0.2 * share)
        near(moved[0].y, 0)
    }
})

test('without a next scan a person carries on for 100 ms and then stays', () => {
    const people = track(at(1000, [7, 2]), at(1100, [7, 2.1]))
    const { people: shown } = people.of(1100)
    near(people.movedBy(shown, 1150)[0].x, 0.05)
    near(people.movedBy(shown, 1200)[0].x, 0.1)
    near(people.movedBy(shown, 1500)[0].x, 0.1)
})

test('a person without a radius, or seen once, does not move', () => {
    const people = track(at(1000, [7, 2, null], [8, 3]), at(1100, [7, 2.5, null]))
    assert.deepEqual(people.movedBy(people.of(1000).people, 1050), [{ x: 0, y: 0 }, { x: 0, y: 0 }])
})

test('a message with the same stamp takes the place of the one before, and clear forgets everyone', () => {
    const people = track(at(1000, [7, 2]), at(1000))
    assert.deepEqual(people.of(1000).people, [])
    people.push(at(1100, [7, 2]))
    people.clear()
    assert.deepEqual(people.of(1100).people, [])
})
