// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, STEP_MS } from '../../src/js/navWorld.js'
import { gridFrame } from '../../src/js/mapGeometry.js'
import { readGridLayer } from '../../src/js/navCodec.js'
import { DEFAULT_SCENE, sceneNames, sceneTitle, getScene } from '../../src/js/navScenes.js'

function run(name) {
    const scene = getScene(name)
    const world = createWorld(scene)
    const steps = []
    for (let i = 0; i < (scene.checkS * 1000) / STEP_MS; i++) steps.push(world.step())
    return { scene, steps }
}

const messages = (steps, key) => steps.flatMap((s) => s.filter((m) => m.key === key).map((m) => m.message))
const states = (steps) => messages(steps, 'planner/status').map((m) => m.state)
const seen = (steps) => new Set(states(steps))

function cellValue(grid, x, y) {
    const cell = gridFrame(grid.info).pointToCell(x, y)
    return grid.data[cell.row * grid.info.width + cell.col]
}

test('empty plans once and then has a plan and nothing else', () => {
    assert.deepEqual([...seen(run('empty').steps)], ['planning', 'following'])
})

test('crossing is planned around and replanned', () => {
    const found = seen(run('crossing').steps)
    assert.ok(found.has('following'))
    assert.ok(found.has('replanning'))
})

test('crossing reports replanning for at least half a second at a time', () => {
    const list = states(run('crossing').steps)
    const first = list.indexOf('replanning')
    assert.ok(first >= 0)
    const length = list.slice(first).findIndex((s) => s !== 'replanning')
    assert.ok(length * STEP_MS >= 500, `${length} updates`)
})

test('standing is planned around until the person leaves', () => {
    const { steps } = run('standing')
    assert.ok(seen(steps).has('following'))
    assert.equal(states(steps).at(-1), 'following')
})

test('standing person has left the plan by the end', () => {
    const scene = getScene('standing')
    const world = createWorld(scene)
    for (let i = 0; i < 85; i++) world.step()
    assert.ok(world.truth().discs[0].y < 0)
    for (let i = 85; i < (scene.checkS * 1000) / STEP_MS; i++) world.step()
    assert.ok(world.truth().discs[0].y <= -3 + 1e-9)
})

test('gap leaves a path between two people', () => {
    const { steps } = run('gap')
    assert.deepEqual([...seen(steps)], ['planning', 'following'])
})

test('closing leaves no path', () => {
    assert.ok(seen(run('closing').steps).has('no_path'))
})

test('parting has no path and then a valid one', () => {
    const list = states(run('parting').steps)
    const first = list.indexOf('no_path')
    assert.ok(first >= 0)
    assert.ok(list.indexOf('following', first) > first)
})

test('goal-blocked reports the goal as blocked', () => {
    assert.ok(seen(run('goal-blocked').steps).has('goal_blocked'))
})

test('stale stops publishing the planner at five seconds', () => {
    const { scene, steps } = run('stale')
    const stopAt = scene.events.find((e) => e.type === 'stopPlanner').atS * 1000 / STEP_MS - 1
    const planner = steps.map((s) => s.some((m) => m.key.startsWith('planner/')))
    assert.ok(planner.slice(0, stopAt).every(Boolean))
    assert.ok(planner.slice(stopAt).every((has) => !has))
})

test('replanning follows a box placed on the plan', () => {
    const list = states(run('replanning').steps)
    const first = list.indexOf('replanning')
    assert.ok(first >= 0)
    assert.ok(list.indexOf('following', first) > first)
})

test('shadow-crossing plans through cells that are no longer in view', () => {
    const { steps } = run('shadow-crossing')
    let layers = null
    let oldest = 0
    for (const step of steps) {
        const l = step.find((m) => m.key === 'costmap/layers')
        if (l) layers = l.message
        const plan = step.find((m) => m.key === 'planner/plan')?.message
        const grid = step.find((m) => m.key === 'costmap/costmap')?.message
        if (!layers || !plan) continue
        const ages = readGridLayer(layers, 'age')
        const frame = gridFrame(grid.info)
        for (const { pose } of plan.poses) {
            const { position } = pose
            const cell = frame.pointToCell(position.x, position.y)
            oldest = Math.max(oldest, ages[cell.row * grid.info.width + cell.col])
        }
    }
    assert.ok(oldest > 0.15, `oldest plan point age ${oldest}`)
})

test('shadow-goal blocks the goal once the person hides it', () => {
    assert.ok(seen(run('shadow-goal').steps).has('goal_blocked'))
})

