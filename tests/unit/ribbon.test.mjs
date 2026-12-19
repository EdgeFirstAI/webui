// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanPath, curveShift, pathLength, splitPath, ribbonQuads } from '../../src/js/ribbon.js'

const L_PATH = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }]

const signedArea = (q) => {
    let a = 0
    for (let i = 0; i < q.length; i++) {
        const p = q[i]
        const n = q[(i + 1) % q.length]
        a += p.x * n.y - n.x * p.y
    }
    return a / 2
}

const allFinite = (quads) => quads.every((q) => q.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))

test('cleanPath merges consecutive points that coincide', () => {
    const out = cleanPath([{ x: 0, y: 0 }, { x: 0, y: 1e-8 }, { x: 1, y: 0 }, { x: 1, y: 0 }])
    assert.equal(out.length, 2)
})

test('length of an L path', () => {
    assert.equal(pathLength(L_PATH), 7)
})

test('split at 4 cuts the second leg', () => {
    const { head, tail } = splitPath(L_PATH, 4)
    assert.deepEqual(head[head.length - 1], { x: 3, y: 1 })
    assert.deepEqual(tail[0], { x: 3, y: 1 })
    assert.deepEqual(tail[tail.length - 1], { x: 3, y: 4 })
    assert.equal(pathLength(head), 4)
    assert.equal(pathLength(tail), 3)
})

test('split beyond the end gives an empty tail', () => {
    const { head, tail } = splitPath(L_PATH, 10)
    assert.deepEqual(head, L_PATH)
    assert.deepEqual(tail, [])
})

test('split at zero gives an empty head', () => {
    const { head, tail } = splitPath(L_PATH, 0)
    assert.deepEqual(head, [])
    assert.deepEqual(tail, L_PATH)
})

test('split at exactly the path length gives an empty tail', () => {
    const { head, tail } = splitPath(L_PATH, 7)
    assert.deepEqual(head, L_PATH)
    assert.deepEqual(tail, [])
})

test('split exactly at a vertex does not duplicate it', () => {
    const { head, tail } = splitPath(L_PATH, 3)
    assert.deepEqual(head, [{ x: 0, y: 0 }, { x: 3, y: 0 }])
    assert.deepEqual(tail, [{ x: 3, y: 0 }, { x: 3, y: 4 }])
})

test('quads of a straight path have the full width', () => {
    const quads = ribbonQuads([{ x: 0, y: 0 }, { x: 2, y: 0 }], 0.6)
    assert.equal(quads.length, 1)
    const ys = quads[0].map((p) => p.y)
    assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 0.6) < 1e-9)
})

test('quads keep one winding around a corner', () => {
    const quads = ribbonQuads(L_PATH, 0.6)
    assert.equal(quads.length, 2)
    const signs = quads.map((q) => Math.sign(signedArea(q)))
    assert.notEqual(signs[0], 0)
    assert.equal(signs[0], signs[1])
})

test('neighbouring quads share their joint edge', () => {
    const [a, b] = ribbonQuads(L_PATH, 0.6)
    assert.deepEqual(a[1], b[0])
    assert.deepEqual(a[2], b[3])
})

test('a sharp turn does not spike', () => {
    const quads = ribbonQuads([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 0.01 }], 0.6)
    assert.ok(allFinite(quads))
    for (const q of quads) for (const p of q) assert.ok(Math.hypot(p.x - 5, p.y) < 6)
    const signs = quads.map((q) => Math.sign(signedArea(q)))
    assert.notEqual(signs[0], 0)
    assert.ok(signs.every((s) => s === signs[0]))
})

test('an exact reversal keeps one winding', () => {
    const quads = ribbonQuads([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 2, y: 0 }], 0.6)
    assert.equal(quads.length, 2)
    const signs = quads.map((q) => Math.sign(signedArea(q)))
    assert.notEqual(signs[0], 0)
    assert.ok(signs.every((s) => s === signs[0]))
})

test('zero, one or repeated points give no quads', () => {
    const cases = [[], [{ x: 1, y: 1 }], [{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }]]
    for (const pts of cases) {
        const quads = ribbonQuads(pts, 0.6)
        assert.deepEqual(quads, [])
        assert.ok(allFinite(quads))
    }
})

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('curveShift leaves the ends of the path where they are', () => {
    const path = [{ x: 0, y: 0 }, { x: 3, y: 0.4 }, { x: 6, y: 1 }]
    const shift = curveShift(path, 2, 0.5)
    assert.deepEqual(shift(path[0]), { x: 0, y: 0 })
    near(shift(path[2]).x, 6)
    near(shift(path[2]).y, 1)
})

test('curveShift moves a point away from the line between the ends by the gain', () => {
    const shift = curveShift([{ x: 0, y: 0 }, { x: 3, y: 0.2 }, { x: 6, y: 0 }], 2, 0.5)
    assert.deepEqual(shift({ x: 3, y: 0.2 }), { x: 3, y: 0.4 })
    assert.deepEqual(shift({ x: 2, y: -0.1 }), { x: 2, y: -0.2 })
})

test('curveShift adds no more than its limit', () => {
    const shift = curveShift([{ x: 0, y: 0 }, { x: 3, y: 0.8 }, { x: 6, y: 0 }], 2, 0.5)
    near(shift({ x: 3, y: 0.8 }).y, 1.3)
    near(shift({ x: 3, y: -0.8 }).y, -1.3)
})

test('curveShift follows a line between the ends that is not along x', () => {
    const shift = curveShift([{ x: 0, y: 0 }, { x: 0, y: 4 }], 3, 1)
    const moved = shift({ x: -0.1, y: 2 })
    near(moved.x, -0.3)
    near(moved.y, 2)
})

test('curveShift changes nothing with a gain of 1, or when the ends coincide or there is no path', () => {
    const p = { x: 3, y: 0.2 }
    assert.deepEqual(curveShift([{ x: 0, y: 0 }, p, { x: 6, y: 0 }], 1, 0.5)(p), p)
    assert.deepEqual(curveShift([{ x: 1, y: 1 }, p, { x: 1, y: 1 }], 2, 0.5)(p), p)
    assert.deepEqual(curveShift([], 2, 0.5)(p), p)
})
