// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    tfToMatrix, invertRigidTransform, multiplyMatrices, sensorToCameraMatrix, projectToImage, sameTransform,
    NEAR_PLANE_M, projectPolygon, projectPolyline, imageToFloor, hasDistortion, pinholeProjectionMatrix,
} from '../../src/js/projection.js'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const IDENTITY_Q = { x: 0, y: 0, z: 0, w: 1 }
const ZERO_T = { x: 0, y: 0, z: 0 }
// base_link (x forward, y left, z up) to the optical frame (z forward, x right, y down)
const OPTICAL_Q = { x: -0.5, y: 0.5, z: -0.5, w: 0.5 }
const K = { fx: 1000, fy: 1000, cx: 960, cy: 540 }

function apply(m, x, y, z) {
    return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
    ]
}

test('identity transform with a translation', () => {
    const m = tfToMatrix({ x: 1, y: 2, z: 3 }, IDENTITY_Q)
    assert.deepEqual(apply(m, 0, 0, 0), [1, 2, 3])
})

test('non-unit quaternions are normalised', () => {
    const a = tfToMatrix(ZERO_T, OPTICAL_Q)
    const b = tfToMatrix(ZERO_T, { x: -1, y: 1, z: -1, w: 1 })
    for (let i = 0; i < 16; i++) close(a[i], b[i])
})

test('inverse of a rigid transform undoes it', () => {
    const m = tfToMatrix({ x: 0.3, y: -0.2, z: 1.1 }, { x: 0.1, y: 0.2, z: 0.3, w: 0.9 })
    const id = multiplyMatrices(invertRigidTransform(m), m)
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) close(id[c * 4 + r], c === r ? 1 : 0)
})

test('a sensor at the camera origin maps forward to optical +Z', () => {
    const m = sensorToCameraMatrix({ translation: ZERO_T, rotation: IDENTITY_Q }, { translation: ZERO_T, rotation: OPTICAL_Q })
    const [x, y, z] = apply(m, 10, 0, 0)
    close(x, 0); close(y, 0); close(z, 10)
    const [lx, , ] = apply(m, 10, 1, 0)
    close(lx, -1)                     // sensor +Y (left) is image left
    const [, uy] = apply(m, 10, 0, 1)
    close(uy, -1)                     // sensor +Z (up) is image up
})

test('sensor offset from the camera is applied', () => {
    const m = sensorToCameraMatrix(
        { translation: { x: 0, y: 0, z: -0.5 }, rotation: IDENTITY_Q },
        { translation: ZERO_T, rotation: OPTICAL_Q },
    )
    const [, y, z] = apply(m, 10, 0, 0)
    close(z, 10); close(y, 0.5)       // half a metre below the camera
})

test('missing transforms give no matrix', () => {
    assert.equal(sensorToCameraMatrix(null, { translation: ZERO_T, rotation: OPTICAL_Q }), null)
    assert.equal(sensorToCameraMatrix({ translation: ZERO_T, rotation: IDENTITY_Q }, null), null)
})

test('projection follows the pinhole model', () => {
    const m = sensorToCameraMatrix({ translation: ZERO_T, rotation: IDENTITY_Q }, { translation: ZERO_T, rotation: OPTICAL_Q })
    const centre = projectToImage(m, K, 5, 0, 0)
    close(centre.u, 960); close(centre.v, 540); close(centre.depth, 5)
    const left = projectToImage(m, K, 10, 1, 0)
    close(left.u, 860); close(left.v, 540)
})

test('points behind or on the camera plane are not projected', () => {
    const m = sensorToCameraMatrix({ translation: ZERO_T, rotation: IDENTITY_Q }, { translation: ZERO_T, rotation: OPTICAL_Q })
    assert.equal(projectToImage(m, K, -5, 0, 0), null)
    assert.equal(projectToImage(m, K, 0, 1, 0), null)
})

test('sameTransform compares translation and rotation values, not identity', () => {
    const a = { translation: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, frameId: 'base_link', childFrameId: 'radar' }
    const b = { translation: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, frameId: 'base_link', childFrameId: 'radar' }
    assert.equal(sameTransform(a, b), true)
    assert.equal(sameTransform(a, { ...b, translation: { x: 1, y: 2, z: 3.001 } }), false)
    assert.equal(sameTransform(a, { ...b, rotation: { x: 0, y: 0, z: 0.1, w: 1 } }), false)
    assert.equal(sameTransform(a, null), false)
    assert.equal(sameTransform(null, a), false)
    assert.equal(sameTransform(null, null), true)
})

const PITCH_RAD = 20 * Math.PI / 180
const CAMERA_POSE = multiplyMatrices(
    tfToMatrix({ x: 0, y: 0, z: 1.5 }, OPTICAL_Q),
    tfToMatrix(ZERO_T, { x: Math.sin(-PITCH_RAD / 2), y: 0, z: 0, w: Math.cos(PITCH_RAD / 2) }),
)
const FRAME_TO_CAMERA = invertRigidTransform(CAMERA_POSE)
const floorPoint = (x, y) => ({ x, y, z: 0 })

