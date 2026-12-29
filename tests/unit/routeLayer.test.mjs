// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRouteLayer, FADE_S, PULSE_SPACING_M, PULSE_SPEED_MPS, SWEEP_S } from '../../src/js/routeLayer.js'
import { buildStrip } from '../../src/js/routeStrip.js'

const close = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const line = (from, to, y = 0) => {
    const out = []
    for (let x = from; x <= to + 1e-9; x += 0.25) out.push({ x, y })
    return out
}
const FOLLOWING = { plannerState: 'following', planIncomplete: false, clearLength: 0 }
const route = (points, extra = {}) => ({ points, strip: buildStrip(points, 0.3), ...FOLLOWING, ...extra })
const drawn = (layer) => layer.object.children.filter((mesh) => mesh.visible)
const uniform = (mesh, name) => mesh.material.uniforms[name].value
/** The newest route's mesh. */
const live = (layer) => drawn(layer).sort((a, b) => b.renderOrder - a.renderOrder)[0]
const wrap = (metres) => ((metres % PULSE_SPACING_M) + PULSE_SPACING_M) % PULSE_SPACING_M
/** Shortest distance between two places on a pattern that repeats every PULSE_SPACING_M. */
const apart = (a, b) => Math.min(wrap(a - b), wrap(b - a))

test('a route is drawn with a strip as wide as its glow', () => {
    const layer = createRouteLayer()
    layer.update(route([{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }]), 10)
    assert.equal(drawn(layer).length, 1)
    const { position, side, along } = live(layer).geometry.attributes
    assert.deepEqual([...side.array.slice(0, 6)], [1, 0, -1, 1, 0, -1])
    assert.deepEqual([...along.array.slice(0, 6)], [0, 0, 0, 4, 4, 4])
    assert.ok(position.array[1] > 0.15)
    close(position.array[1], -position.array[7])
    assert.equal(live(layer).geometry.drawRange.count, 12)
})

test('nothing is drawn, and no error raised, for an empty plan, a single point and repeated points', () => {
    const p = { x: 1, y: 1 }
    for (const points of [[], [p], [p, { ...p }, { ...p }]]) {
        const layer = createRouteLayer()
        layer.update(route(points), 1)
        layer.update(route(points), 2)
        assert.equal(drawn(layer).length, 0)
        assert.equal(layer.drawing, false)
    }
})

test('pulses move toward the goal', () => {
    const layer = createRouteLayer()
    const following = route(line(0, 10))
    layer.update(following, 5)
    const before = uniform(live(layer), 'pulseAt')
    layer.update(following, 5.1)
    close(wrap(uniform(live(layer), 'pulseAt') - before), PULSE_SPEED_MPS * 0.1)
})

test('pulses stay where they are on the floor when a similar plan starts farther along', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 10)), 5)
    let floor = uniform(live(layer), 'pulseAt')
    for (const start of [0.4, 0.9, 2.5]) {
        layer.update(route(line(start, 10)), 5)
        assert.equal(drawn(layer).length, 1)
        assert.ok(apart(start + uniform(live(layer), 'pulseAt'), floor) < 1e-5)
        floor = start + uniform(live(layer), 'pulseAt')
    }
})

test('a small change updates the strip in place without sweeping again', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 10)), 0)
    layer.update(route(line(0, 10)), SWEEP_S)
    const mesh = live(layer)
    layer.update(route(line(0, 10, 0.1)), SWEEP_S + 0.1)
    assert.deepEqual(drawn(layer), [mesh])
    assert.ok(uniform(mesh, 'shown') > 10)
    close(mesh.geometry.attributes.position.array[4], 0.1)
})

test('a new route sweeps out from its start while the old one fades', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 10)), 0)
    layer.update(route(line(0, 10)), 5)
    const old = live(layer)
    const next = route(line(0, 10, 1))
    layer.update(next, 5)
    assert.equal(drawn(layer).length, 2)
    assert.notEqual(live(layer), old)
    assert.equal(uniform(live(layer), 'shown'), 0)
    layer.update(next, 5 + SWEEP_S / 2)
    const half = uniform(live(layer), 'shown')
    assert.ok(half > 0 && half < 10)
    assert.ok(uniform(old, 'gain') < 1)
    assert.equal(uniform(old, 'pulses'), 0)
    layer.update(next, 5 + SWEEP_S)
    assert.ok(uniform(live(layer), 'shown') > 10)
    layer.update(next, 5.01 + FADE_S)
    assert.equal(drawn(layer).length, 1)
})

test('several new routes in a row leave the newest drawn', () => {
    const layer = createRouteLayer()
    for (let i = 0; i < 8; i++) layer.update(route(line(0, 10, i)), i * 0.05)
    close(live(layer).geometry.attributes.position.array[4], 7)
    assert.equal(uniform(live(layer), 'gain'), 1)
})

test('pulses run only while the planner is following', () => {
    const layer = createRouteLayer()
    const points = line(0, 10)
    const cases = [
        [{ plannerState: 'following' }, 1],
        [{ plannerState: 'no_goal' }, 0],
        [{ plannerState: 'replanning', clearLength: 4 }, 0],
        [{ plannerState: 'no_path', planIncomplete: true }, 0],
        [{ plannerState: 'goal_blocked', planIncomplete: true }, 0],
    ]
    for (const [state, pulses] of cases) {
        layer.update(route(points, state), 3)
        assert.equal(uniform(live(layer), 'pulses'), pulses)
    }
})

test('a replanning route is solid up to its clear length', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 10)), 3)
    assert.ok(uniform(live(layer), 'solid') > 10)
    layer.update(route(line(0, 10), { plannerState: 'replanning', clearLength: 4 }), 3)
    assert.equal(uniform(live(layer), 'solid'), 4)
})

test('remembered floor is marked at the points that are on it', () => {
    const layer = createRouteLayer()
    layer.update(route([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], { remembered: [false, true, true] }), 0)
    assert.deepEqual([...live(layer).geometry.attributes.remembered.array.slice(0, 9)], [0, 0, 0, 1, 1, 1, 1, 1, 1])
})

test('a route that ends fades, and one whose data is stale is gone at once', () => {
    for (const [state, left] of [['at_target', 1], ['stale', 0], ['no_data', 0]]) {
        const layer = createRouteLayer()
        layer.update(route(line(0, 10)), 0)
        layer.update(route([], { plannerState: state }), 2)
        layer.update(route([], { plannerState: state }), 2.5)
        assert.equal(drawn(layer).length, left)
    }
})

test('a still route is drawn whole, without pulses and without the one before it', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 10), { still: true }), 0)
    assert.ok(uniform(live(layer), 'shown') > 10)
    assert.equal(uniform(live(layer), 'pulses'), 0)
    layer.update(route(line(0, 10, 2), { still: true }), 1)
    assert.equal(drawn(layer).length, 1)
    assert.ok(uniform(live(layer), 'shown') > 10)
})

test('reset removes every route, and the next plan is a new one', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 10)), 0)
    layer.reset()
    assert.equal(drawn(layer).length, 0)
    layer.update(route(line(0, 10)), 5)
    assert.equal(uniform(live(layer), 'shown'), 0)
})

test('a plan of any length fits', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 2)), 0)
    layer.update(route(line(0, 500)), 1)
    const { geometry } = live(layer)
    assert.equal(geometry.drawRange.count, 2000 * 12)
    assert.equal(Math.max(...geometry.index.array), 2001 * 3 - 1)
    close(geometry.attributes.along.array[2000 * 3], 500)
})
