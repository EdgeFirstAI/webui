// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cellKind, gridToRgba, gridShares, isRemembered, REMEMBER_FULL_S } from '../../src/js/gridImage.js'
import { AGE_NEVER } from '../../src/js/navCodec.js'

const palette = {
    free: [255, 255, 255],
    remembered: [0, 100, 0],
    occupied: [0, 0, 0],
    unknown: [100, 100, 100],
}

test('cellKind classifies costs', () => {
    assert.equal(cellKind(-1), 'unknown')
    assert.equal(cellKind(0), 'free')
    assert.equal(cellKind(1), 'remembered')
    assert.equal(cellKind(50), 'remembered')
    assert.equal(cellKind(98), 'remembered')
    assert.equal(cellKind(99), 'occupied')
    assert.equal(cellKind(100), 'occupied')
})

test('unknown and free get different colours', () => {
    const rgba = gridToRgba({ data: Int8Array.from([-1, 0]), width: 2, height: 1 }, palette)
    assert.equal(rgba.length, 8)
    assert.deepEqual([...rgba.slice(0, 4)], [100, 100, 100, 255])
    assert.deepEqual([...rgba.slice(4, 8)], [255, 255, 255, 255])
})

test('remembered floor fades from the remembered colour at cost 1 to the unknown colour at cost 98', () => {
    const rgba = gridToRgba({ data: Int8Array.from([1, 50, 98, 100, -1]), width: 5, height: 1 }, palette)
    assert.deepEqual([...rgba.slice(0, 4)], [0, 100, 0, 255])
    assert.ok(Math.abs(rgba[4] - 100 * (49 / 97)) <= 0.5, `red ${rgba[4]}`)
    assert.equal(rgba[5], 100)
    assert.deepEqual([...rgba.slice(8, 12)], [...rgba.slice(16, 20)])
    assert.deepEqual([...rgba.slice(12, 16)], [0, 0, 0, 255])
})

test('remembered floor differs from seen floor at any cost', () => {
    const rgba = gridToRgba({ data: Int8Array.from([0, 1, 98]), width: 3, height: 1 }, palette)
    assert.notDeepEqual([...rgba.slice(4, 7)], [...rgba.slice(0, 3)])
    assert.notDeepEqual([...rgba.slice(8, 11)], [...rgba.slice(0, 3)])
})

test('a remembered occupied cell is blended and a fresh one is not', () => {
    const grid = { data: Int8Array.from([100, 100, 100]), width: 3, height: 1 }
    const age = Float32Array.from([0.1, REMEMBER_FULL_S, REMEMBER_FULL_S / 2])
    const rgba = gridToRgba(grid, palette, age)
    assert.deepEqual([...rgba.slice(0, 3)], [0, 0, 0])
    for (const c of rgba.slice(4, 7)) assert.ok(Math.abs(c - 100 * 0.7) <= 0.5)
    for (const c of rgba.slice(8, 11)) assert.ok(Math.abs(c - 100 * 0.35) <= 0.5)
})

test('free floor remembered by its age has the remembered colour', () => {
    const grid = { data: Int8Array.from([0, 0, 0]), width: 3, height: 1 }
    const rgba = gridToRgba(grid, palette, Float32Array.from([0.1, 0.5, REMEMBER_FULL_S]))
    assert.deepEqual([...rgba.slice(0, 3)], [255, 255, 255])
    assert.deepEqual([...rgba.slice(4, 7)], [0, 100, 0])
    assert.deepEqual([...rgba.slice(8, 11)], [0, 100, 0])
})

test('free floor remembered by its cost has the remembered colour with or without ages', () => {
    const grid = { data: Int8Array.from([0, 1]), width: 2, height: 1 }
    for (const age of [null, Float32Array.from([0, 0])]) {
        const rgba = gridToRgba(grid, palette, age)
        assert.deepEqual([...rgba.slice(0, 4)], [255, 255, 255, 255])
        assert.deepEqual([...rgba.slice(4, 8)], [0, 100, 0, 255])
    }
})

test('a cell is remembered by its cost or by its age', () => {
    assert.equal(isRemembered(0, undefined), false)
    assert.equal(isRemembered(0, 0.1), false)
    assert.equal(isRemembered(0, 0.5), true)
    assert.equal(isRemembered(1, undefined), true)
    assert.equal(isRemembered(50, undefined), true)
    assert.equal(isRemembered(98, 0), true)
    assert.equal(isRemembered(99, undefined), false)
    assert.equal(isRemembered(-1, undefined), false)
    assert.equal(isRemembered(100, 3), true)
    assert.equal(isRemembered(100, 0), false)
})

test('shares count floor remembered by its cost', () => {
    const s = gridShares({ data: Int8Array.from([0, 1, 98, -1]), width: 2, height: 2 }, null)
    assert.deepEqual(s, { seen: 0.25, remembered: 0.5, never: 0.25 })
})

test('an age layer of the wrong size is ignored', () => {
    const grid = { data: Int8Array.from([0, 50]), width: 2, height: 1 }
    const plain = gridToRgba(grid, palette)
    assert.deepEqual(gridToRgba(grid, palette, Float32Array.from([5, 5, 5])), plain)
})

test('shares sum to one', () => {
    const grid = { data: Int8Array.from([0, 0, 50, -1]), width: 2, height: 2 }
    const age = Float32Array.from([0, 5, 10, AGE_NEVER])
    const s = gridShares(grid, age)
    assert.deepEqual(s, { seen: 0.25, remembered: 0.5, never: 0.25 })
    close(s.seen + s.remembered + s.never, 1)
})

test('shares without an age layer count unknown cells as never', () => {
    const s = gridShares({ data: Int8Array.from([0, -1]), width: 2, height: 1 }, null)
    assert.deepEqual(s, { seen: 0.5, remembered: 0, never: 0.5 })
})

function close(a, b) {
    assert.ok(Math.abs(a - b) < 1e-12)
}
