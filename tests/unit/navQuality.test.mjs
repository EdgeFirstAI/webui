// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { QUALITY_LEVELS, SETTLE_MS, SLOW_FRAME_MS, createQuality, qualityParam } from '../../src/js/navQuality.js'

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

/** A quality past its settling time, and the time of its last frame. */
function settled(screenDensity = 2, frameMs = 1000 / 60) {
    const quality = createQuality({ screenDensity: () => screenDensity })
    return { quality, t: run(quality, 0, SETTLE_MS, frameMs) }
}

/**
 * Runs frames on a display of a refresh interval, each drawn one taking drawMs.
 * @returns {{t: number, undrawn: number}} The time of the last frame and the frames not drawn.
 */
function display(quality, startMs, forMs, { refreshMs, drawMs }) {
    let t = startMs
    let undrawn = 0
    while (t < startMs + forMs) {
        const drawn = quality.frame(t)
        if (!drawn) undrawn++
        t += refreshMs * Math.max(1, Math.ceil((drawn ? drawMs : 1) / refreshMs))
    }
    return { t, undrawn }
}

test('two seconds of slow frames lower it one level, and fast ones never raise it', () => {
    const { quality, t: start } = settled()
    let t = run(quality, start + 50, 1500, 50)
    assert.equal(quality.level, 0)
    t = run(quality, t + 50, 700, 50)
    assert.equal(quality.level, 1)
    run(quality, t + 10, 20000, 10)
    assert.equal(quality.level, 1)
})

test('the limit is an average of 33 ms between frames', () => {
    assert.equal(SLOW_FRAME_MS, 33)
    for (const [frameMs, tried] of [[33, false], [33.2, true]]) {
        const { quality, t } = settled(2, frameMs)
        let undrawn = 0
        for (let at = t + frameMs; at < t + 4000; at += frameMs) if (!quality.frame(at)) undrawn++
        assert.equal(undrawn > 0, tried)
    }
})

test('a steady 60 frames a second leaves it alone and draws every one', () => {
    const quality = createQuality({ screenDensity: () => 1 })
    assert.equal(display(quality, 0, 60000, { refreshMs: 1000 / 60, drawMs: 8 }).undrawn, 0)
    assert.equal(quality.level, 0)
})

test('a display of 30 frames a second with time to spare leaves it alone', () => {
    const quality = createQuality({ screenDensity: () => 1 })
    const { undrawn } = display(quality, 0, 60000, { refreshMs: 1000 / 30, drawMs: 8 })
    assert.equal(quality.level, 0)
    assert.ok(undrawn > 0 && undrawn < 10, `${undrawn}`)
})

test('30 frames a second on a faster display lowers it, as drawing is what takes the time', () => {
    const quality = createQuality({ screenDensity: () => 2 })
    display(quality, 0, 8500, { refreshMs: 1000 / 60, drawMs: 20 })
    assert.equal(quality.level, 1)
})

test('a display of 30 frames a second still lowers it when drawing misses frames', () => {
    const quality = createQuality({ screenDensity: () => 2 })
    const { t } = display(quality, 0, 10000, { refreshMs: 1000 / 30, drawMs: 8 })
    assert.equal(quality.level, 0)
    display(quality, t, 2500, { refreshMs: 1000 / 30, drawMs: 40 })
    assert.equal(quality.level, 1)
})

test('a busy spell of 2.6 s at the start leaves it alone', () => {
    const quality = createQuality({ screenDensity: () => 1 })
    let t = run(quality, 0, 1000, 1000 / 60)
    t = run(quality, t + 100, 2600, 100)
    run(quality, t + 17, 20000, 1000 / 60)
    assert.equal(quality.level, 0)
})

test('a busy spell of 2.6 s in the middle lowers it once', () => {
    const { quality, t: start } = settled()
    let t = run(quality, start + 17, 5000, 1000 / 60)
    t = run(quality, t + 100, 2600, 100)
    run(quality, t + 17, 20000, 1000 / 60)
    assert.equal(quality.level, 1)
})

test('one slow frame leaves it alone', () => {
    const { quality, t } = settled()
    quality.frame(t + 400)
    run(quality, t + 416, 5000, 16)
    assert.equal(quality.level, 0)
})

test('levels that change nothing on the screen are skipped', () => {
    const { quality, t } = settled(1)
    run(quality, t + 50, 2100, 50)
    assert.equal(quality.level, 3)
    assert.equal(quality.settings.glow, false)
})

test('it stops at the last level', () => {
    const quality = createQuality({ screenDensity: () => 2 })
    run(quality, 0, 60000, 50)
    assert.equal(quality.level, 4)
})

test('at the last level every frame is drawn, however slow', () => {
    const quality = createQuality({ screenDensity: () => 1 })
    const { t } = display(quality, 0, 60000, { refreshMs: 1000 / 60, drawMs: 50 })
    assert.equal(quality.level, QUALITY_LEVELS.length - 1)
    let undrawn = 0
    for (let at = t + 36; at < t + 30000; at += 36) if (!quality.frame(at)) undrawn++
    assert.equal(undrawn, 0)
})

test('a hidden tab does not count, nor do the first seconds after it', () => {
    const { quality, t: start } = settled()
    let t = run(quality, start + 50, 1500, 50)
    quality.pause()
    t = run(quality, t + 60000, SETTLE_MS - 200, 100)
    t = run(quality, t + 17, 5000, 1000 / 60)
    assert.equal(quality.level, 0)
    run(quality, t + 100, 2600, 100)
    assert.equal(quality.level, 1)
})

test('a second without frames starts the measurement again', () => {
    const { quality, t: start } = settled()
    const t = run(quality, start + 50, 1500, 50)
    run(quality, t + 1000, 1500, 50)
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
