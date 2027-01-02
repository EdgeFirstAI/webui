// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from '../../src/js/three.js'
import { createNav3d, createSceneStrip, floorUnder } from '../../src/js/nav3d.js'
import { createFloorLayer } from '../../src/js/floorLayer.js'
import { createRobotLayer, markerParts } from '../../src/js/robotLayer.js'
import { gridFrame } from '../../src/js/mapGeometry.js'
import { createFakeGl, drawnBy } from './fixtures/page.mjs'

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const INFO = { resolution: 0.5, width: 4, height: 6, origin: { position: { x: -1, y: -1, z: -0.3 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }
const PLAN = [{ x: 0, y: 0 }, { x: 1.3, y: 0.4 }, { x: 2.1, y: 1.7 }, { x: 4, y: 1.5 }, { x: 6, y: -1 }]
const viewModel = { grid: null, gridInfoFrame: gridFrame(INFO), age: null, floorZ: -0.3, plan: PLAN }

test('the strip is the published plan point for point, on the floor', () => {
    const { points, strip: { positions, along } } = createSceneStrip()(viewModel)
    assert.deepEqual(points, PLAN)
    assert.equal(along.length, PLAN.length * 2)
    PLAN.forEach((p, i) => {
        near((positions[i * 6] + positions[i * 6 + 3]) / 2, p.x)
        near((positions[i * 6 + 1] + positions[i * 6 + 4]) / 2, p.y)
        near(positions[i * 6 + 2], -0.3)
    })
})

test('a place on the canvas gives the floor point that is drawn there', () => {
    const eye = new THREE.PerspectiveCamera(48, 16 / 9, 0.05, 200)
    eye.up.set(0, 0, 1)
    eye.position.set(-3, 1, 2)
    eye.lookAt(2, 0, -0.3)
    eye.updateMatrixWorld()
    const size = { widthPx: 1600, heightPx: 900 }
    for (const p of [{ x: 2, y: 0 }, { x: 5, y: 1.5 }, { x: 0.5, y: -0.4 }]) {
        const clip = new THREE.Vector3(p.x, p.y, -0.3).project(eye)
        const at = floorUnder(eye, size, -0.3, (clip.x + 1) * 800, (1 - clip.y) * 450)
        near(at.x, p.x, 1e-4)
        near(at.y, p.y, 1e-4)
    }
    eye.lookAt(2, 0, 2)
    eye.updateMatrixWorld()
    assert.equal(floorUnder(eye, size, -0.3, 800, 100), null)
    assert.notEqual(floorUnder(eye, size, -0.3, 800, 800), null)
})

test('the floor covers the grid and keeps one texture until the size changes', () => {
    const layer = createFloorLayer()
    const options = { centre: { x: 0, y: 0 }, stale: false }
    const grid = (info = INFO) => ({ info, data: new Int8Array(info.width * info.height).fill(-1) })
    layer.update(null, options)
    assert.equal(layer.object.visible, false)
    layer.update(grid(), options)
    layer.object.updateMatrixWorld()
    const corner = new THREE.Vector3(1, 1, 0).applyMatrix4(layer.object.matrixWorld)
    assert.deepEqual(corner.toArray().map((v) => Math.round(v * 1e6) / 1e6), [1, 2, -0.3])
    const { costs } = layer.object.material.uniforms
    const texture = costs.value
    assert.equal(texture.image.data[0], 255)
    layer.update(grid(), options)
    assert.equal(costs.value, texture)
    layer.update(grid({ ...INFO, width: 8 }), options)
    assert.notEqual(costs.value, texture)
})

test('the marker has the footprint, points forward and carries the module at its height', () => {
    const parts = markerParts({ widthM: 0.6, heightM: 1.2 })
    const range = ({ vertices }, axis) => {
        const values = [...vertices].filter((_, i) => i % 4 === axis)
        return [Math.min(...values), Math.max(...values)]
    }
    const [plate, module, , arrow] = parts
    range(plate, 0).forEach((v, i) => near(v, [-0.3, 0.3][i]))
    range(plate, 1).forEach((v, i) => near(v, [-0.3, 0.3][i]))
    near((range(module, 2)[0] + range(module, 2)[1]) / 2, 1.2)
    assert.ok(range(arrow, 0)[1] > -range(arrow, 0)[0])
    for (const { indices, vertices } of parts) assert.ok(Math.max(...indices) < vertices.length / 4)
})

test('the robot stands on the floor at the module, and a model takes the place of the marker', () => {
    const layer = createRobotLayer()
    layer.setColors({ body: '#3e3371', module: '#1fa0a8', edge: '#8fa3d4' })
    const size = { floorZ: -0.3, widthM: 0.6, heightM: 1.2 }
    layer.update({ x: 2, y: 1, yaw: 0.5 }, size)
    assert.deepEqual(layer.object.position.toArray(), [2, 1, -0.3])
    assert.equal(layer.object.rotation.z, 0.5)
    const { length } = layer.object.children
    const first = layer.object.children[0]
    layer.update({ x: 3, y: 1, yaw: 0.5 }, size)
    assert.equal(layer.object.children[0], first)
    const part = { vertices: new Float32Array(12), indices: new Uint32Array([0, 1, 2]), edges: new Float32Array(0) }
    layer.setModel({ offset: [0.1, 0, 0], yaw: 0.2, parts: [part] })
    layer.update({ x: 3, y: 1, yaw: 0.5 }, size)
    assert.equal(layer.object.children.length, 1)
    assert.equal(layer.object.children[0].position.x, 0.1)
    layer.setModel(null)
    layer.update({ x: 3, y: 1, yaw: 0.5 }, size)
    assert.equal(layer.object.children.length, length)
    layer.update(null, size)
    assert.equal(layer.object.visible, false)
})

test('without WebGL 2 the view is not working and draws nothing', () => {
    const view = createNav3d({ getContext: () => null }, { quality: { settings: { density: 1, glow: true } } })
    assert.equal(view.working, false)
    view.resize(100, 100)
    assert.equal(view.draw(viewModel, {}, {}, {}, 0), null)
})

const COLORS = Object.fromEntries(['Background', 'Free', 'Occupied', 'Robot', 'Scan', 'Edge', 'Plan', 'Text', 'Goal', 'Pulse', 'Trail', 'Person', 'Room'].map((name) => [`scene${name}`, '#808080']))
const LAYERS = { plan: true, goal: true, footprint: true, trail: true, pulse: true, rings: true, room: false }

function working(quality = { settings: { density: 1, glow: true, roomShare: 1 } }) {
    const canvas = { width: 800, height: 600, style: {}, addEventListener() {} }
    const gl = createFakeGl(canvas)
    canvas.getContext = () => gl
    const view = createNav3d(canvas, { quality })
    view.resize(800, 600)
    const draw = ({
        frameId = 'odom', displayMs = 1000, scanLive = true, module = { x: 0, y: 0, yaw: 0 }, moved = [], seconds = 0, settings = {},
    } = {}) => view.draw({
        ...viewModel, grid: { header: { frameId }, info: INFO, data: new Int8Array(24) }, mapStale: false, goal: { x: 1, y: 0, yaw: 0 },
        plannerState: 'following', planIncomplete: false, clearLength: 10,
    }, { module, heightM: 1, displayMs, scanLive, moved }, { layers: LAYERS, footprintWidthM: 0.5, ...settings }, COLORS, seconds)
    return { view, gl, draw }
}

const SCAN = { stampMs: 1000, positions: new Float32Array([1, 2, 0]), count: 1, labels: new Uint8Array(1) }
const NOBODY = { people: [], surfaces: [] }

test('the path drawn goes through the published plan, whatever the curve gain of the page', () => {
    const { gl, draw } = working()
    draw({ settings: { curveGain: 6 } })
    const middle = (array, i) => ({ x: array[i * 9 + 3], y: array[i * 9 + 4] })
    const onPlan = (array) => PLAN.every((p, i) => Math.hypot(middle(array, i).x - p.x, middle(array, i).y - p.y) < 1e-5)
    assert.ok(gl.uploads.some((array) => array instanceof Float32Array && onPlan(array)))
})

test('a scan is drawn for 500 ms on either side of its stamp', () => {
    const { view, draw } = working()
    draw()
    view.showScan(SCAN, [0, 0, 1], NOBODY)
    for (const [displayMs, shown] of [[1000, true], [1500, true], [1501, false], [500, true], [499, false], [null, false]]) {
        draw({ displayMs })
        assert.equal(view.scanShown, shown, `${displayMs}`)
    }
    draw({ scanLive: false })
    assert.equal(view.scanShown, false)
    const module = { x: 2, y: 1, yaw: 0.5 }
    assert.equal(draw({ module }).module, module)
})

test('a change of frame drops the scan and moves the view at once', () => {
    const { view, draw } = working()
    draw()
    const from = view.viewpoint.eye.map((v) => v)
    view.showScan(SCAN, [0, 0, 1], NOBODY)
    draw({ seconds: 0.016 })
    assert.equal(view.scanShown, true)
    draw({ frameId: 'map', module: { x: 5, y: 0, yaw: 0 }, seconds: 0.032 })
    assert.equal(view.scanShown, false)
    near(view.viewpoint.eye[0], from[0] + 5, 1e-3)
})

test('rings are drawn after the floor, the goal and the path, which hide nothing', () => {
    const { view, draw } = working()
    draw()
    const surface = { id: 7, positions: new Float32Array(9), indices: new Uint32Array([0, 1, 2]) }
    view.showScan({ ...SCAN, labels: new Uint8Array([1]) }, [0, 0, 1], { people: [{ id: 7, x: 1, y: 2, radius: 0.5, held: false }], surfaces: [surface] })
    const own = { opacity: 'surface', costs: 'floor', moving: 'goal', routeLength: 'path', reach: 'ring' }
    const drawn = drawnBy(() => draw({ moved: [{ x: 0, y: 0 }] })).flatMap(({ material }) => (
        Object.keys(own).filter((name) => name in material.uniforms).map((name) => [own[name], material.depthTest, material.depthWrite])
    ))
    assert.deepEqual(drawn, [
        ['surface', true, true], ['floor', true, false], ['goal', true, false], ['path', true, false], ['ring', true, false],
    ])
})

const roomOf = (count, first = 0, total = count) => ({ first, count, positions: new Float32Array(count * 3).fill(first + 1), colors: new Uint8Array(count * 4).fill(9), total })
const WITH_ROOM = { layers: { ...LAYERS, room: true } }
/** Everything three.js draws in a frame, in order. */
function allDrawn(draw, options) {
    const { prototype } = THREE.Object3D
    const { onAfterRender } = prototype
    const drawn = []
    prototype.onAfterRender = function record() { drawn.push(this) }
    try {
        draw(options)
    } finally {
        prototype.onAfterRender = onAfterRender
    }
    return drawn
}
const uniformsOf = ({ material }) => material?.uniforms ?? {}
const roomDrawn = (draw, options) => allDrawn(draw, options).filter((object) => 'unseen' in uniformsOf(object))

test('the room is drawn in a frame fixed to the floor while its layer is on, before the floor', () => {
    const { view, draw } = working()
    draw()
    assert.equal(roomDrawn(draw, { settings: WITH_ROOM }).length, 0)
    view.updateRoom(roomOf(5))
    assert.equal(view.roomCount, 5)
    assert.equal(roomDrawn(draw, { settings: WITH_ROOM }).length, 1)
    assert.equal(roomDrawn(draw, {}).length, 0)
    const drawn = allDrawn(draw, { settings: WITH_ROOM }).map(uniformsOf)
    assert.ok(drawn.findIndex((u) => 'unseen' in u) < drawn.findIndex((u) => 'costs' in u))
    assert.equal(roomDrawn(draw, { settings: WITH_ROOM, frameId: 'base_footprint' }).length, 0)
    view.clearRoom()
    assert.equal(view.roomCount, 0)
    assert.equal(roomDrawn(draw, { settings: WITH_ROOM }).length, 0)
})

test('points the camera has not seen take the colour of the theme', () => {
    const { view, draw } = working()
    draw()
    view.updateRoom(roomOf(5))
    const [{ material }] = roomDrawn(draw, { settings: WITH_ROOM })
    assert.equal(material.uniforms.unseen.value.getHexString(), '808080')
})

test('the room follows the share of the points that the quality allows', () => {
    const quality = { settings: { density: 1, glow: true, roomShare: 1 } }
    const { view, draw } = working(quality)
    draw()
    view.updateRoom(roomOf(7))
    const range = () => { const [{ geometry }] = roomDrawn(draw, { settings: WITH_ROOM }); return [geometry.drawRange.count, geometry.index?.array.slice(0, 3)] }
    assert.deepEqual(range(), [7, undefined])
    quality.settings.roomShare = 0.5
    assert.deepEqual(range(), [4, Uint32Array.of(0, 2, 4)])
    assert.equal(view.roomCount, 7)
    quality.settings.roomShare = 1
    assert.deepEqual(range(), [7, undefined])
})

test('nothing of the room is drawn around the people shown, where they are now', () => {
    const { view, draw } = working()
    draw()
    view.updateRoom(roomOf(3))
    view.showScan({ ...SCAN, labels: new Uint8Array([1]) }, [0, 0, 1], { people: [{ id: 7, x: 1, y: 2, radius: 0.5, held: false }], surfaces: [] })
    const [{ material }] = roomDrawn(draw, { settings: WITH_ROOM, moved: [{ x: 0.25, y: -1 }] })
    const { people, peopleCount } = material.uniforms
    assert.deepEqual([...people.value.image.data.slice(0, 3)], [1.25, 1, 0.5])
    assert.equal(peopleCount.value, 1)
    roomDrawn(draw, { settings: WITH_ROOM, displayMs: 9000 })
    assert.equal(peopleCount.value, 0)
})

test('people without a radius are not among those the room leaves space for', () => {
    const { view, draw } = working()
    draw()
    view.updateRoom(roomOf(3))
    const people = [null, 0.5, null].map((radius, k) => ({ id: k, x: k, y: 2, radius, held: false }))
    view.showScan({ ...SCAN, labels: new Uint8Array([1]) }, [0, 0, 1], { people, surfaces: [] })
    const [{ material }] = roomDrawn(draw, { settings: WITH_ROOM, moved: people.map(() => ({ x: 0, y: 0 })) })
    const { people: circles, peopleCount } = material.uniforms
    assert.equal(peopleCount.value, 1)
    assert.deepEqual([...circles.value.image.data.slice(0, 3)], [1, 2, 0.5])
})
