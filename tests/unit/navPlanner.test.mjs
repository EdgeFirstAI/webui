// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findPath, inflate, createPlanner } from '../../src/js/navPlanner.js'
import { gridFrame } from '../../src/js/mapGeometry.js'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const START = { x: 0.3, y: 0 }
const GOAL = { x: 3.5, y: 0 }

function makeGrid() {
    const info = {
        mapLoadTime: { sec: 0, nanosec: 0 },
        resolution: 0.1,
        width: 40,
        height: 40,
        origin: { position: { x: 0, y: -2, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    }
    const grid = {
        header: { stamp: { sec: 0, nanosec: 0 }, frameId: 'map' },
        info,
        data: new Int8Array(info.width * info.height),
    }
    const mark = (col0, row0, col1, row1, value = 100) => {
        for (let row = row0; row <= row1; row++) {
            for (let col = col0; col <= col1; col++) grid.data[row * info.width + col] = value
        }
    }
    return { grid, frame: gridFrame(info), mark }
}

function input(world, extra = {}) {
    return {
        grid: world.grid,
        frame: world.frame,
        remembered: null,
        planThroughRemembered: true,
        start: START,
        goal: GOAL,
        ...extra,
    }
}

function assertSpacing(path, maxM) {
    for (let i = 1; i < path.length; i++) {
        const d = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)
        assert.ok(d <= maxM + 1e-9, `points ${i - 1} and ${i} are ${d} m apart`)
    }
}

function assertClearOfOccupied(path, world, minM) {
    const { width, height } = world.frame
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            if (world.grid.data[row * width + col] !== 100) continue
            const c = world.frame.cellToPoint(col, row)
            for (const p of path) {
                const d = Math.hypot(p.x - c.x, p.y - c.y)
                assert.ok(d >= minM, `(${p.x}, ${p.y}) is ${d} m from an occupied cell`)
            }
        }
    }
}

test('a straight path on an empty grid', () => {
    const world = makeGrid()
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'valid')
    assert.equal(out.reason, '')
    assert.deepEqual(out.path[0], START)
    assert.deepEqual(out.path[out.path.length - 1], GOAL)
    for (const p of out.path) close(p.y, 0)
    assertSpacing(out.path, 0.25)
    close(out.clearLength, 3.2)
    assert.equal(out.corridor.length, 2 * out.path.length)
    for (const p of out.corridor) close(Math.abs(p.y), 0.3)
})

test('the path goes around a block', () => {
    const world = makeGrid()
    world.mark(18, 14, 21, 25)
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'valid')
    assert.ok(out.path.some((p) => Math.abs(p.y) > 0.6))
    assertSpacing(out.path, 0.25)
    assertClearOfOccupied(out.path, world, 0.3)
})

test('the detour around a block has at most 6 direction changes', () => {
    const world = makeGrid()
    world.mark(18, 14, 21, 25)
    const { path } = createPlanner({}).update(input(world))
    let turns = 0
    for (let i = 2; i < path.length; i++) {
        const [a, b, c] = [path[i - 2], path[i - 1], path[i]]
        if (Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) > 1e-9) turns++
    }
    assert.ok(turns <= 6, `${turns} direction changes`)
})

test('a shortcut passing an occupied cell at an angle keeps 0.3 m from it', () => {
    const world = makeGrid()
    world.mark(8, 19, 8, 19)
    const out = createPlanner({}).update(input(world, { goal: { x: 3.5, y: 1 } }))
    assert.equal(out.state, 'valid')
    assertClearOfOccupied(out.path, world, 0.3)
})

test('a wall across the grid gives no_path with a path to the point nearest the goal that can be reached', () => {
    const world = makeGrid()
    world.mark(20, 0, 21, 39)
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'no_path')
    assert.equal(out.reason, '')
    assert.deepEqual(out.path[0], START)
    const end = out.path[out.path.length - 1]
    close(end.x, 1.65)
    assert.ok(Math.abs(end.y) <= 0.1, `ends at y ${end.y}`)
    assertSpacing(out.path, 0.25)
    assertClearOfOccupied(out.path, world, 0.3)
    close(out.clearLength, pathLengthOf(out.path))
    assert.equal(out.corridor.length, 2 * out.path.length)
})

