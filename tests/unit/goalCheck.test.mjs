// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gridFrame } from '../../src/js/mapGeometry.js'
import { checkGoal } from '../../src/js/goalCheck.js'

const grid = gridFrame({
    resolution: 0.1,
    width: 200,
    height: 200,
    origin: { position: { x: -2, y: -10, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
})
const wedge = { fovRad: (120 * Math.PI) / 180, rangeM: 18 }

test('no map when the grid is missing', () => {
    assert.deepEqual(checkGoal({ x: 5, y: 0 }, { grid: null, wedge }), { ok: false, reason: 'no_map' })
})

test('a point off the grid is outside the grid', () => {
    assert.deepEqual(checkGoal({ x: 30, y: 0 }, { grid, wedge }), { ok: false, reason: 'outside_grid' })
})

test('a point behind the module is outside the view', () => {
    assert.deepEqual(checkGoal({ x: -1, y: 0 }, { grid, wedge }), { ok: false, reason: 'outside_view' })
})

test('a point ahead of the module is accepted', () => {
    assert.deepEqual(checkGoal({ x: 5, y: 0 }, { grid, wedge }), { ok: true })
})
