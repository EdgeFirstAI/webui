// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceAlong, buildStrip, isNewRoute, samePoints, solidLength } from '../../src/js/routeStrip.js'
import { curveShift } from '../../src/js/ribbon.js'

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const line = (from, to, y = 0, step = 0.25) => {
    const out = []
    for (let x = from; x <= to + 1e-9; x += step) out.push({ x, y })
    return out
}
const vertex = (strip, i) => [...strip.positions.subarray(i * 3, i * 3 + 3)]

test('buildStrip puts a left and a right vertex at each point, half the width to each side', () => {
    const strip = buildStrip([{ x: 0, y: 0, z: 0.5 }, { x: 2, y: 0, z: 0.5 }], 0.5)
    assert.deepEqual([0, 1, 2, 3].map((i) => vertex(strip, i)), [[0, 0.25, 0.5], [0, -0.25, 0.5], [2, 0.25, 0.5], [2, -0.25, 0.5]])
    assert.deepEqual([...strip.side], [1, -1, 1, -1])
})

test('buildStrip keeps the width of each segment through a corner', () => {
    const strip = buildStrip([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }], 0.5)
    const [left, right] = [vertex(strip, 2), vertex(strip, 3)]
    close(left[0], 1.75)
    close(left[1], 0.25)
    close(right[0], 2.25)
    close(right[1], -0.25)
})

test('buildStrip keeps the corners of a sharp turn within the width of the path', () => {
    const { positions } = buildStrip([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 0.01 }], 0.5)
    for (let i = 0; i < 2; i++) assert.ok(Math.hypot(positions[6 + i * 3] - 2, positions[7 + i * 3]) <= 0.5 + 1e-6)
    const turn = buildStrip([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 0 }], 0.5)
    assert.ok(turn.positions.every(Number.isFinite))
})

test('buildStrip keeps each edge on one side of both segments where a path turns back on itself', () => {
    const strip = buildStrip([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 2, y: 0 }], 0.5)
    assert.deepEqual([0, 2, 4, 6].map((i) => vertex(strip, i)), [[0, 0.25, 0], [5, 0.25, 0], [5, -0.25, 0], [2, -0.25, 0]])
    assert.deepEqual([1, 3, 5, 7].map((i) => vertex(strip, i)), [[0, -0.25, 0], [5, -0.25, 0], [5, 0.25, 0], [2, 0.25, 0]])
    assert.deepEqual([...strip.along], [0, 0, 5, 5, 5, 5, 8, 8])
    assert.deepEqual([...strip.side], [1, -1, 1, -1, 1, -1, 1, -1])
    assert.deepEqual([...strip.point], [0, 1, 1, 2])
})

test('buildStrip names the point of each pair of vertices', () => {
    const strip = buildStrip([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 1 }], 0.3)
    assert.deepEqual([...strip.point], [0, 2, 3])
})

test('buildStrip measures along in metres from the start', () => {
    const { along } = buildStrip([{ x: 1, y: 1 }, { x: 4, y: 5 }, { x: 4, y: 7 }], 0.3)
    assert.deepEqual([...along], [0, 0, 5, 5, 7, 7])
})

test('buildStrip measures along on the plan when the points are moved from it', () => {
    const plan = [{ x: 0, y: 0 }, { x: 5, y: 0.5 }, { x: 10, y: 0 }]
    const strip = buildStrip(plan.map(curveShift(plan, 2, 0.5)), 0.3, plan)
    close(strip.along[2], Math.hypot(5, 0.5))
    close((strip.positions[7] + strip.positions[10]) / 2, 1)
})

test('buildStrip gives nothing for no points, one point and repeated points', () => {
    const p = { x: 1, y: 2 }
    for (const points of [[], [p], [p, { ...p }, { ...p }]]) {
        const { positions, side, along } = buildStrip(points, 0.3)
        assert.deepEqual([positions.length, side.length, along.length], [0, 0, 0])
    }
})

test('buildStrip leaves out points repeated within a path', () => {
    const strip = buildStrip([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }], 0.3)
    assert.deepEqual([...strip.along], [0, 0, 1, 1])
})

test('samePoints compares two paths point by point', () => {
    const plan = line(0, 2)
    assert.equal(samePoints(plan, line(0, 2)), true)
    assert.equal(samePoints(plan, line(0, 1.75)), false)
    assert.equal(samePoints(plan, line(0, 2, 0.01)), false)
    assert.equal(samePoints([], []), true)
})

test('a small change of the plan is not a new route', () => {
    const plan = line(0, 10)
    assert.equal(isNewRoute(plan, plan), false)
    assert.equal(isNewRoute(plan, plan.map((p) => ({ x: p.x, y: p.y + 0.1 }))), false)
    assert.equal(isNewRoute(plan, line(0.13, 9.9, 0, 0.4)), false)
})

test('a change of 0.3 m at one point is a new route', () => {
    const plan = line(0, 10)
    const next = plan.map((p, i) => (i === 20 ? { x: p.x, y: 0.3 } : p))
    assert.equal(isNewRoute(plan, next), true)
    assert.equal(isNewRoute(plan, next, 0.35), false)
})

test('a plan that goes on past the end of the one before it is a new route', () => {
    assert.equal(isNewRoute(line(0, 5), line(0, 6)), true)
    assert.equal(isNewRoute(line(0, 6), line(0, 5)), false)
})

test('a plan after none is a new route, and no plan is not', () => {
    assert.equal(isNewRoute([], line(0, 5)), true)
    assert.equal(isNewRoute(null, line(0, 5)), true)
    assert.equal(isNewRoute(line(0, 5), []), false)
    assert.equal(isNewRoute([], []), false)
})

test('advanceAlong is how far along the plan before it a plan starts', () => {
    const plan = line(0, 10)
    close(advanceAlong(plan, line(0.6, 10)), 0.6)
    close(advanceAlong(plan, line(0.6, 10, 0.05)), 0.6)
    close(advanceAlong(line(0.6, 10), plan), -0.6)
    assert.equal(advanceAlong(plan, plan), 0)
    assert.equal(advanceAlong([], plan), 0)
    assert.equal(advanceAlong(plan, []), 0)
})

test('solidLength is the length drawn solid in each planner state', () => {
    const at = (plannerState, planIncomplete = false) => solidLength({ plannerState, planIncomplete, clearLength: 3 })
    assert.equal(at('following'), Infinity)
    assert.equal(at('no_goal'), Infinity)
    assert.equal(at('no_path', true), Infinity)
    assert.equal(at('goal_blocked', true), Infinity)
    assert.equal(at('replanning'), 3)
    for (const state of ['planning', 'no_path', 'goal_blocked', 'goal_refused', 'at_target', 'stale', 'no_data']) assert.equal(at(state), null)
})
