// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPoseTrail } from '../../src/js/poseTrail.js'

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const at = (x, extra = {}) => ({ frameId: 'odom', mapStampMs: 5, module: { x, y: 0 }, floorZ: 0, ...extra })

function drive(trail, fromX, toX, extra) {
    for (let x = fromX; x <= toX + 1e-9; x += 0.1) trail.update(at(x, extra))
}

test('dots are left every 6 cm where the robot has been, on the floor', () => {
    const trail = createPoseTrail()
    drive(trail, 0, 0.6, { floorZ: -0.4 })
    assert.equal(trail.count, 11)
    for (let i = 0; i < trail.count; i++) {
        near(trail.positions[i * 3], i * 0.06)
        near(trail.positions[i * 3 + 2], -0.4)
    }
})

test('a robot standing still leaves one dot', () => {
    const trail = createPoseTrail()
    for (let i = 0; i < 50; i++) trail.update(at(0.001 * (i % 3)))
    assert.equal(trail.count, 1)
})

test('there is no trail in a frame that moves with the robot', () => {
    const trail = createPoseTrail()
    drive(trail, 0, 1, { frameId: 'base_footprint' })
    assert.equal(trail.count, 0)
    assert.equal(trail.available, false)
    trail.update(at(0))
    assert.equal(trail.available, true)
})

test('a change of frame clears it', () => {
    const trail = createPoseTrail()
    drive(trail, 0, 1)
    trail.update(at(1, { frameId: 'map' }))
    assert.equal(trail.count, 1)
    drive(trail, 1, 2, { frameId: 'map' })
    trail.update(at(2, { frameId: 'base_footprint' }))
    assert.equal(trail.count, 0)
})

test('a new map stamp clears it, and a status that is missing does not', () => {
    const trail = createPoseTrail()
    drive(trail, 0, 1)
    const { count } = trail
    trail.update(at(1, { mapStampMs: null }))
    trail.update(at(1))
    assert.equal(trail.count, count)
    trail.update(at(1, { mapStampMs: 6 }))
    assert.equal(trail.count, 1)
})

test('a jump of more than 1 m clears it and a shorter move does not', () => {
    const trail = createPoseTrail()
    drive(trail, 0, 1)
    const { count } = trail
    trail.update(at(1.9))
    assert.ok(trail.count > count)
    trail.update(at(3))
    assert.equal(trail.count, 1)
    near(trail.positions[0], 3)
})

test('a missing pose changes nothing', () => {
    const trail = createPoseTrail()
    drive(trail, 0, 1)
    const { count, version } = trail
    trail.update(at(0, { module: null }))
    assert.deepEqual([trail.count, trail.version], [count, version])
})

test('the version changes with the dots, and the oldest go when it is full', () => {
    const trail = createPoseTrail({ capacity: 100 })
    drive(trail, 0, 1)
    const { version } = trail
    drive(trail, 1, 30)
    assert.notEqual(trail.version, version)
    assert.ok(trail.count <= 100 && trail.count >= 75)
    near(trail.positions[(trail.count - 1) * 3], 30, 0.061)
    trail.clear()
    assert.equal(trail.count, 0)
})