test('a pitched-down camera sees the floor ahead below the image centre', () => {
    const [p] = projectPolygon(FRAME_TO_CAMERA, K, [floorPoint(3, 0)])
    assert.ok(p.v > 540, `v = ${p.v}`)
    close(p.u, 960, 1e-6)
})

test('image to floor inverts floor projection', () => {
    for (const [x, y] of [[3, 0], [6, -2], [12, 4]]) {
        const [p] = projectPolygon(FRAME_TO_CAMERA, K, [floorPoint(x, y)])
        const f = imageToFloor(CAMERA_POSE, K, p.u, p.v)
        close(f.x, x, 1e-6)
        close(f.y, y, 1e-6)
    }
})

test('a pixel above the horizon gives no floor point', () => {
    assert.equal(imageToFloor(CAMERA_POSE, K, 960, 0), null)
})

test('a ray parallel to the floor gives no floor point', () => {
    const level = tfToMatrix({ x: 0, y: 0, z: 1.5 }, OPTICAL_Q)
    assert.equal(imageToFloor(level, K, 960, 540), null)
})

test('a polygon crossing the camera plane is clipped', () => {
    const quad = [floorPoint(-1, -1), floorPoint(-1, 1), floorPoint(4, 1), floorPoint(4, -1)]
    const out = projectPolygon(FRAME_TO_CAMERA, K, quad)
    assert.ok(out.length >= 3)
    for (const p of out) assert.ok(Number.isFinite(p.u) && Number.isFinite(p.v))
})

test('a polygon behind the camera is empty', () => {
    const quad = [floorPoint(-5, -1), floorPoint(-5, 1), floorPoint(-2, 1), floorPoint(-2, -1)]
    assert.deepEqual(projectPolygon(FRAME_TO_CAMERA, K, quad), [])
})

test('a polyline behind then ahead starts at the near plane', () => {
    const runs = projectPolyline(FRAME_TO_CAMERA, K, [floorPoint(-5, 0), floorPoint(8, 0)])
    assert.equal(runs.length, 1)
    assert.equal(runs[0].length, 2)
    const [x0, y0, z0] = apply(FRAME_TO_CAMERA, -5, 0, 0)
    const [x1, y1, z1] = apply(FRAME_TO_CAMERA, 8, 0, 0)
    const t = (NEAR_PLANE_M - z0) / (z1 - z0)
    const z = NEAR_PLANE_M
    close(runs[0][0].u, K.fx * ((x0 + t * (x1 - x0)) / z) + K.cx, 1e-6)
    close(runs[0][0].v, K.fy * ((y0 + t * (y1 - y0)) / z) + K.cy, 1e-6)
})

test('a polyline that leaves and re-enters the view splits into runs', () => {
    const pts = [floorPoint(4, 0), floorPoint(-5, 0), floorPoint(-6, 0), floorPoint(6, 0)]
    assert.equal(projectPolyline(FRAME_TO_CAMERA, K, pts).length, 2)
})

test('hasDistortion is true only for a non-zero coefficient', () => {
    assert.equal(hasDistortion([0, 0, 0, 0, 0]), false)
    assert.equal(hasDistortion([0, -0.1, 0, 0, 0]), true)
})

test('image to floor meets the floor at a given height', () => {
    for (const z of [-1.325, 0.4]) {
        const [p] = projectPolygon(FRAME_TO_CAMERA, K, [{ x: 6, y: -2, z }])
        const f = imageToFloor(CAMERA_POSE, K, p.u, p.v, z)
        close(f.x, 6, 1e-6)
        close(f.y, -2, 1e-6)
    }
})

test('the pinhole matrix puts optical-frame points on their pixels', () => {
    const k = { fx: 1200, fy: 1100, cx: 900, cy: 600 }
    const [width, height] = [1920, 1080]
    const m = pinholeProjectionMatrix(k, width, height, 0.1, 100)
    for (const [x, y, z] of [[0, 0, 1], [1, -0.5, 4], [-3, 2, 50]]) {
        const [cx, cy, cz] = apply(m, x, y, z)
        const w = m[3] * x + m[7] * y + m[11] * z + m[15]
        close(w, z)
        close((cx / w + 1) / 2 * width, k.fx * x / z + k.cx, 1e-6)
        close((1 - cy / w) / 2 * height, k.fy * y / z + k.cy, 1e-6)
        assert.ok(Math.abs(cz / w) <= 1)
    }
})

test('the pinhole matrix maps the near and far planes to the ends of the depth range', () => {
    const m = pinholeProjectionMatrix(K, 1920, 1080, 0.1, 100)
    close(apply(m, 0, 0, 0.1)[2] / 0.1, -1)
    close(apply(m, 0, 0, 100)[2] / 100, 1)
})
