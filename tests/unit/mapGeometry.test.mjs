// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aheadOf, gridFrame, createMapView, boundsOf, wedgePolygon, inWedge } from '../../src/js/mapGeometry.js'
import { tfToMatrix } from '../../src/js/projection.js'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const IDENTITY_Q = { x: 0, y: 0, z: 0, w: 1 }
const info = (extra = {}) => ({
    resolution: 0.1,
    width: 3,
    height: 2,
    origin: { position: { x: -2, y: -10, z: 0 }, orientation: IDENTITY_Q },
    ...extra,
})
const YAW_90_Q = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }

test('cell to point and back', () => {
    for (const resolution of [0.1, Math.fround(0.1)]) {
        const g = gridFrame(info({ resolution }))
        const p = g.cellToPoint(2, 1)
        close(p.x, -2 + 2.5 * resolution)
        close(p.y, -10 + 1.5 * resolution)
        assert.deepEqual(g.pointToCell(p.x, p.y), { col: 2, row: 1 })
    }
})

test('a rotated origin rotates the grid', () => {
    const g = gridFrame(info({ origin: { position: { x: 1, y: 2, z: 0 }, orientation: YAW_90_Q } }))
    const p = g.cellToPoint(1, 0)
    close(p.x, 1 - 0.05)
    close(p.y, 2 + 0.15)
    assert.deepEqual(g.pointToCell(p.x, p.y), { col: 1, row: 0 })
})

test('a different cell size is honoured', () => {
    const g = gridFrame(info({ resolution: 0.05 }))
    const p = g.cellToPoint(1, 1)
    close(p.x, -2 + 0.075)
    close(p.y, -10 + 0.075)
    assert.equal(g.corners().length, 4)
    close(g.corners()[2].x, -2 + 0.15)
    close(g.corners()[2].y, -10 + 0.1)
    assert.equal(g.contains(-1.9, -9.95), true)
    assert.equal(g.contains(-1.5, -9.95), false)
})

test('points outside the grid give no cell', () => {
    const g = gridFrame(info())
    assert.equal(g.pointToCell(0, 0), null)
    assert.equal(g.pointToCell(-2.01, -9.9), null)
    assert.equal(g.pointToCell(-1.9, -9.79), null)
    assert.equal(g.contains(0, 0), false)
})

test('reach is the largest corner distance from a point', () => {
    const g = gridFrame(info())
    close(g.reachM(0, 0), Math.hypot(-2, -10))
    close(g.reachM(-2, -10), Math.hypot(0.3, 0.2))
})

test('forward is up and left is left', () => {
    const v = createMapView({ widthPx: 400, heightPx: 300, bounds: { minX: -1, maxX: 6, minY: -3, maxY: 3 } })
    assert.ok(v.toCanvas(5, 0).py < v.toCanvas(0, 0).py)
    assert.ok(v.toCanvas(0, 2).px < v.toCanvas(0, 0).px)
})

test('toWorld inverts toCanvas', () => {
    const matrix = tfToMatrix({ x: 1, y: -2, z: 0 }, YAW_90_Q)
    for (const viewMatrix of [null, matrix]) {
        const v = createMapView({
            widthPx: 400, heightPx: 300, bounds: { minX: -1, maxX: 6, minY: -3, maxY: 3 }, viewMatrix,
        })
        const c = v.toCanvas(2.5, -1.25)
        const w = v.toWorld(c.px, c.py)
        close(w.x, 2.5)
        close(w.y, -1.25)
    }
})

test('the view is centred with a uniform scale inside the margin', () => {
    const v = createMapView({
        widthPx: 400, heightPx: 300, bounds: { minX: 0, maxX: 10, minY: -5, maxY: 5 }, marginPx: 20,
    })
    close(v.scale, 26)
    const mid = v.toCanvas(5, 0)
    close(mid.px, 200)
    close(mid.py, 150)
})

test('boundsOf spans the points', () => {
    assert.deepEqual(boundsOf([{ x: 1, y: -2 }, { x: 4, y: 3 }, { x: 0, y: 0 }]), {
        minX: 0, maxX: 4, minY: -2, maxY: 3,
    })
})

test('wedge membership follows field of view and range', () => {
    const w = { fovRad: (120 * Math.PI) / 180, rangeM: 10 }
    assert.equal(inWedge(5, 0, w), true)
    assert.equal(inWedge(-1, 0, w), false)
    assert.equal(inWedge(1, 5, w), false)
    assert.equal(inWedge(11, 0, w), false)
    assert.equal(inWedge(0, 5, { ...w, yaw: Math.PI / 2 }), true)
})

test('the wedge polygon starts at the origin and ends on the arc', () => {
    const poly = wedgePolygon({ fovRad: Math.PI / 2, rangeM: 4, origin: { x: 1, y: 1 }, arcSteps: 8 })
    assert.equal(poly.length, 10)
    assert.deepEqual(poly[0], { x: 1, y: 1 })
    for (const p of poly.slice(1)) close(Math.hypot(p.x - 1, p.y - 1), 4)
})

test('aheadOf cuts a polygon along the line across the heading', () => {
    const square = [{ x: -2, y: -1 }, { x: 2, y: -1 }, { x: 2, y: 1 }, { x: -2, y: 1 }]
    const cut = aheadOf(square, { x: 0, y: 0, yaw: 0 }, 0.5)
    assert.deepEqual(boundsOf(cut), { minX: -0.5, maxX: 2, minY: -1, maxY: 1 })
    const turned = aheadOf(square, { x: 0, y: 0, yaw: Math.PI }, 0)
    close(boundsOf(turned).maxX, 0)
    close(boundsOf(turned).minX, -2)
    assert.deepEqual(aheadOf(square, { x: 5, y: 0, yaw: 0 }), [])
    assert.equal(aheadOf(square, { x: -5, y: 0, yaw: 0 }).length, 4)
})
