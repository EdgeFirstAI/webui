// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerText, circlePoints, CURVE_ADDED_MAX_M, CURVE_GAIN, drawPath, imageFit, RIBBON_WIDTH_M } from '../../src/js/pathView.js'
import { paintMockBackground } from '../../src/js/mockBackground.js'
import { createFrameTree } from '../../src/js/frameTree.js'
import { gridFrame } from '../../src/js/mapGeometry.js'
import { projectToImage } from '../../src/js/projection.js'

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

const PITCH_RAD = (15 * Math.PI) / 180
const HEIGHT_M = 1.5
const LEVEL_OPTICAL = { x: -0.5, y: 0.5, z: -0.5, w: 0.5 }
const IDENTITY_Q = { x: 0, y: 0, z: 0, w: 1 }
const K = { fx: 1000, fy: 1000, cx: 960, cy: 540 }
const CAMERA = { k: K, width: 1920, height: 1080, frameId: 'camera_optical', distorted: false }
const SETTINGS = { layers: { plan: true, goal: true, corridor: false, points: false }, footprintWidthM: 0.6 }
const COLORS = {
    plan: 'plan', corridor: 'corridor', goal: 'goal', person: 'person', other: 'other', text: 'text',
    letterbox: 'letterbox', sky: 'sky', ground: 'ground', floorLine: 'floorLine', edge: 'edge',
}

function multiplyQuaternions(a, b) {
    return {
        x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
        y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
        z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
        w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    }
}

function pitchedFrames() {
    const frames = createFrameTree()
    frames.set('base_footprint', 'base_link', { x: 0, y: 0, z: HEIGHT_M }, IDENTITY_Q)
    const pitch = { x: 0, y: Math.sin(PITCH_RAD / 2), z: 0, w: Math.cos(PITCH_RAD / 2) }
    frames.set('base_link', 'camera_optical', { x: 0, y: 0, z: 0 }, multiplyQuaternions(pitch, LEVEL_OPTICAL))
    return frames
}

function viewModel(extra = {}) {
    return {
        camera: CAMERA,
        grid: { header: { frameId: 'base_footprint' } },
        frames: pitchedFrames(),
        gridInfoFrame: null,
        age: null,
        plan: [],
        corridor: [],
        goal: null,
        points: [],
        labels: [],
        plannerState: 'following',
        clearLength: 0,
        ...extra,
    }
}

function recorder() {
    const calls = []
    const ctx = new Proxy({}, {
        get: (target, prop) => (prop in target ? target[prop] : (...args) => calls.push({ op: prop, args, fillStyle: target.fillStyle })),
        set: (target, prop, value) => {
            target[prop] = value
            return true
        },
    })
    return { ctx, calls }
}

function fills(calls) {
    const out = []
    let polygons = []
    for (const { op, args, fillStyle } of calls) {
        if (op === 'beginPath') polygons = []
        else if (op === 'moveTo') polygons.push([{ x: args[0], y: args[1] }])
        else if (op === 'lineTo') polygons.at(-1).push({ x: args[0], y: args[1] })
        else if (op === 'fill') out.push({ fillStyle, polygons })
    }
    return out
}

const SIZE = { widthPx: 1920, heightPx: 1080 }

test('bannerText gives the text of each planner state', () => {
    const cases = {
        no_goal: 'No goal',
        planning: 'Planning',
        replanning: 'Replanning',
        no_path: 'No path',
        goal_blocked: 'Goal blocked',
        stale: 'Stale',
        no_data: 'No data',
    }
    for (const [plannerState, text] of Object.entries(cases)) assert.equal(bannerText({ plannerState }), text)
    assert.equal(bannerText({ plannerState: 'goal_refused' }), 'Goal refused')
    assert.equal(bannerText({ plannerState: 'at_target' }), 'At target')
    assert.equal(bannerText({ plannerState: 'following' }), null)
    assert.equal(bannerText({ plannerState: 'unknown' }), null)
    assert.equal(bannerText({ plannerState: 'something_else' }), null)
})

test('imageFit letterboxes a canvas taller than the image', () => {
    const fit = imageFit({ widthPx: 960, heightPx: 1000 }, 1920, 1080)
    close(fit.scale, 0.5)
    close(fit.x, 0)
    close(fit.width, 960)
    close(fit.height, 540)
    close(fit.y, 230)
})

test('imageFit pillarboxes a canvas wider than the image', () => {
    const fit = imageFit({ widthPx: 2000, heightPx: 540 }, 1920, 1080)
    close(fit.scale, 0.5)
    close(fit.y, 0)
    close(fit.width, 960)
    close(fit.x, 520)
})