test('a start with no free cell beside it gives no_path with an empty path', () => {
    const world = makeGrid()
    world.mark(0, 14, 9, 26)
    const out = createPlanner({}).update(input(world))
    assert.deepEqual(out, { state: 'no_path', reason: '', path: [], corridor: [], clearLength: 0 })
})

test('a path that stops short is planned again on each update and reaches the goal once the way opens', () => {
    const world = makeGrid()
    world.mark(20, 0, 21, 39)
    const planner = createPlanner({})
    assert.equal(planner.update(input(world)).state, 'no_path')
    world.mark(20, 0, 21, 19, 0)
    const out = planner.update(input(world))
    assert.equal(out.state, 'valid')
    assert.deepEqual(out.path[out.path.length - 1], GOAL)
})

test('the path that stops short ends at the reachable point nearest the goal, not the nearest along the way there', () => {
    const world = makeGrid()
    world.mark(20, 0, 21, 39)
    const goal = { x: 3.5, y: 1.5 }
    const out = createPlanner({}).update(input(world, { goal }))
    assert.equal(out.state, 'no_path')
    const end = out.path[out.path.length - 1]
    close(end.x, 1.65)
    assert.ok(Math.abs(end.y - 1.5) <= 0.1, `ends at y ${end.y}`)
})

test('costs below 99 do not block, 99 and unknown do', () => {
    const world = makeGrid()
    world.mark(20, 0, 21, 39, 98)
    assert.equal(createPlanner({}).update(input(world)).state, 'valid')
    world.mark(20, 0, 21, 39, 99)
    assert.equal(createPlanner({}).update(input(world)).state, 'no_path')
    world.mark(20, 0, 21, 39, -1)
    assert.equal(createPlanner({}).update(input(world)).state, 'no_path')
})

function assertCostAtMost(path, world, maxCost) {
    for (const p of path) {
        const cell = world.frame.pointToCell(p.x, p.y)
        const cost = world.grid.data[cell.row * world.frame.width + cell.col]
        assert.ok(cost <= maxCost, `(${p.x}, ${p.y}) is on a cell of cost ${cost}`)
    }
}

test('the path goes around remembered floor when the way around is short', () => {
    const world = makeGrid()
    world.mark(12, 18, 27, 22, 50)
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'valid')
    assertSpacing(out.path, 0.25)
    assertCostAtMost(out.path, world, 0)
})

test('the path crosses remembered floor when the way around is long', () => {
    const world = makeGrid()
    world.mark(18, 5, 21, 35, 50)
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'valid')
    for (const p of out.path) close(p.y, 0)
})

test('the path crosses remembered floor where its cost is lowest', () => {
    const world = makeGrid()
    world.mark(14, 0, 25, 39, 80)
    world.mark(14, 24, 25, 27, 5)
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'valid')
    assertCostAtMost(out.path, world, 5)
})

test('a path on floor of one cost is as straight as on seen floor', () => {
    const world = makeGrid()
    world.mark(0, 0, 39, 39, 30)
    const out = createPlanner({}).update(input(world, { goal: { x: 3.5, y: 1 } }))
    assert.equal(out.state, 'valid')
    const first = out.path[0]
    const last = out.path[out.path.length - 1]
    for (const p of out.path) close((p.x - first.x) * (last.y - first.y) - (p.y - first.y) * (last.x - first.x), 0, 1e-6)
})

test('a kept plan does not change while it stays clear', () => {
    const world = makeGrid()
    world.mark(18, 14, 21, 25)
    const planner = createPlanner({})
    const first = planner.update(input(world))
    world.mark(18, 14, 21, 25, 0)
    const second = planner.update(input(world))
    assert.equal(first.state, 'valid')
    assert.equal(second.state, 'valid')
    assert.deepEqual(second.path, first.path)
    assert.deepEqual(second.corridor, first.corridor)
    close(second.clearLength, first.clearLength)
})

