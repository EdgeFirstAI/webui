// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createViewGestures } from '../../src/js/viewGestures.js'

function make() {
    const calls = []
    const gestures = createViewGestures({
        onOrbit: (dx, dy) => calls.push(['orbit', dx, dy]),
        onZoom: (factor) => calls.push(['zoom', factor]),
        onClick: (x, y) => calls.push(['click', x, y]),
    })
    const event = (x, y, id = 1, button = 0) => ({ pointerId: id, clientX: x, clientY: y, button })
    return { calls, gestures, event, named: (name) => calls.filter(([n]) => n === name) }
}

test('a press and release in place is a click', () => {
    const { calls, gestures, event } = make()
    gestures.down(event(100, 100))
    gestures.move(event(102, 101))
    gestures.up(event(102, 101))
    assert.deepEqual(calls, [['click', 102, 101]])
})

test('a drag orbits and is no click', () => {
    const { gestures, event, named } = make()
    gestures.down(event(100, 100))
    gestures.move(event(120, 100))
    gestures.move(event(130, 95))
    gestures.up(event(130, 95))
    assert.deepEqual(named('orbit'), [['orbit', 20, 0], ['orbit', 10, -5]])
    assert.equal(named('click').length, 0)
})

test('a drag that comes back to where it started is no click', () => {
    const { gestures, event, named } = make()
    gestures.down(event(100, 100))
    gestures.move(event(160, 100))
    gestures.move(event(100, 100))
    gestures.up(event(100, 100))
    assert.equal(named('click').length, 0)
})

test('a release far from the press is no click', () => {
    const { calls, gestures, event } = make()
    gestures.down(event(100, 100))
    gestures.up(event(200, 100))
    assert.deepEqual(calls, [])
})

test('two fingers zoom and neither release is a click', () => {
    const { gestures, event, named } = make()
    gestures.down(event(100, 100, 1))
    gestures.down(event(200, 100, 2))
    gestures.move(event(300, 100, 2))
    assert.deepEqual(named('zoom'), [['zoom', 0.5]])
    gestures.up(event(300, 100, 2))
    gestures.up(event(100, 100, 1))
    assert.equal(named('click').length, 0)
    assert.equal(named('orbit').length, 0)
})

test('a pinch is measured from where the first finger is, also after it moved a little', () => {
    const { gestures, event, named } = make()
    gestures.down(event(100, 100, 1))
    gestures.move(event(103, 100, 1))
    gestures.down(event(200, 100, 2))
    gestures.move(event(297, 100, 2))
    assert.deepEqual(named('zoom'), [['zoom', 0.5]])
})

test('the finger left after a pinch orbits without a jump', () => {
    const { gestures, event, named } = make()
    gestures.down(event(100, 100, 1))
    gestures.down(event(200, 100, 2))
    gestures.up(event(100, 100, 1))
    gestures.move(event(210, 100, 2))
    assert.deepEqual(named('orbit'), [['orbit', 10, 0]])
})

test('other buttons and cancelled presses do nothing', () => {
    const { calls, gestures, event } = make()
    assert.equal(gestures.down(event(100, 100, 1, 2)), false)
    gestures.up(event(100, 100, 1, 2))
    assert.equal(gestures.down(event(100, 100)), true)
    gestures.cancel(event(100, 100))
    gestures.up(event(100, 100))
    gestures.move(event(300, 300))
    assert.deepEqual(calls, [])
})

test('the wheel zooms in and out', () => {
    const { gestures, named } = make()
    gestures.wheel({ deltaY: -100, deltaMode: 0 })
    gestures.wheel({ deltaY: 100, deltaMode: 0 })
    gestures.wheel({ deltaY: 3, deltaMode: 1 })
    const [closer, farther, lines] = named('zoom').map(([, factor]) => factor)
    assert.ok(closer < 1 && farther > 1 && lines > 1)
    assert.ok(Math.abs(closer * farther - 1) < 1e-9)
})

test('a press during which the wheel turned is no click, and the next one is', () => {
    const { gestures, event, named } = make()
    gestures.down(event(100, 100))
    gestures.wheel({ deltaY: -100, deltaMode: 0 })
    gestures.up(event(100, 100))
    assert.equal(named('click').length, 0)
    assert.equal(named('zoom').length, 1)
    gestures.down(event(100, 100))
    gestures.up(event(100, 100))
    assert.equal(named('click').length, 1)
})

test('two fingers held still are no click, whichever is lifted first', () => {
    for (const order of [[1, 2], [2, 1]]) {
        const { gestures, event, named } = make()
        const at = { 1: event(100, 100, 1), 2: event(200, 100, 2) }
        gestures.down(at[1])
        gestures.down(at[2])
        for (const id of order) gestures.up(at[id])
        assert.equal(named('click').length, 0)
    }
})
