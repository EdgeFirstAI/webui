// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScanPulse } from '../../src/js/scanPulse.js'

test('no pulse without a scan', () => {
    const pulse = createScanPulse()
    for (let t = 0; t < 10; t += 0.5) assert.equal(pulse.at(t), null)
})

test('a scan launches a pulse from the sensor at 7 m/s', () => {
    const pulse = createScanPulse()
    pulse.scanShown([1, 2, 0.5], 3)
    assert.deepEqual(pulse.at(3), { from: [1, 2, 0.5], reachedM: 0 })
    assert.equal(pulse.at(4).reachedM, 7)
})

test('scans within two seconds of a pulse launch no other, and the next one does', () => {
    const pulse = createScanPulse()
    pulse.scanShown([0, 0, 0], 0)
    for (let t = 0.1; t < 1.95; t += 0.1) pulse.scanShown([9, 9, 9], t)
    assert.deepEqual(pulse.at(1.95).from, [0, 0, 0])
    pulse.scanShown([1, 0, 0], 2.03)
    assert.deepEqual(pulse.at(2.03), { from: [1, 0, 0], reachedM: 0 })
})

test('without another scan the pulse runs out and none follows', () => {
    const pulse = createScanPulse()
    pulse.scanShown([0, 0, 0], 0)
    assert.notEqual(pulse.at(1.9), null)
    assert.equal(pulse.at(3), null)
    assert.equal(pulse.at(20), null)
})

test('reset ends the pulse and the next scan launches one', () => {
    const pulse = createScanPulse()
    pulse.scanShown([0, 0, 0], 0)
    pulse.reset()
    assert.equal(pulse.at(0.5), null)
    pulse.scanShown([0, 0, 0], 0.6)
    assert.equal(pulse.at(0.6).reachedM, 0)
})
