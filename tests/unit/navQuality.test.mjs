// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { QUALITY_LEVELS, createQuality, qualityParam } from '../../src/js/navQuality.js'

/** Runs frames of frameMs for a time, from startMs; returns the time of the last. */
function run(quality, startMs, forMs, frameMs) {
    let t = startMs
    for (; t <= startMs + forMs; t += frameMs) quality.frame(t)
    return t - frameMs
}

test('the levels lower the density, then drop the glow, then half the room', () => {
    assert.deepEqual(QUALITY_LEVELS, [
        { density: 2, glow: true, roomShare: 1 },
        { density: 1.5, glow: true, roomShare: 1 },
        { density: 1, glow: true, roomShare: 1 },
        { density: 1, glow: false, roomShare: 1 },
        { density: 1, glow: false, roomShare: 0.5 },
    ])
})

test('it starts at the density of the screen, up to 2, with glow', () => {
    assert.deepEqual(createQuality({ screenDensity: () => 3 }).settings, { density: 2, glow: true, roomShare: 1 })
    assert.equal(createQuality({ screenDensity: () => 1.25 }).settings.density, 1.25)
})

test('two seconds of slow frames lower it one level, and fast ones never raise it', () => {
    const quality = createQuality({ screenDensity: () => 2 })
    let t = run(quality, 0, 1900, 50)
    assert.equal(quality.level, 0)
    t = run(quality, t + 50, 200, 50)
    assert.equal(quality.level, 1)
    run(quality, t + 10, 20000, 10)
    assert.equal(quality.level, 1)
})

test('frames of 33 ms on average leave it alone, even with one slow frame', () => {
    const quality = createQuality({ screenDensity: () => 2 })
    let t = run(quality, 0, 5000, 33)
    t = run(quality, t + 16, 1000, 16)
    quality.frame(t + 400)
    run(quality, t + 416, 5000, 16)
    assert.equal(quality.level, 0)
})

test('levels that change nothing on the screen are skipped', () => {
    const quality = createQuality({ screenDensity: () => 1 })
    run(quality, 0, 2100, 50)
    assert.equal(quality.level, 3)
    assert.equal(quality.settings.glow, false)
})

test('it stops at the last level', () => {
    const quality = createQuality({ screenDensity: () => 2 })
    run(quality, 0, 60000, 50)
    assert.equal(quality.level, 4)
})

test('time without frames does not count as a slow frame', () => {
    const quality = createQuality({ screenDensity: () => 2 })
    const t = run(quality, 0, 1500, 16)
    quality.frame(t + 60000)
    run(quality, t + 60016, 1500, 16)
    assert.equal(quality.level, 0)
    quality.pause()
    quality.frame(t + 63000)
    assert.equal(quality.level, 0)
})

test('a pinned level stays', () => {
    const quality = createQuality({ screenDensity: () => 2, pinned: 1 })
    run(quality, 0, 10000, 100)
    assert.equal(quality.level, 1)
    assert.equal(quality.settings.density, 1.5)
})

test('the page parameter is the number of a level', () => {
    assert.equal(qualityParam('0'), 0)
    assert.equal(qualityParam('4'), 4)
    for (const raw of ['5', '-1', '1.5', '', ' ', 'high', null, undefined]) assert.equal(qualityParam(raw), null)
})