test('imageFit toImage inverts toCanvas', () => {
    const fit = imageFit({ widthPx: 1234, heightPx: 567 }, 1920, 1080)
    const c = fit.toCanvas({ u: 321.5, v: 987.25 })
    const p = fit.toImage(c.x, c.y)
    close(p.u, 321.5)
    close(p.v, 987.25)
})

test('circlePoints lie on the circle at the given height', () => {
    const points = circlePoints({ x: 2, y: -1 }, 0.5, 1.2)
    assert.ok(points.length >= 16)
    for (const p of points) {
        close(Math.hypot(p.x - 2, p.y + 1), 0.5)
        assert.equal(p.z, 1.2)
    }
})

test('drawPath returns null without a camera, a grid or a connected camera frame', () => {
    const { ctx } = recorder()
    assert.equal(drawPath(ctx, SIZE, viewModel({ camera: null }), SETTINGS, COLORS), null)
    assert.equal(drawPath(ctx, SIZE, viewModel({ grid: null }), SETTINGS, COLORS), null)
    assert.equal(drawPath(ctx, SIZE, viewModel({ frames: createFrameTree() }), SETTINGS, COLORS), null)
})

test('drawPath with an empty plan returns floorAt and fills nothing', () => {
    const { ctx, calls } = recorder()
    const view = drawPath(ctx, SIZE, viewModel(), SETTINGS, COLORS)
    assert.equal(typeof view.floorAt, 'function')
    assert.equal(fills(calls).length, 0)
})

test('floorAt maps the image centre to the floor ahead at the camera pitch', () => {
    const view = drawPath(recorder().ctx, SIZE, viewModel(), SETTINGS, COLORS)
    const p = view.floorAt(960, 540)
    close(p.x, HEIGHT_M / Math.tan(PITCH_RAD))
    close(p.y, 0)
})

test('floorAt inverts the projection of a floor point through the image fit', () => {
    const size = { widthPx: 1000, heightPx: 900 }
    const vm = viewModel()
    const view = drawPath(recorder().ctx, size, vm, SETTINGS, COLORS)
    const fit = imageFit(size, CAMERA.width, CAMERA.height)
    const m = vm.frames.matrix('camera_optical', 'base_footprint')
    for (const floor of [{ x: 4, y: 0.7 }, { x: 9, y: -2.5 }, { x: 3, y: 1.1 }]) {
        const c = fit.toCanvas(projectToImage(m, K, floor.x, floor.y, 0))
        const back = view.floorAt(c.x, c.y)
        close(back.x, floor.x)
        close(back.y, floor.y)
    }
})

function levelFrames() {
    const frames = createFrameTree()
    const pitch = { x: 0, y: Math.sin(PITCH_RAD / 2), z: 0, w: Math.cos(PITCH_RAD / 2) }
    frames.set('odom', 'base_link', { x: 0, y: 0, z: 0 }, IDENTITY_Q)
    frames.set('base_link', 'camera_optical', { x: 0, y: 0, z: 0 }, multiplyQuaternions(pitch, LEVEL_OPTICAL))
    return frames
}

const belowOrigin = (extra = {}) => viewModel({ grid: { header: { frameId: 'odom' } }, frames: levelFrames(), floorZ: -HEIGHT_M, ...extra })

test('the plan, corridor and goal are drawn on a floor below the frame\'s origin', () => {
    const settings = { ...SETTINGS, layers: { plan: true, goal: true, corridor: true, points: false } }
    const scene = { plan: PLAN, goal: GOAL, corridor: [{ x: 2, y: -0.5 }, { x: 8, y: -0.5 }, { x: 8, y: 0.5 }, { x: 2, y: 0.5 }] }
    const drawn = (vm) => {
        const { ctx, calls } = recorder()
        drawPath(ctx, SIZE, vm, settings, COLORS)
        return calls.filter((c) => c.op === 'moveTo' || c.op === 'lineTo').map((c) => c.args)
    }
    const expected = drawn(viewModel(scene))
    const actual = drawn(belowOrigin(scene))
    assert.ok(expected.length > 40)
    assert.equal(actual.length, expected.length)
    expected.forEach((p, i) => {
        close(actual[i][0], p[0])
        close(actual[i][1], p[1])
    })
})

test('floorAt meets a floor below the frame\'s origin', () => {
    const view = drawPath(recorder().ctx, SIZE, belowOrigin(), SETTINGS, COLORS)
    const p = view.floorAt(960, 540)
    close(p.x, HEIGHT_M / Math.tan(PITCH_RAD))
    close(p.y, 0)
})

