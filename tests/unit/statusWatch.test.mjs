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

test('the test is put to the value read when the time has passed', async () => {
    const clock = manualTimers()
    let value = { mode: 'preview' }
    const watch = createStatusWatch(() => value, clock)
    const drive = watch.holdsAfter((read) => read.mode === 'drive', 3000)
    assert.deepEqual([...clock.timers.values()].map((timer) => timer.ms), [3000])
    value = { mode: 'drive' }
    clock.fire(1)
    assert.equal(await drive, true)
})

test('a value that passed the test before the time and not at it does not count', async () => {
    const clock = manualTimers()
    let value = { stopHeld: true }
    const watch = createStatusWatch(() => value, clock)
    const held = watch.holdsAfter((read) => read.stopHeld, 3000)
    value = { stopHeld: false }
    clock.fire(1)
    assert.equal(await held, false)
})

test('nothing is read or tested before the time has passed', async () => {
    const clock = manualTimers()
    let reads = 0
    let tests = 0
    const watch = createStatusWatch(() => {
        reads++
        return {}
    }, clock)
    const seen = watch.holdsAfter(() => {
        tests++
        return true
    }, 500)
    assert.deepEqual([reads, tests], [0, 0])
    clock.fire(1)
    assert.equal(await seen, true)
    assert.deepEqual([reads, tests], [1, 1])
})

test('each wait has its own test, time and read', async () => {
    const clock = manualTimers()
    let value = { stopHeld: false, mode: 'drive' }
    const watch = createStatusWatch(() => value, clock)
    const held = watch.holdsAfter((read) => read.stopHeld === true, 3000)
    const drive = watch.holdsAfter((read) => read.mode === 'drive', 1000)
    clock.fire(2)
    assert.equal(await drive, true)
    value = { stopHeld: true, mode: 'preview' }
    clock.fire(1)
    assert.equal(await held, true)
})