test('a kept plan is trimmed as the start advances along it', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    const first = planner.update(input(world))
    const start = { x: 1.3, y: 0.05 }
    const out = planner.update(input(world, { start }))
    assert.equal(out.state, 'valid')
    assert.deepEqual(out.path[0], start)
    assert.deepEqual(out.path[out.path.length - 1], GOAL)
    assert.deepEqual(out.path.slice(1), first.path.filter((p) => p.x > start.x))
    assertSpacing(out.path, 0.25)
    assert.ok(out.clearLength < first.clearLength)
    close(out.clearLength, 3.5 - 1.3, 0.01)
    assert.equal(out.corridor.length, 2 * out.path.length)
    assert.deepEqual(planner.update(input(world, { start })).path, out.path)
})

test('a start far from the kept plan gives a new plan', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    planner.update(input(world))
    const start = { x: 1.3, y: 1.5 }
    const out = planner.update(input(world, { start }))
    assert.equal(out.state, 'valid')
    assert.deepEqual(out.path[0], start)
    const dx = GOAL.x - start.x
    const dy = GOAL.y - start.y
    for (const p of out.path) close(((p.x - start.x) * dy - (p.y - start.y) * dx) / Math.hypot(dx, dy), 0, 1e-6)
})

test('a blocked plan reports replanning with the clear length, then a new plan', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    const first = planner.update(input(world))
    world.mark(20, 18, 21, 21)
    const second = planner.update(input(world))
    assert.equal(second.state, 'replanning')
    assert.equal(second.reason, '')
    assert.deepEqual(second.path, first.path)
    assert.deepEqual(second.corridor, first.corridor)
    const inflatedEdgeM = 1.7 - START.x
    assert.ok(second.clearLength > inflatedEdgeM - 0.25 && second.clearLength <= inflatedEdgeM, `${second.clearLength}`)
    const third = planner.update(input(world))
    assert.equal(third.state, 'valid')
    assert.notDeepEqual(third.path, first.path)
    assertClearOfOccupied(third.path, world, 0.3)
})

test('replanning returns the trimmed path when the start has moved', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    const first = planner.update(input(world))
    world.mark(20, 18, 21, 21)
    const start = { x: 1.05, y: 0 }
    const out = planner.update(input(world, { start }))
    assert.equal(out.state, 'replanning')
    assert.deepEqual(out.path[0], start)
    assert.deepEqual(out.path.slice(1), first.path.filter((p) => p.x > start.x))
    assert.equal(out.corridor.length, 2 * out.path.length)
    const inflatedEdgeM = 1.7 - start.x
    assert.ok(out.clearLength > inflatedEdgeM - 0.25 && out.clearLength <= inflatedEdgeM, `${out.clearLength}`)
})

test('a blocked plan with no way around gives no_path after replanning', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    planner.update(input(world))
    world.mark(20, 0, 21, 39)
    assert.equal(planner.update(input(world)).state, 'replanning')
    const out = planner.update(input(world))
    assert.equal(out.state, 'no_path')
    close(out.path[out.path.length - 1].x, 1.65)
    assertClearOfOccupied(out.path, world, 0.3)
})

test('goal on an occupied cell is goal_blocked with a path that stops as near it as the footprint allows', () => {
    const world = makeGrid()
    world.mark(35, 20, 35, 20)
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'goal_blocked')
    assert.deepEqual(out.path[0], START)
    const end = out.path[out.path.length - 1]
    const gap = Math.hypot(end.x - 3.55, end.y - 0.05)
    assert.ok(gap >= 0.3 && gap <= 0.45, `ends ${gap} m from the occupied cell`)
    assertClearOfOccupied(out.path, world, 0.3)
    world.mark(35, 20, 35, 20, -1)
    assert.equal(createPlanner({}).update(input(world)).state, 'goal_blocked')
})

test('goal on unknown floor is goal_blocked with a path to the edge of the known floor', () => {
    const world = makeGrid()
    world.mark(30, 0, 39, 39, -1)
    const out = createPlanner({}).update(input(world))
    assert.equal(out.state, 'goal_blocked')
    close(out.path[out.path.length - 1].x, 2.65)
})

test('goal outside the grid is refused', () => {
    const world = makeGrid()
    const out = createPlanner({}).update(input(world, { goal: { x: 5, y: 0 } }))
    assert.deepEqual(out, { state: 'goal_refused', reason: 'outside the map', path: [], corridor: [], clearLength: 0 })
})