test('floorAt is null above the horizon and outside the image', () => {
    const size = { widthPx: 1000, heightPx: 900 }
    const view = drawPath(recorder().ctx, size, viewModel(), SETTINGS, COLORS)
    const fit = imageFit(size, CAMERA.width, CAMERA.height)
    const top = fit.toCanvas({ u: 960, v: 1 })
    assert.equal(view.floorAt(top.x, top.y), null)
    assert.equal(view.floorAt(500, fit.y - 10), null)
    assert.equal(view.floorAt(500, fit.y + fit.height + 10), null)
})

test('ribbon runs on seen and remembered cells share the mitred edge at a bend', () => {
    const info = {
        resolution: 0.1, width: 200, height: 200,
        origin: { position: { x: -2, y: -10, z: 0 }, orientation: IDENTITY_Q },
    }
    const frame = gridFrame(info)
    const age = new Float32Array(info.width * info.height)
    for (let row = 0; row < info.height; row++) {
        for (let col = 0; col < info.width; col++) age[row * info.width + col] = frame.cellToPoint(col, row).x > 5.5 ? 1 : 0
    }
    const plan = [{ x: 2, y: 0 }, { x: 5, y: 0 }, { x: 7, y: 1.5 }]
    const { ctx, calls } = recorder()
    drawPath(ctx, SIZE, viewModel({ plan, gridInfoFrame: frame, age }), SETTINGS, COLORS)
    const ribbon = fills(calls).filter((f) => f.fillStyle === 'plan')
    assert.equal(ribbon.length, 2)
    const [seen] = ribbon[0].polygons
    const [remembered] = ribbon[1].polygons
    close(seen[1].x, remembered[0].x)
    close(seen[1].y, remembered[0].y)
    close(seen[2].x, remembered[3].x)
    close(seen[2].y, remembered[3].y)
    assert.ok(calls.some((c) => c.op === 'setLineDash' && c.args[0].length > 0))
})

const PLAN = [{ x: 2, y: 0 }, { x: 5, y: 0 }, { x: 8, y: 1 }]
const GOAL = { x: 8, y: 1, yaw: 0 }

test('drawPath draws the ribbon and the goal while their layers are on', () => {
    const { ctx, calls } = recorder()
    drawPath(ctx, SIZE, viewModel({ plan: PLAN, goal: GOAL }), SETTINGS, COLORS)
    const styles = fills(calls).map((f) => f.fillStyle)
    assert.ok(styles.includes('plan'))
    assert.ok(styles.includes('goal'))
})

test('drawPath skips the ribbon when the plan layer is off', () => {
    const { ctx, calls } = recorder()
    const settings = { ...SETTINGS, layers: { ...SETTINGS.layers, plan: false } }
    drawPath(ctx, SIZE, viewModel({ plan: PLAN, goal: GOAL }), settings, COLORS)
    const styles = fills(calls).map((f) => f.fillStyle)
    assert.ok(!styles.includes('plan'))
    assert.ok(styles.includes('goal'))
})

test('drawPath leaves out only the ribbon when its ribbon setting is off', () => {
    const frame = gridFrame({ resolution: 0.5, width: 40, height: 40, origin: { position: { x: -10, y: -10, z: 0 }, orientation: IDENTITY_Q } })
    const vm = viewModel({
        plan: PLAN, goal: GOAL, gridInfoFrame: frame, age: new Float32Array(1600).fill(1),
        corridor: [{ x: 2, y: -0.5 }, { x: 8, y: -0.5 }, { x: 8, y: 0.5 }, { x: 2, y: 0.5 }],
        points: [{ x: 4, y: 1, z: 0.5, classId: 0 }],
        labels: ['person'],
    })
    const drawn = (settings) => {
        const { ctx, calls } = recorder()
        const view = drawPath(ctx, SIZE, vm, settings, COLORS)
        assert.equal(typeof view.floorAt, 'function')
        return calls
    }
    const everything = { plan: true, goal: true, corridor: true, points: true }
    const without = drawn({ layers: everything, ribbon: false })
    assert.deepEqual(without, drawn({ layers: { ...everything, plan: false } }))
    assert.ok(drawn({ layers: everything, ribbon: true }).length > without.length)
    assert.deepEqual(drawn({ layers: everything, ribbon: true }), drawn({ layers: everything }))
    assert.deepEqual(fills(without).map((f) => f.fillStyle), ['goal'])
    assert.equal(without.filter((c) => c.op === 'fillRect').length, 1)
})

