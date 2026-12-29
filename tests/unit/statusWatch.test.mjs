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
        fire(id) {
            const timer = timers.get(id)
            timers.delete(id)
            timer.fn()
        },
    }
}

test('the test is put to the last value given when the time has passed', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    watch.update({ mode: 'preview' })
    const drive = watch.holdsAfter((value) => value.mode === 'drive', 3000)
    assert.deepEqual([...clock.timers.values()].map((timer) => timer.ms), [3000])
    watch.update({ mode: 'preview' })
    watch.update({ mode: 'drive' })
    clock.fire(1)
    assert.equal(await drive, true)
})

test('a value that passed the test before the time and not at it does not count', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    watch.update({ stopHeld: true })
    const held = watch.holdsAfter((value) => value.stopHeld, 3000)
    watch.update({ stopHeld: true })
    watch.update({ stopHeld: false })
    clock.fire(1)
    assert.equal(await held, false)
})

test('the test is not put to anything before the time has passed', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    let calls = 0
    const seen = watch.holdsAfter(() => {
        calls++
        return true
    }, 500)
    watch.update({})
    watch.update({})
    assert.equal(calls, 0)
    clock.fire(1)
    assert.equal(await seen, true)
    assert.equal(calls, 1)
})

test('without a value the answer is false and the test is not called', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    const seen = watch.holdsAfter(() => assert.fail('called'), 500)
    clock.fire(1)
    assert.equal(await seen, false)
})

test('each wait has its own test and time', async () => {
    const clock = manualTimers()
    const watch = createStatusWatch(clock)
    const held = watch.holdsAfter((value) => value.stopHeld === true, 3000)
    const drive = watch.holdsAfter((value) => value.mode === 'drive', 1000)
    watch.update({ stopHeld: false, mode: 'drive' })
    clock.fire(2)
    assert.equal(await drive, true)
    watch.update({ stopHeld: true, mode: 'preview' })
    clock.fire(1)
    assert.equal(await held, true)
})