test('robot moves in odom and uncovers the cells behind the box', () => {
    const { scene, steps } = run('robot')
    assert.equal(scene.gridFrameId, 'odom')
    const links = messages(steps, 'tf')
    assert.ok(links.some((t) => t.header.frameId === 'odom' && t.childFrameId === 'base_link'))
    const grids = messages(steps, 'costmap/costmap')
    assert.equal(cellValue(grids[0], 6, 1.3), -1)
    assert.notEqual(cellValue(grids.at(-1), 6, 1.3), -1)
})

test('geometry publishes its own grid', () => {
    const { steps } = run('geometry')
    const { info } = messages(steps, 'costmap/costmap')[0]
    assert.equal(info.width, 300)
    assert.equal(info.height, 200)
    assert.equal(info.resolution, 0.05)
    assert.deepEqual(info.origin.position, { x: -3, y: -5, z: 0 })
})

test('distorted carries lens distortion', () => {
    const [info] = messages(run('distorted').steps, 'camera/info')
    assert.ok(Array.from(info.d).some((v) => v !== 0))
})

test('an unknown name gives the default scene', () => {
    assert.deepEqual(getScene('nonsense'), getScene(DEFAULT_SCENE))
    assert.equal(sceneTitle('nonsense'), sceneTitle(DEFAULT_SCENE))
})

test('every scene has a title, a bounded check time and a loop time after it', () => {
    for (const name of sceneNames()) {
        assert.ok(sceneTitle(name).length > 0, name)
        const { checkS, loopS } = getScene(name)
        assert.ok(checkS > 0 && checkS <= 15, name)
        assert.ok(loopS >= checkS + 3, name)
    }
})

test('scenes carry the shared defaults', () => {
    const scene = getScene('empty')
    assert.deepEqual(scene.grid, { resolution: 0.1, width: 200, height: 200, originX: -2, originY: -10 })
    assert.equal(scene.gridFrameId, 'base_footprint')
    assert.deepEqual(scene.policy, { memory: 'hold', holdS: 5, planThroughRemembered: true })
    assert.deepEqual(scene.goal, { x: 10, y: 0 })
    assert.deepEqual(scene.sensor, { fovRad: (120 * Math.PI) / 180, rangeM: 18 })
    assert.deepEqual(scene.camera, {
        width: 1920, height: 1080, fx: 1000, fy: 1000, cx: 960, cy: 540,
        heightM: 1.5, pitchRad: (15 * Math.PI) / 180, d: [0, 0, 0, 0, 0],
    })
})

test('getScene returns a new scene each time', () => {
    getScene('empty').grid.width = 1
    assert.equal(getScene('empty').grid.width, 200)
})

test('turning drives the robot round a corner in odom', () => {
    const { scene, steps } = run('turning')
    assert.equal(scene.gridFrameId, 'odom')
    const yaws = messages(steps, 'costmap/pose').map((p) => 2 * Math.atan2(p.pose.orientation.z, p.pose.orientation.w))
    assert.ok(yaws.some((yaw) => Math.abs(yaw) < 1e-9))
    assert.ok(yaws.some((yaw) => Math.abs(yaw - Math.PI / 2) < 1e-9))
})

test('missed has a person without labels for a second at a time', () => {
    const { steps } = run('missed')
    const labelled = messages(steps, 'costmap/obstacles').map(({ points }) => points.some((p) => p.vision_class === 0))
    assert.deepEqual([2, 3.5, 5, 6.5, 7.5].map((s) => labelled[(s * 1000) / STEP_MS - 1]), [true, false, true, false, true])
})

for (const name of ['chair', 'wall']) {
    test(`${name} has a person and something without a label`, () => {
        const classes = messages(run(name).steps, 'costmap/obstacles').at(-1).points.map((p) => p.vision_class)
        assert.ok(classes.includes(0))
        assert.ok(classes.filter((c) => c === 255).length > classes.filter((c) => c === 0).length * 0.1)
    })
}

test('pair has two people 0.6 m apart', () => {
    const [a, b] = getScene('pair').people.map((p) => p.waypoints[0])
    assert.ok(Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - 0.6) < 1e-9)
})

for (const name of ['room', 'room-person', 'odometry-jump']) {
    test(`${name} has walls around the robot, in odometry`, () => {
        const scene = getScene(name)
        assert.equal(scene.gridFrameId, 'odom')
        assert.equal(scene.walls.length, 4)
        assert.ok(scene.walls.every(({ colors }) => colors.length > 1))
        assert.ok(seen(run(name).steps).has('following'))
    })
}

test('the odometry jumps by more than a drive could', () => {
    const { steps } = run('odometry-jump')
    const places = messages(steps, 'costmap/pose').map(({ pose }) => pose.position)
    const leaps = places.slice(1).filter((p, i) => Math.hypot(p.x - places[i].x, p.y - places[i].y) > 1)
    assert.equal(leaps.length, 1)
})
