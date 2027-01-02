// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from '../../src/js/three.js'
import { aimCamera, createCameraStrip, createRouteOverlay } from '../../src/js/routeOverlay.js'
import { gridFrame } from '../../src/js/mapGeometry.js'
import { imageFit } from '../../src/js/pathView.js'
import { projectToImage, tfToMatrix, invertRigidTransform } from '../../src/js/projection.js'
import { curveShift, ribbonQuads } from '../../src/js/ribbon.js'

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const INFO = { resolution: 0.5, width: 40, height: 40, origin: { position: { x: -10, y: -10, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }
const GRID = { header: { frameId: 'odom' }, info: INFO, data: new Int8Array(1600) }
const PLAN = [{ x: 2, y: 0 }, { x: 5, y: 0.2 }, { x: 8, y: 0 }]
const CAMERA = { k: { fx: 1000, fy: 1100, cx: 900, cy: 500 }, width: 1920, height: 1080, frameId: 'camera' }

const viewModel = (extra = {}) => ({
    camera: CAMERA, grid: GRID, gridInfoFrame: gridFrame(INFO), age: null, floorZ: 0, plan: PLAN,
    plannerState: 'following', planIncomplete: false, clearLength: 0, ...extra,
})

test('the strip has the edges of the ribbon drawPath draws, on the floor', () => {
    const { points, strip } = createCameraStrip()(viewModel({ floorZ: -1.25 }))
    const quads = ribbonQuads(PLAN.map(curveShift(PLAN, 2, 0.5)), 0.3)
    const [left, right] = [quads[1][0], quads[1][3]]
    close(strip.positions[6], left.x)
    close(strip.positions[7], left.y)
    close(strip.positions[9], right.x)
    close(strip.positions[10], right.y)
    for (let i = 2; i < strip.positions.length; i += 3) assert.equal(strip.positions[i], -1.25)
    close(strip.along[2], Math.hypot(3, 0.2))
    assert.deepEqual(points, PLAN)
})

test('a curve gain of 1 leaves the strip on the plan', () => {
    const { strip } = createCameraStrip()(viewModel(), 1)
    close((strip.positions[7] + strip.positions[10]) / 2, 0.2)
})

test('the strip is the same object until the plan, the grid or the gain changes', () => {
    const stripOf = createCameraStrip()
    const first = stripOf(viewModel())
    assert.equal(stripOf(viewModel({ plan: PLAN.map((p) => ({ ...p })) })), first)
    assert.notEqual(stripOf(viewModel({ plan: PLAN.slice(1) })), first)
    const second = stripOf(viewModel())
    assert.notEqual(stripOf(viewModel({ grid: { ...GRID } })), second)
    const third = stripOf(viewModel())
    assert.notEqual(stripOf(viewModel(), 1), third)
})

test('remembered floor is taken where the plan is', () => {
    const age = new Float32Array(1600)
    const frame = gridFrame(INFO)
    const cell = frame.pointToCell(5, 0.2)
    age[cell.row * INFO.width + cell.col] = 1
    assert.deepEqual(createCameraStrip()(viewModel({ age })).remembered, [false, true, false])
})

test('aimCamera puts a floor point on its pixel of the image', () => {
    const cameraFromFrame = invertRigidTransform(tfToMatrix({ x: 0, y: 0, z: 1.5 }, { x: -0.5, y: 0.5, z: -0.4, w: 0.5 }))
    const eye = new THREE.Camera()
    aimCamera(eye, CAMERA, cameraFromFrame)
    const fit = imageFit({ widthPx: 1000, heightPx: 900 }, CAMERA.width, CAMERA.height)
    for (const p of [{ x: 4, y: 0.7 }, { x: 9, y: -2.5 }]) {
        const clip = new THREE.Vector3(p.x, p.y, 0).applyMatrix4(eye.matrixWorldInverse).applyMatrix4(eye.projectionMatrix)
        const pixel = fit.toCanvas(projectToImage(cameraFromFrame, CAMERA.k, p.x, p.y, 0))
        close(fit.x + (clip.x + 1) / 2 * fit.width, pixel.x)
        close(fit.y + (1 - clip.y) / 2 * fit.height, pixel.y)
    }
})

test('without WebGL 2 the overlay is not working, hides its canvas and draws nothing', () => {
    let contexts = 0
    const canvas = { hidden: false, width: 300, height: 150, getContext: () => (contexts++, null) }
    const overlay = createRouteOverlay(canvas)
    assert.equal(overlay.working, false)
    assert.equal(canvas.hidden, true)
    overlay.draw({ widthPx: 100, heightPx: 100 }, viewModel(), { layers: { plan: true } }, {}, 0)
    overlay.clear()
    overlay.reset()
    assert.equal(overlay.working, false)
    assert.equal(contexts, 1)
    assert.deepEqual([canvas.hidden, canvas.width, canvas.height], [true, 300, 150])
})

test('the overlay asks for a transparent canvas with a depth buffer', () => {
    const asked = []
    createRouteOverlay({ getContext: (kind, { alpha, depth }) => (asked.push([kind, alpha, depth]), null) })
    assert.deepEqual(asked, [['webgl2', true, true]])
})
