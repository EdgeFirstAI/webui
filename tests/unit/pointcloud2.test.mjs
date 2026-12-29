// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atLeast, extractFieldArray, extractPositions, parsePointCloud2 } from '../../src/js/pointcloud2.js'
import { POINT_FIELD_DATATYPE } from '../../src/js/vocabulary.js'
import { LAYOUTS, encodePointCloud } from './fixtures/pointCloud.mjs'

const POINTS = [
    { x: 1, y: -0.5, z: 0.25, vision_class: 2, instance_id: 3, track_id: 7, reflect: 128, fusion_class: 1 },
    { x: 4, y: 5, z: 6, vision_class: 1, instance_id: 9, track_id: 4000000000, reflect: 255 },
]

test('fields are read by name at any point step', () => {
    for (const [layout, step] of [['fusion', 20], ['fusionReflect', 21], ['fusionModel', 16], ['fusionModelReflect', 17]]) {
        const parsed = parsePointCloud2(encodePointCloud(LAYOUTS[layout], POINTS))
        assert.equal(parsed.pointStep, step)
        assert.deepEqual([...extractPositions(parsed)], [1, -0.5, 0.25, 4, 5, 6])
        assert.deepEqual([...extractFieldArray(parsed, 'vision_class')], [2, 1])
        assert.deepEqual([...extractFieldArray(parsed, 'instance_id')], [3, 9])
    }
})

test('32-bit integer fields keep their sign and range', () => {
    const { INT32, UINT32 } = POINT_FIELD_DATATYPE
    const values = (type, ids) => {
        const cloud = encodePointCloud([...LAYOUTS.xyz, ['id', type]], ids.map((id) => ({ id })))
        return [...extractFieldArray(parsePointCloud2(cloud), 'id')]
    }
    const unsigned = [0, 2147483647, 2147483648, 4294967295]
    const signed = [-2147483648, -1, 0, 2147483647]
    assert.deepEqual(values(UINT32, unsigned), unsigned)
    assert.deepEqual(values(INT32, signed), signed)
})

test('positions are written into an array that is long enough', () => {
    const parsed = parsePointCloud2(encodePointCloud(LAYOUTS.xyz, POINTS))
    const big = new Float32Array(9).fill(8)
    assert.equal(extractPositions(parsed, big), big)
    assert.deepEqual([...big], [1, -0.5, 0.25, 4, 5, 6, 8, 8, 8])
    assert.equal(extractPositions(parsed, new Float32Array(3)).length, 6)
})

test('a cloud without x or y has no positions, and a missing z is 0', () => {
    const only = (names) => LAYOUTS.xyz.filter(([name]) => names.includes(name))
    assert.equal(extractPositions(parsePointCloud2(encodePointCloud(only('xz'), POINTS))), null)
    assert.deepEqual([...extractPositions(parsePointCloud2(encodePointCloud(only('xy'), POINTS)))], [1, -0.5, 0, 4, 5, 0])
})

test('an empty cloud has no points', () => {
    const parsed = parsePointCloud2(encodePointCloud(LAYOUTS.fusionReflect, []))
    assert.equal(parsed.totalPoints, 0)
    assert.equal(extractPositions(parsed).length, 0)
})

test('atLeast keeps an array that is long enough and replaces a short one', () => {
    const a = new Uint8Array(4)
    assert.equal(atLeast(a, 4), a)
    const b = atLeast(a, 5)
    assert.ok(b instanceof Uint8Array)
    assert.equal(b.length, 5)
})
