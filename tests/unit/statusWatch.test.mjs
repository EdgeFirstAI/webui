// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStatusWatch } from '../../src/js/statusWatch.js'

function manualTimers() {
    const timers = new Map()
    let next = 1
    return {
        timers,
        setTimer: (fn, ms) => {
            timers.set(next, { fn, ms })
            return next++
        },
        clearTimer: (id) => timers.delete(id),
        fire(id) {
            const timer = timers.get(id)
            timers.delete(id)
            timer.fn()
        },
    }
}

test('a watch resolves true at the first value its test holds for and drops its timer', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    const seen = watch.until((value) => value.mode === 'drive', 3000)
    assert.deepEqual([...clock.timers.values()].map((timer) => timer.ms), [3000])
    watch.update({ mode: 'preview' })
    assert.equal(clock.timers.size, 1)
    watch.update({ mode: 'drive' })
    assert.equal(await seen, true)
    assert.equal(clock.timers.size, 0)
})

test('a watch resolves false when its time runs out and later values do not change it', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    let calls = 0
    const seen = watch.until(() => {
        calls++
        return false
    }, 500)
    watch.update({})
    clock.fire(1)
    assert.equal(await seen, false)
    watch.update({})
    assert.equal(calls, 1)
})

test('a watch whose test already holds for the last value resolves true without a timer', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    watch.update({ stopHeld: true })
    assert.equal(await watch.until((value) => value.stopHeld, 3000), true)
    assert.equal(clock.timers.size, 0)
})

test('each watch has its own test and time', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    const held = watch.until((value) => value.stopHeld === true, 3000)
    const drive = watch.until((value) => value.mode === 'drive', 1000)
    watch.update({ stopHeld: true, mode: 'preview' })
    assert.equal(await held, true)
    clock.fire(2)
    assert.equal(await drive, false)
})
