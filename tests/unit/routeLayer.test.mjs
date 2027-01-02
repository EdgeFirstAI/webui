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

test('remembered floor is marked on both sides of the place where a path turns back on itself', () => {
    const layer = createRouteLayer()
    layer.update(route([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 2, y: 0 }], { remembered: [false, true, false] }), 0)
    assert.deepEqual([...live(layer).geometry.attributes.remembered.array.slice(0, 12)], [0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0])
})

test('a new strip for the same plan is drawn without comparing the routes', () => {
    let reads = 0
    const counted = () => line(0, 500).map(({ x, y }) => ({ get x() { reads++; return x }, y }))
    const layer = createRouteLayer()
    layer.update(route(line(0.25, 500)), 0)
    const first = counted()
    layer.update(route(first, { remembered: [false] }), 1)
    const before = uniform(live(layer), 'pulseAt')
    const mesh = live(layer)
    const second = route(counted(), { remembered: [true] })
    reads = 0
    layer.update(second, 1)
    assert.ok(reads <= 2 * first.length, `${reads} reads for ${first.length} points`)
    assert.equal(drawn(layer).length, 1)
    assert.ok(live(layer) === mesh)
    assert.equal(uniform(mesh, 'pulseAt'), before)
    assert.equal(mesh.geometry.attributes.remembered.array[0], 1)
})

test('every route goes at once in a state that draws no path', () => {
    for (const state of ['no_goal', 'planning', 'at_target', 'goal_refused', 'goal_blocked', 'no_path', 'stale', 'no_data']) {
        const layer = createRouteLayer()
        layer.update(route(line(0, 10)), 0)
        layer.update(route(line(0, 10, 1)), 2)
        assert.equal(drawn(layer).length, 2)
        layer.update(route([], { plannerState: state }), 2.1)
        assert.equal(drawn(layer).length, 0, state)
        layer.update(route([], { plannerState: state }), 2.2)
        assert.equal(layer.drawing, false, state)
    }
})

const FRAME_S = 1 / 60

/** Update a layer at 60 frames a second with planAt(t) taken `rate` times a second; one record for each frame. */
function play(planAt, rate, seconds) {
    const layer = createRouteLayer()
    const frames = []
    let taken = -1
    let current = null
    for (let i = 0; i * FRAME_S < seconds; i++) {
        const t = i * FRAME_S
        const k = Math.floor(t * rate + 1e-9)
        if (k !== taken) {
            const plan = planAt(k / rate)
            current = route(plan.points ?? plan, plan.state)
            taken = k
        }
        layer.update(current, t)
        const mesh = layer.drawing ? live(layer) : null
        const length = mesh ? uniform(mesh, 'routeLength') : 0
        frames.push({ t, mesh, length, shown: mesh ? Math.min(uniform(mesh, 'shown'), length) : 0, replaced: new Map(drawn(layer).filter((m) => m !== mesh).map((m) => [m, uniform(m, 'gain')])) })
    }
    return frames
}

/** The longest time, in seconds, that a planned path is drawn short of its end without a break. */
function longestCut(frames) {
    let longest = 0
    let since = null
    for (const { t, length, shown } of frames) {
        if (shown >= length) since = null
        else longest = Math.max(longest, t - (since ??= t))
    }
    return longest
}

const swinging = (radPerS) => (t) => line(0, 5).map(({ x }) => ({ x: x * Math.cos(radPerS * t), y: x * Math.sin(radPerS * t) }))
const STREAMS = {
    'swinging at 0.5 rad/s, 5 plans a second': [swinging(0.5), 5],
    'swinging at 1 rad/s, 10 plans a second': [swinging(1), 10],
    'swinging at 0.5 rad/s, 10 plans a second': [swinging(0.5), 10],
    'growing at its far end while the robot drives, 3 plans a second': [
        (t) => ({ points: line(t, 4 + t), state: { plannerState: 'no_path', planIncomplete: true } }), 3,
    ],
    'driven to a fixed goal, 5 plans a second': [(t) => line(t, 10), 5],
}

for (const [name, [planAt, rate]] of Object.entries(STREAMS)) {
    test(`all of the path is shown from ${SWEEP_S} s after the first plan: ${name}`, () => {
        const frames = play(planAt, rate, 4)
        for (const { t, shown, length } of frames) {
            assert.ok(length > 0)
            if (t >= SWEEP_S + FRAME_S) assert.ok(shown >= length, `${shown} of ${length} m at ${t} s`)
        }
        for (let i = 1; i < frames.length; i++) {
            const [before, after] = [frames[i - 1], frames[i]]
            const passed = Math.max(0, before.length - after.length)
            assert.ok(after.shown >= Math.min(before.shown - passed, after.length) - 1e-6, `at ${after.t} s`)
        }
    })
}

test('no path is short of its end for longer than one sweep, however often its route changes', () => {
    for (const periodS of [0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 0.95, 1.2, 2]) {
        const switching = (t) => line(0, 6, Math.round(t / periodS) % 2)
        assert.ok(longestCut(play(switching, 1 / periodS, 6)) <= SWEEP_S + FRAME_S, `${periodS} s`)
    }
})

test('a path that comes and goes is whole within one sweep', () => {
    const blinking = (t) => (Math.round(t / 0.2) % 2 ? { points: [], state: { plannerState: 'planning' } } : line(0, 6))
    const frames = play(blinking, 5, 4).filter(({ t }) => t >= SWEEP_S + FRAME_S)
    assert.ok(frames.some(({ length }) => length > 0))
    for (const { shown, length } of frames) assert.ok(shown >= length)
})

test('a route after a settled one sweeps out from its start', () => {
    const layer = createRouteLayer()
    layer.update(route(line(0, 10)), 0)
    layer.update(route(line(0, 10, 1)), SWEEP_S + 0.1)
    assert.equal(uniform(live(layer), 'shown'), 0)
})

test('every replaced route fades to the end', () => {
    for (const [planAt, rate] of [STREAMS['swinging at 1 rad/s, 10 plans a second'], [(t) => line(0, 6, Math.round(t * 20) % 2), 20]]) {
        const frames = play(planAt, rate, 4)
        assert.ok(frames.some(({ replaced }) => replaced.size > 3))
        for (let i = 1; i < frames.length; i++) {
            for (const [mesh, gain] of frames[i - 1].replaced) {
                assert.ok(frames[i].replaced.has(mesh) || gain < 0.01, `left at ${gain}`)
            }
        }
    }
})

test('a short plan is as bright at its brightest as a long one', () => {
    for (const lengthM of [0.05, 0.2, 0.3, 0.5, 1, 10]) {
        const layer = createRouteLayer()
        layer.update(route([{ x: 0, y: 0 }, { x: lengthM, y: 0 }], { still: true }), 0)
        const u = live(layer).material.uniforms
        let bright = 0
        for (let i = 0; i <= 100; i++) {
            const along = lengthM * i / 100
            const ends = Math.min(1, along / u.fadeInM.value) * Math.min(1, (lengthM - along) / u.fadeOutM.value)
            if (ends > 0.99) bright++
        }
        assert.ok(bright >= 45, `${bright} % of ${lengthM} m is at full brightness`)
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
