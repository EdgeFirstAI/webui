// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSceneClock } from '../../src/js/sceneClock.js'

const START = 1700000000000

/** Plays grids and scans that arrive every 100 ms and frames every 16 ms; returns each frame's times. */
function play(clock, { forMs, rate = 1, withScans = true, lateMs = () => 0 }) {
    const frames = []
    for (let now = 0; now <= forMs; now += 16) {
        const n = Math.floor(now / 100)
        const newest = START + (now - n * 100 >= lateMs(n) ? n : n - 1) * 100 * rate
        frames.push({ now, newest, shown: clock.at(now, { gridMs: newest, scanMs: withScans ? newest : null }) })
    }
    return frames
}

test('no time before a grid', () => {
    assert.equal(createSceneClock().at(0, { gridMs: null, scanMs: null }), null)
})

test('it stays at least 100 ms behind the newest scan and near it', () => {
    for (const { now, newest, shown } of play(createSceneClock(), { forMs: 5000 })) {
        assert.ok(shown <= newest - 100, `${newest - shown} ms behind`)
        if (now > 1500) assert.ok(newest - shown < 260, `${newest - shown} ms behind`)
    }
})

test('it moves forward smoothly between grids', () => {
    const frames = play(createSceneClock(), { forMs: 6000 }).filter(({ now }) => now > 3000)
    for (let i = 1; i < frames.length; i++) {
        const step = frames[i].shown - frames[i - 1].shown
        assert.ok(step >= 0 && step < 32, `${step} ms`)
    }
    const moved = frames.at(-1).shown - frames[0].shown
    assert.ok(Math.abs(moved - (frames.at(-1).now - frames[0].now)) < 60)
    assert.ok(frames.filter((f, i) => i > 0 && f.shown === frames[i - 1].shown).length < frames.length * 0.1)
})

test('it follows a source that runs slower or faster than the page', () => {
    for (const rate of [0.25, 2]) {
        const frames = play(createSceneClock(), { forMs: 8000, rate }).filter(({ now }) => now > 4000)
        const moved = frames.at(-1).shown - frames[0].shown
        const expected = (frames.at(-1).now - frames[0].now) * rate
        assert.ok(Math.abs(moved - expected) < 200 * rate + 20, `${moved} for ${expected}`)
    }
})

test('without scans it follows the grid alone', () => {
    const { newest, shown } = play(createSceneClock(), { forMs: 5000, withScans: false }).at(-1)
    assert.ok(shown <= newest && newest - shown < 160)
})

test('scans that stopped more than a second before the newest grid no longer hold it back', () => {
    const clock = createSceneClock()
    for (let now = 0; now < 6000; now += 16) {
        const newest = START + Math.floor(now / 100) * 100
        const shown = clock.at(now, { gridMs: newest, scanMs: Math.min(newest, START + 1000) })
        if (now > 5000) assert.ok(newest - shown < 200)
    }
})

test('a step of the device clock is followed at once, in both directions', () => {
    const clock = createSceneClock()
    play(clock, { forMs: 2000 })
    assert.equal(clock.at(2016, { gridMs: START + 60000, scanMs: null }), START + 60000)
    assert.equal(clock.at(2032, { gridMs: START - 60000, scanMs: null }), START - 60000)
})

test('it holds while nothing new arrives', () => {
    const clock = createSceneClock()
    play(clock, { forMs: 3000 })
    const given = { gridMs: START + 3000, scanMs: START + 3000 }
    let shown
    for (let now = 3016; now < 5000; now += 16) shown = clock.at(now, given)
    assert.equal(shown, START + 2900)
})