test('drawPath skips the goal marker when the goal layer is off', () => {
    const { ctx, calls } = recorder()
    const settings = { ...SETTINGS, layers: { ...SETTINGS.layers, goal: false } }
    drawPath(ctx, SIZE, viewModel({ plan: PLAN, goal: GOAL }), settings, COLORS)
    const styles = fills(calls).map((f) => f.fillStyle)
    assert.ok(styles.includes('plan'))
    assert.ok(!styles.includes('goal'))
})

test('paintMockBackground draws the farthest disc first', () => {
    const { ctx, calls } = recorder()
    const scene = {
        truth: {
            discs: [
                { x: 3, y: 0, radius: 0.3, heightM: 1.7, classId: 0 },
                { x: 8, y: 0.5, radius: 0.4, heightM: 0.6, classId: 2 },
            ],
        },
        cameraFromFloor: pitchedFrames().matrix('camera_optical', 'base_footprint'),
        k: K,
        imageWidth: 1920,
        imageHeight: 1080,
        labels: ['person', 'car', 'box'],
    }
    paintMockBackground(ctx, SIZE, scene, COLORS)
    assert.deepEqual(fills(calls).map((f) => f.fillStyle), ['ground', 'other', 'person'])
})

test('the ribbon is edged with dashes over floor remembered by its cost', () => {
    const dashes = (cost) => {
        const info = { resolution: 0.5, width: 40, height: 40, origin: { position: { x: -10, y: -10, z: 0 }, orientation: IDENTITY_Q } }
        const grid = { header: { frameId: 'base_footprint' }, info, data: new Int8Array(1600).fill(cost) }
        const { ctx, calls } = recorder()
        drawPath(ctx, SIZE, viewModel({ grid, gridInfoFrame: gridFrame(info), plan: [{ x: 2, y: 0 }, { x: 6, y: 0 }], clearLength: 4 }), SETTINGS, COLORS)
        return calls.filter((c) => c.op === 'setLineDash' && c.args[0].length > 0).length
    }
    assert.equal(dashes(0), 0)
    assert.ok(dashes(1) > 0)
})

test('the banner of an incomplete plan says how far from the goal it ends', () => {
    const plan = [{ x: 0, y: 0 }, { x: 2, y: 0 }]
    const short = { plannerState: 'no_path', planIncomplete: true, plan, goal: { x: 5, y: 4, yaw: 0 } }
    assert.equal(bannerText(short), 'Path incomplete: ends 5.0 m from the goal')
    assert.equal(bannerText({ ...short, plannerState: 'goal_blocked' }), 'Path incomplete: ends 5.0 m from the goal')
    assert.equal(bannerText({ ...short, goal: null }), 'Path incomplete')
    assert.equal(bannerText({ ...short, planIncomplete: false, plan: [] }), 'No path')
})

test('an incomplete plan is drawn as a ribbon', () => {
    for (const plannerState of ['no_path', 'goal_blocked']) {
        const { ctx, calls } = recorder()
        drawPath(ctx, SIZE, viewModel({ plan: PLAN, plannerState, planIncomplete: true }), SETTINGS, COLORS)
        assert.equal(fills(calls).filter((f) => f.fillStyle === 'plan').length, 1, plannerState)
    }
    const { ctx, calls } = recorder()
    drawPath(ctx, SIZE, viewModel({ plan: PLAN, plannerState: 'planning' }), SETTINGS, COLORS)
    assert.equal(fills(calls).filter((f) => f.fillStyle === 'plan').length, 0)
})

test('the path planned with no goal is drawn as a ribbon', () => {
    const { ctx, calls } = recorder()
    drawPath(ctx, SIZE, viewModel({ plan: PLAN, plannerState: 'no_goal' }), SETTINGS, COLORS)
    assert.equal(fills(calls).filter((f) => f.fillStyle === 'plan').length, 1)
})

function ribbonPolygons(plan, settings) {
    const { ctx, calls } = recorder()
    const vm = viewModel({ plan })
    drawPath(ctx, SIZE, vm, settings, COLORS)
    const m = vm.frames.matrix('camera_optical', 'base_footprint')
    const fit = imageFit(SIZE, CAMERA.width, CAMERA.height)
    const at = (x, y) => fit.toCanvas(projectToImage(m, K, x, y, 0))
    return { polygons: fills(calls).filter((f) => f.fillStyle === 'plan').flatMap((f) => f.polygons), at }
}

test('the ribbon is 0.3 m wide whatever the footprint', () => {
    assert.equal(RIBBON_WIDTH_M, 0.3)
    const straight = [{ x: 2, y: 0 }, { x: 8, y: 0 }]
    for (const footprintWidthM of [0.1, 0.6]) {
        const { polygons, at } = ribbonPolygons(straight, { ...SETTINGS, footprintWidthM })
        const [leftStart, , , rightStart] = polygons[0]
        close(leftStart.x, at(2, 0.15).x)
        close(leftStart.y, at(2, 0.15).y)
        close(rightStart.x, at(2, -0.15).x)
    }
})