test('goal too close is refused', () => {
    const world = makeGrid()
    const out = createPlanner({ minGoalDistanceM: 0.6 }).update(input(world, { goal: { x: 0.8, y: 0 } }))
    assert.deepEqual(out, { state: 'goal_refused', reason: 'too close', path: [], corridor: [], clearLength: 0 })
})

test('a refused goal stays refused until it changes', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    const near = { x: 0.8, y: 0 }
    assert.equal(planner.update(input(world, { goal: near })).reason, 'too close')
    const moved = planner.update(input(world, { goal: near, start: { x: 0, y: 0 } }))
    assert.deepEqual(moved, { state: 'goal_refused', reason: 'too close', path: [], corridor: [], clearLength: 0 })
    assert.equal(planner.update(input(world, { goal: null, start: { x: 0, y: 0 } })).state, 'no_goal')
    assert.equal(planner.update(input(world, { goal: near, start: { x: 0, y: 0 } })).state, 'valid')
    const outside = { x: 5, y: 0 }
    assert.equal(planner.update(input(world, { goal: outside })).reason, 'outside the map')
    assert.equal(planner.update(input(world, { goal: outside })).reason, 'outside the map')
    assert.equal(planner.update(input(world)).state, 'valid')
})

test('a start that reaches the goal keeps a valid plan', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    planner.update(input(world))
    for (const x of [1.3, 2.3, 3.2, 3.45]) {
        const start = { x, y: 0 }
        const out = planner.update(input(world, { start }))
        assert.equal(out.state, 'valid')
        assert.deepEqual(out.path[0], start)
        assert.deepEqual(out.path[out.path.length - 1], GOAL)
        close(out.clearLength, GOAL.x - x, 1e-9)
    }
})

test('mutating a returned path does not change the next output', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    const first = planner.update(input(world))
    const expected = structuredClone(first)
    first.path[0].x = 99
    first.path.push({ x: 1, y: 1 })
    first.corridor.length = 0
    assert.deepEqual(planner.update(input(world)), expected)
})

test('clearing the goal returns no_goal', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    assert.equal(planner.update(input(world)).state, 'valid')
    const out = planner.update(input(world, { goal: null }))
    assert.deepEqual(out, { state: 'no_goal', reason: '', path: [], corridor: [], clearLength: 0 })
})

test('a new goal is planned on the same update', () => {
    const world = makeGrid()
    const planner = createPlanner({})
    planner.update(input(world))
    const goal = { x: 3.5, y: 1 }
    const out = planner.update(input(world, { goal }))
    assert.equal(out.state, 'valid')
    assert.deepEqual(out.path[out.path.length - 1], goal)
})

test('remembered cells block only when the policy says so', () => {
    const world = makeGrid()
    const remembered = new Uint8Array(40 * 40)
    for (let row = 0; row < 40; row++) remembered[row * 40 + 20] = 1
    const blocked = createPlanner({}).update(input(world, { remembered, planThroughRemembered: false }))
    assert.equal(blocked.state, 'no_path')
    const through = createPlanner({}).update(input(world, { remembered, planThroughRemembered: true }))
    assert.equal(through.state, 'valid')
})

test('reset drops the current plan', () => {
    const world = makeGrid()
    world.mark(18, 14, 21, 25)
    const planner = createPlanner({})
    const detour = planner.update(input(world))
    world.mark(18, 14, 21, 25, 0)
    planner.reset()
    const out = planner.update(input(world))
    assert.equal(out.state, 'valid')
    assert.notDeepEqual(out.path, detour.path)
})

test('the start cell is free even when inflation covers it', () => {
    const world = makeGrid()
    world.mark(3, 23, 3, 23)
    const out = createPlanner({}).update(input(world, { start: { x: 0.35, y: 0.05 } }))
    assert.equal(out.state, 'valid')
})

