// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { castScan } from '../../src/js/mockCloud.js'

const NO_CLASS = 255
const SENSOR = { fovRad: (120 * Math.PI) / 180, rangeM: 18 }
const person = (x, y, id = 1) => ({ id, classId: 0, x, y, radius: 0.3, heightM: 1.7 })
const box = (x, y, id = 2) => ({ id, classId: 2, x, y, radius: 0.4, heightM: 0.6 })
const cast = (discs, pose = { x: 0, y: 0, yaw: 0 }) => castScan({ discs, pose, heightM: 1.5, sensor: SENSOR, noClass: NO_CLASS, random: () => 0.5 })
const above = (points) => points.filter((p) => p.z > -1.4)

test('an empty floor gives floor points alone, inside the view and range', () => {
    const points = cast([])
    assert.ok(points.length > 5000)
    for (const p of points) {
        assert.ok(Math.abs(p.z + 1.5) < 0.02)
        assert.ok(Math.hypot(p.x, p.y, p.z) <= SENSOR.rangeM + 0.02)
        assert.ok(Math.abs(Math.atan2(p.y, p.x)) <= SENSOR.fovRad / 2)
        assert.equal(p.vision_class, NO_CLASS)
    }
})

test('a person is hit on the side toward the sensor, up to the head', () => {
    const points = above(cast([person(4, 1)]))
    assert.ok(points.length > 50)
    for (const p of points) {
        assert.ok(Math.hypot(p.x - 4, p.y - 1) < 0.32)
        assert.ok(p.z <= 0.21)
        assert.equal(p.vision_class, 0)
        assert.equal(p.track_id, 1)
    }
    assert.ok(Math.max(...points.map((p) => p.z)) > 0.1)
})

test('the label of a person spills onto the floor behind', () => {
    const spilled = cast([person(4, 0)]).filter((p) => p.vision_class === 0 && Math.hypot(p.x - 4, p.y) > 0.5)
    assert.ok(spilled.length > 10)
    assert.ok(spilled.some((p) => p.x > 5))
})

test('things behind a person are hidden', () => {
    const alone = above(cast([box(8, 0)])).length
    const hidden = above(cast([box(8, 0), person(2, 0)])).filter((p) => p.x > 7).length
    assert.ok(hidden < alone / 2)
})

test('the top of a low box is seen', () => {
    assert.ok(cast([box(3, 0)]).some((p) => Math.abs(p.z + 0.9) < 0.02 && p.x > 2.7))
})

test('points are in the frame of the sensor', () => {
    const [turned] = above(cast([person(1, 5)], { x: 1, y: 1, yaw: Math.PI / 2 }))
    assert.ok(Math.abs(turned.x - 4) < 0.5 && Math.abs(turned.y) < 0.4)
})
