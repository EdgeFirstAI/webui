// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPeopleLayer } from '../../src/js/peopleLayer.js'

const ORDER = { surface: 1, points: 2, ring: 4 }
const SCAN = { positions: new Float32Array([1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0]), labels: new Uint8Array([1, 0, 2, 1]), count: 4 }
const SURFACE = { id: 7, positions: new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) }
const person = (id, x, radius = 0.4) => ({ id, x, y: 1, radius, held: false })
const FOUND = { people: [person(7, 2), person(9, 3)], surfaces: [SURFACE] }
const STILL = [{ x: 0, y: 0 }, { x: 0, y: 0 }]

function make(options = {}) {
    const layer = createPeopleLayer({ order: ORDER, ...options })
    layer.setColor('#d94f4f')
    layer.show(SCAN, FOUND)
    const parts = (k) => {
        const [surface, points, { children: [ring] }] = layer.object.children[k].children
        return { all: layer.object.children[k], surface, points, ring }
    }
    return { layer, parts }
}

test('each person has their own points, and a surface when there is one', () => {
    const { layer, parts } = make()
    assert.equal(layer.count, 2)
    const xs = ({ points }) => Array.from({ length: points.geometry.drawRange.count }, (_, i) => points.geometry.attributes.position.array[i * 3])
    assert.deepEqual(xs(parts(0)), [1, 4])
    assert.deepEqual(xs(parts(1)), [3])
    assert.equal(parts(0).surface.visible, true)
    assert.equal(parts(1).surface.visible, false)
    assert.deepEqual([parts(0).surface, parts(0).points, parts(0).ring.parent].map((p) => p.renderOrder), [1, 2, 4])
})

test('the ring is centred on the person, on the floor, at the radius', () => {
    const { layer, parts } = make()
    layer.move(STILL, { floorZ: -0.3, rings: true })
    const { ring } = parts(0)
    assert.equal(ring.visible, true)
    assert.deepEqual([ring.position.x, ring.position.y], [2, 1])
    assert.ok(ring.position.z > -0.3 && ring.position.z < -0.25)
    assert.equal(ring.material.uniforms.radius.value, 0.4)
    assert.ok(ring.material.uniforms.reach.value > 0.4)
})

test('a person moves with their points and ring', () => {
    const { layer, parts } = make()
    layer.move([{ x: 0.1, y: -0.2 }, { x: 0, y: 0 }], { floorZ: 0, rings: true })
    assert.deepEqual(parts(0).all.position.toArray(), [0.1, -0.2, 0])
    assert.deepEqual(parts(1).all.position.toArray(), [0, 0, 0])
})

test('there is no ring with the rings off or without a radius', () => {
    const { layer, parts } = make()
    layer.move(STILL, { floorZ: 0, rings: false })
    assert.equal(parts(0).ring.visible, false)
    layer.show(SCAN, { people: [person(7, 2, null)], surfaces: [] })
    layer.move(STILL, { floorZ: 0, rings: true })
    assert.equal(parts(0).ring.visible, false)
})

test('people who have gone are not drawn', () => {
    const { layer, parts } = make()
    layer.show(SCAN, { people: [person(9, 3)], surfaces: [] })
    assert.equal(layer.count, 1)
    assert.deepEqual([parts(0).all.visible, parts(1).all.visible], [true, false])
    layer.clear()
    assert.equal(layer.count, 0)
    assert.equal(parts(0).all.visible, false)
})

test('surfaces hide what is behind them, rings hide nothing, and only over an image are surfaces see-through', () => {
    for (const overImage of [false, true]) {
        const { surface, ring } = make({ overImage }).parts(0)
        assert.equal(surface.material.depthWrite, true)
        assert.equal(ring.material.depthWrite, false)
        assert.equal(surface.material.uniforms.opacity.value < 1, overImage)
    }
})