test('inflation marks cells within the radius', () => {
    const blocked = new Uint8Array(7 * 7)
    blocked[3 * 7 + 3] = 1
    const out = inflate({ width: 7, height: 7, blocked }, 2)
    for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 7; col++) {
            const inside = (col - 3) ** 2 + (row - 3) ** 2 <= 4
            assert.equal(out[row * 7 + col], inside ? 1 : 0, `cell ${col}, ${row}`)
        }
    }
    assert.equal(blocked.reduce((a, b) => a + b, 0), 1)
})

test('a diagonal step does not pass between two blocked cells', () => {
    const blocked = Uint8Array.from([
        0, 0, 1,
        1, 0, 0,
        1, 1, 0,
    ])
    const grid = { width: 3, height: 3, blocked }
    assert.deepEqual(findPath(grid, { col: 0, row: 0 }, { col: 2, row: 2 }), [
        { col: 0, row: 0 }, { col: 1, row: 1 }, { col: 2, row: 2 },
    ])
    const pinched = { width: 2, height: 2, blocked: Uint8Array.from([0, 1, 1, 0]) }
    assert.equal(findPath(pinched, { col: 0, row: 0 }, { col: 1, row: 1 }), null)
})

test('with planningUpdates a new goal reports planning with an empty path first', () => {
    const world = makeGrid()
    const planner = createPlanner({ planningUpdates: 2 })
    for (let i = 0; i < 2; i++) {
        const out = planner.update(input(world))
        assert.equal(out.state, 'planning')
        assert.deepEqual(out.path, [])
        assert.deepEqual(out.corridor, [])
        assert.equal(out.clearLength, 0)
    }
    assert.equal(planner.update(input(world)).state, 'valid')
    assert.equal(planner.update(input(world)).state, 'valid')
    const moved = { x: 3, y: 1 }
    assert.equal(planner.update(input(world, { goal: moved })).state, 'planning')
    assert.equal(planner.update(input(world, { goal: moved })).state, 'planning')
    assert.equal(planner.update(input(world, { goal: moved })).state, 'valid')
})

test('a refused goal is not reported as planning', () => {
    const world = makeGrid()
    const out = createPlanner({ planningUpdates: 3 }).update(input(world, { goal: { x: 5, y: 0 } }))
    assert.equal(out.state, 'goal_refused')
})

test('with replanningUpdates a blocked plan reports replanning for that many more updates', () => {
    const world = makeGrid()
    const planner = createPlanner({ replanningUpdates: 2 })
    const first = planner.update(input(world))
    world.mark(20, 18, 21, 21)
    for (let i = 0; i < 3; i++) {
        const out = planner.update(input(world))
        assert.equal(out.state, 'replanning')
        assert.deepEqual(out.path, first.path)
        assert.ok(out.clearLength > 1 && out.clearLength < pathLengthOf(first.path), `${out.clearLength}`)
    }
    const next = planner.update(input(world))
    assert.equal(next.state, 'valid')
    assert.notDeepEqual(next.path, first.path)
})

test('a blockage that clears while replanning returns the kept plan as valid', () => {
    const world = makeGrid()
    const planner = createPlanner({ replanningUpdates: 3 })
    const first = planner.update(input(world))
    world.mark(20, 18, 21, 21)
    assert.equal(planner.update(input(world)).state, 'replanning')
    assert.equal(planner.update(input(world)).state, 'replanning')
    world.mark(20, 18, 21, 21, 0)
    const cleared = planner.update(input(world))
    assert.equal(cleared.state, 'valid')
    assert.deepEqual(cleared.path, first.path)
    world.mark(20, 18, 21, 21)
    for (let i = 0; i < 4; i++) assert.equal(planner.update(input(world)).state, 'replanning')
    assert.equal(planner.update(input(world)).state, 'valid')
})

test('with replanningUpdates a plan with no way around ends in no_path', () => {
    const world = makeGrid()
    const planner = createPlanner({ replanningUpdates: 2 })
    planner.update(input(world))
    world.mark(20, 0, 21, 39)
    for (let i = 0; i < 3; i++) assert.equal(planner.update(input(world)).state, 'replanning')
    const out = planner.update(input(world))
    assert.equal(out.state, 'no_path')
    close(out.path[out.path.length - 1].x, 1.65)
})

function pathLengthOf(points) {
    let total = 0
    for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    return total
}
