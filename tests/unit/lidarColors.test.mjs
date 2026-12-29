// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractFieldArray, parsePointCloud2 } from '../../src/js/pointcloud2.js'
import { POINT_FIELD_DATATYPE } from '../../src/js/vocabulary.js'
import { LAYOUTS, encodePointCloud } from './fixtures/pointCloud.mjs'
import { DISTANCE_RANGE_M, colorPoints, distanceFraction } from '../../src/js/lidarColors.js'

const rgb = (r, g, b) => ({ r, g, b })
const GREY = rgb(0.5, 0.5, 0.5)
const PALETTE = {
    fixed: rgb(0.25, 0.5, 0.75),
    distance: (t) => rgb(t, 0, 0),
    id: (id) => rgb(0, id, 0),
    unassigned: GREY,
    background: GREY,
    visionClass: (cls) => rgb(0, 0, cls),
    isBackground: (cls) => cls === 0,
}

function paint(mode, { ids = null, positions = [3, 0, 0, 0, 15, 0, 0, 0, 90], palette = {}, ...filters } = {}) {
    const count = positions.length / 3
    const colors = new Float32Array(count * 3).fill(-1)
    const visible = new Uint8Array(count).fill(9)
    colorPoints({
        mode, positions: Float32Array.from(positions), ids: Array.isArray(ids) ? Int32Array.from(ids) : ids, count,
        palette: { ...PALETTE, ...palette }, colors, visible, ...filters,
    })
    const points = Array.from({ length: count }, (_, i) => [...colors.slice(i * 3, i * 3 + 3)])
    return { points, visible: [...visible] }
}

test('the distance scale is fixed at 0 to 30 m', () => {
    assert.equal(DISTANCE_RANGE_M, 30)
    assert.equal(distanceFraction(0, 0, 0), 0)
    assert.equal(distanceFraction(9, 12, 0), 0.5)
    assert.equal(distanceFraction(0, 0, -30), 1)
    assert.equal(distanceFraction(100, 0, 0), 1)
})

test('a distance colour does not depend on the other points', () => {
    const near = paint('distance', { positions: [0, 15, 0] })
    const withFar = paint('distance', { positions: [0, 15, 0, 200, 0, 0] })
    assert.deepEqual(near.points[0], [0.5, 0, 0])
    assert.deepEqual(withFar.points[0], near.points[0])
})

test('fixed mode gives every point one colour', () => {
    const { points, visible } = paint('fixed')
    for (const p of points) assert.deepEqual(p, [0.25, 0.5, 0.75])
    assert.deepEqual(visible, [1, 1, 1])
})

test('cluster mode hides noise and ground through visible', () => {
    const ids = [0, 1, 2]
    const all = paint('cluster', { ids })
    assert.deepEqual(all.points, [[0, 0, 0], [0, 1, 0], [0, 2, 0]])
    assert.deepEqual(all.visible, [1, 1, 1])
    assert.deepEqual(paint('cluster', { ids, showNoise: false }).visible, [0, 1, 1])
    assert.deepEqual(paint('cluster', { ids, showGround: false }).visible, [1, 0, 1])
})

test('the cluster filters do not apply to other modes', () => {
    for (const mode of ['fixed', 'distance', 'vision_class', 'track_id', 'instance_id']) {
        assert.deepEqual(paint(mode, { ids: [0, 1, 2], showNoise: false, showGround: false }).visible, [1, 1, 1], mode)
    }
})

test('background and unassigned points take their colour, or are hidden without one', () => {
    for (const [mode, key] of [['vision_class', 'background'], ['track_id', 'unassigned'], ['instance_id', 'unassigned']]) {
        const shown = paint(mode, { ids: [0, 1, 2] })
        assert.deepEqual(shown.points[0], [0.5, 0.5, 0.5], mode)
        assert.deepEqual(shown.visible, [1, 1, 1], mode)
        assert.deepEqual(paint(mode, { ids: [0, 1, 2], palette: { [key]: null } }).visible, [0, 1, 1], mode)
    }
})

test('class and id colours come from the palette', () => {
    assert.deepEqual(paint('vision_class', { ids: [1, 2, 3] }).points, [[0, 0, 1], [0, 0, 2], [0, 0, 3]])
    assert.deepEqual(paint('instance_id', { ids: [1, 2, 3] }).points, [[0, 1, 0], [0, 2, 0], [0, 3, 0]])
})

test('ids reach the palette with their sign and range', () => {
    const { INT32, UINT32 } = POINT_FIELD_DATATYPE
    for (const [mode, field] of [['cluster', 'cluster_id'], ['track_id', 'track_id'], ['instance_id', 'instance_id']]) {
        for (const [type, ids] of [[UINT32, [2147483647, 2147483648, 4294967295]], [INT32, [2147483647, -1, -2147483648]]]) {
            const cloud = encodePointCloud([...LAYOUTS.xyz, [field, type]], ids.map((id) => ({ [field]: id })))
            const seen = []
            paint(mode, {
                ids: extractFieldArray(parsePointCloud2(cloud), field),
                palette: { id: (id) => { seen.push(id); return GREY } },
            })
            assert.deepEqual(seen, ids, `${mode} datatype ${type}`)
        }
    }
})

test('points without ids are treated as id 0', () => {
    assert.deepEqual(paint('cluster').points, [[0, 0, 0], [0, 0, 0], [0, 0, 0]])
    assert.deepEqual(paint('track_id', { ids: [5] }).points[1], [0.5, 0.5, 0.5])
})
