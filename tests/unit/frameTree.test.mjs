// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFrameTree } from '../../src/js/frameTree.js'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const IDENTITY_Q = { x: 0, y: 0, z: 0, w: 1 }
const OPTICAL_Q = { x: -0.5, y: 0.5, z: -0.5, w: 0.5 }

function apply(m, x, y, z) {
    return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
    ]
}

function assertPoint(actual, expected) {
    for (let i = 0; i < 3; i++) close(actual[i], expected[i])
}

test('same frame is identity', () => {
    const tree = createFrameTree()
    const m = tree.matrix('map', 'map')
    assertPoint(apply(m, 1, 2, 3), [1, 2, 3])
})

test('parent to child and back are inverses', () => {
    const tree = createFrameTree()
    tree.set('base_link', 'lidar', { x: 0.3, y: -0.2, z: 1.1 }, { x: 0.1, y: 0.2, z: 0.3, w: 0.9 })
    const down = tree.matrix('base_link', 'lidar')
    const up = tree.matrix('lidar', 'base_link')
    const p = apply(down, 1, 2, 3)
    assertPoint(apply(up, ...p), [1, 2, 3])
})

test('chains across three frames', () => {
    const tree = createFrameTree()
    tree.set('base_footprint', 'base_link', { x: 0, y: 0, z: 1.5 }, IDENTITY_Q)
    tree.set('base_link', 'camera_optical', { x: 0, y: 0, z: 0 }, OPTICAL_Q)
    const m = tree.matrix('camera_optical', 'base_footprint')
    assertPoint(apply(m, 5, 0, 0), [0, 1.5, 5])
})

test('unconnected frames give null', () => {
    const tree = createFrameTree()
    tree.set('a', 'b', { x: 0, y: 0, z: 0 }, IDENTITY_Q)
    tree.set('c', 'd', { x: 0, y: 0, z: 0 }, IDENTITY_Q)
    assert.equal(tree.matrix('a', 'd'), null)
    assert.equal(tree.matrix('a', 'missing'), null)
})

test('a repeated set replaces the transform', () => {
    const tree = createFrameTree()
    tree.set('a', 'b', { x: 1, y: 0, z: 0 }, IDENTITY_Q)
    tree.set('a', 'b', { x: 0, y: 2, z: 0 }, IDENTITY_Q)
    assertPoint(apply(tree.matrix('a', 'b'), 0, 0, 0), [0, 2, 0])
    assert.deepEqual(tree.frames().sort(), ['a', 'b'])
})

test('a sibling path goes up to the shared parent and down again', () => {
    const tree = createFrameTree()
    tree.set('base_link', 'lidar', { x: 0.2, y: 0, z: 0.3 }, IDENTITY_Q)
    tree.set('base_link', 'camera_optical', { x: 0.1, y: 0, z: 0.5 }, OPTICAL_Q)
    const m = tree.matrix('camera_optical', 'lidar')
    assertPoint(apply(m, 5, 0, -0.3), [0, 0.5, 5.1])
    assertPoint(apply(m, 5, 1, -0.3), [-1, 0.5, 5.1])
    const back = tree.matrix('lidar', 'camera_optical')
    assertPoint(apply(back, 0, 0.5, 5.1), [5, 0, -0.3])
})

test('an upward path maps a child frame into its grandparent', () => {
    const tree = createFrameTree()
    tree.set('base_footprint', 'base_link', { x: 0, y: 0, z: 1.5 }, IDENTITY_Q)
    tree.set('base_link', 'camera_optical', { x: 0, y: 0, z: 0 }, OPTICAL_Q)
    const m = tree.matrix('base_footprint', 'camera_optical')
    assertPoint(apply(m, 0, 0, 5), [5, 0, 1.5])
    assertPoint(apply(m, 1, 0, 0), [0, -1, 1.5])
    assertPoint(apply(m, 0, 1, 0), [0, 0, 0.5])
})

test('a removed transform disconnects its frames and leaves the others', () => {
    const tree = createFrameTree()
    tree.set('a', 'b', { x: 1, y: 0, z: 0 }, IDENTITY_Q)
    tree.set('b', 'c', { x: 0, y: 2, z: 0 }, IDENTITY_Q)
    tree.remove('a', 'b')
    assert.equal(tree.matrix('a', 'c'), null)
    assertPoint(apply(tree.matrix('b', 'c'), 0, 0, 0), [0, 2, 0])
    tree.remove('x', 'y')
})