test('a bend is drawn twice as far from the straight line unless a gain is given', () => {
    assert.equal(CURVE_GAIN, 2)
    assert.equal(CURVE_ADDED_MAX_M, 0.5)
    const bend = [{ x: 2, y: 0 }, { x: 5, y: 0.2 }, { x: 8, y: 0 }]
    const jointY = (settings) => {
        const { polygons, at } = ribbonPolygons(bend, settings)
        const [, leftEnd, rightEnd] = polygons[0]
        const centre = (leftEnd.x + rightEnd.x) / 2
        return { centre, at }
    }
    const drawn = jointY(SETTINGS)
    close(drawn.centre, drawn.at(5, 0.4).x)
    const truthful = jointY({ ...SETTINGS, curveGain: 1 })
    close(truthful.centre, truthful.at(5, 0.2).x)
    const more = jointY({ ...SETTINGS, curveGain: 3 })
    close(more.centre, more.at(5, 0.6).x)
})

test('the ends of an exaggerated ribbon stay on the path', () => {
    const { polygons, at } = ribbonPolygons([{ x: 2, y: 0 }, { x: 5, y: 0.2 }, { x: 8, y: 0 }], SETTINGS)
    const between = (a, b, c) => {
        const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
        close(cross / Math.hypot(b.x - a.x, b.y - a.y), 0, 1e-6)
        assert.ok(Math.min(a.x, b.x) < c.x && c.x < Math.max(a.x, b.x))
    }
    const [leftStart, , , rightStart] = polygons[0]
    between(leftStart, rightStart, at(2, 0))
    const [, leftEnd, rightEnd] = polygons.at(-1)
    between(leftEnd, rightEnd, at(8, 0))
})

test('remembered floor is looked up where the path is, not where it is drawn', () => {
    const info = { resolution: 0.1, width: 200, height: 200, origin: { position: { x: -2, y: -10, z: 0 }, orientation: IDENTITY_Q } }
    const frame = gridFrame(info)
    const age = new Float32Array(info.width * info.height)
    for (let row = 0; row < info.height; row++) {
        for (let col = 0; col < info.width; col++) age[row * info.width + col] = frame.cellToPoint(col, row).y > 0.5 ? 1 : 0
    }
    const { ctx, calls } = recorder()
    drawPath(ctx, SIZE, viewModel({ plan: [{ x: 2, y: 0 }, { x: 5, y: 0.4 }, { x: 8, y: 0 }], gridInfoFrame: frame, age }), SETTINGS, COLORS)
    assert.ok(!calls.some((c) => c.op === 'setLineDash' && c.args[0].length > 0))
})

const REASON_STAMP = { sec: 100, nanosec: 0 }
const reasonStatus = (fields) => ({
    header: { stamp: REASON_STAMP, frameId: 'odom' },
    cause: { code: 0 },
    lastChange: { code: 0 },
    lastChangeStamp: REASON_STAMP,
    advisories: [],
    ...fields,
})

test('bannerText gives the planner cause in place of the state', () => {
    const status = reasonStatus({ cause: { code: 4, subject: 1, label: 'person' } })
    assert.equal(bannerText({ plannerState: 'goal_blocked', status }), 'Goal blocked by person')
})

test('bannerText gives the reason of a recent change of path while following', () => {
    const status = reasonStatus({ lastChange: { code: 41, subject: 1, label: 'person' } })
    assert.equal(bannerText({ plannerState: 'following', status }), 'Rerouting around person')
})

test('bannerText gives the planner cause in place of how far an incomplete plan ends from the goal', () => {
    const plan = [{ x: 0, y: 0 }, { x: 2, y: 0 }]
    const short = { plannerState: 'no_path', planIncomplete: true, plan, goal: { x: 5, y: 4, yaw: 0 } }
    const status = reasonStatus({ cause: { code: 21, subject: 1, label: '' } })
    assert.equal(bannerText({ ...short, status }), 'No way through: blocked by an obstacle')
    assert.equal(bannerText({ ...short, status: reasonStatus({}) }), 'Path incomplete: ends 5.0 m from the goal')
})

test('bannerText keeps the state text of a stale planner that has a cause', () => {
    const status = reasonStatus({ cause: { code: 4, subject: 1, label: 'person' } })
    assert.equal(bannerText({ plannerState: 'stale', status }), 'Stale')
})
