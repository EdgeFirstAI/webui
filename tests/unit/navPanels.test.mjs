// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFrameRate, figureRows, obstacleRows } from '../../src/js/navPanels.js'

test('createFrameRate is null until two frames, then counts frames over the window', () => {
    const rate = createFrameRate(1000)
    assert.equal(rate(0), null)
    assert.equal(rate(100), 10)
    for (let t = 200; t <= 1000; t += 100) rate(t)
    assert.equal(rate(1100), 10)
})

test('createFrameRate drops frames older than the window', () => {
    const rate = createFrameRate(1000)
    rate(0)
    rate(50)
    assert.equal(rate(2000), null)
    assert.equal(rate(2020), 50)
})

test('obstacleRows formats distance and speed to one decimal', () => {
    const rows = obstacleRows([
        { label: 'person', distance: 3.24, speed: 1.06 },
        { label: 'box', distance: 12, speed: 0 },
    ])
    assert.deepEqual(rows, [
        { label: 'person', distance: '3.2 m', speed: '1.1 m/s' },
        { label: 'box', distance: '12.0 m', speed: '0.0 m/s' },
    ])
})

test('obstacleRows gives a dash for an unknown speed', () => {
    assert.deepEqual(obstacleRows([{ label: 'unknown', distance: 0.95, speed: null }]), [
        { label: 'unknown', distance: '0.9 m', speed: '–' },
    ])
})

test('obstacleRows of no obstacles is empty', () => {
    assert.deepEqual(obstacleRows([]), [])
})

const FULL_VIEW = {
    grid: { info: { width: 200, height: 150, resolution: 0.05 } },
    plannerState: 'goal_blocked',
    status: { plans: 12, failedChecks: 3 },
    costmapStatus: { scansProcessed: 400, scansSkipped: 7, classMisses: 2 },
    shares: { seen: 0.4213, remembered: 0.1, never: 0.4787 },
}

test('figureRows lists every figure in order', () => {
    const rows = figureRows({ viewModel: FULL_VIEW, rates: { grid: 10, plan: 9.5 }, fps: 59.6, dropped: { tf: 2, 'costmap/costmap': 3 } })
    assert.deepEqual(rows, [
        { name: 'Grid rate', value: '10.0 Hz' },
        { name: 'Plan rate', value: '9.5 Hz' },
        { name: 'Grid size', value: '200 × 150 cells' },
        { name: 'Cell size', value: '0.05 m' },
        { name: 'Planner state', value: 'goal blocked' },
        { name: 'Plans', value: '12' },
        { name: 'Failed checks', value: '3' },
        { name: 'Scans processed', value: '400' },
        { name: 'Scans skipped', value: '7' },
        { name: 'Class misses', value: '2' },
        { name: 'Dropped', value: '5' },
        { name: 'Seen', value: '42.1 %' },
        { name: 'Remembered', value: '10.0 %' },
        { name: 'Never seen', value: '47.9 %' },
        { name: 'Frame rate', value: '60 fps' },
    ])
})

test('figureRows gives a dash for each figure not yet known', () => {
    const viewModel = { grid: null, plannerState: 'no_data', status: null, costmapStatus: null, shares: null }
    const rows = figureRows({ viewModel, rates: { grid: null, plan: null }, fps: null })
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.value]))
    assert.equal(rows.length, 15)
    assert.equal(byName['Planner state'], 'no data')
    assert.equal(byName.Dropped, '0')
    for (const [name, value] of Object.entries(byName)) {
        if (name !== 'Planner state' && name !== 'Dropped') assert.equal(value, '–', name)
    }
})

test('figureRows counts no dropped messages as 0', () => {
    const rows = figureRows({ viewModel: FULL_VIEW, rates: { grid: 10, plan: 9.5 }, fps: 60, dropped: {} })
    assert.equal(rows.find((r) => r.name === 'Dropped').value, '0')
})
