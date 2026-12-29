// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { personSurface, surfaceNormals } from '../../src/js/personSurface.js'

const STILL = { p: [0, 0, 0], q: [0, 0, 0, 1] }
const deg = (d) => (d * Math.PI) / 180

/** Points on a sheet across the sensor's view at `depthOf(azimuth, rise)` metres, one each 0.6 degrees; null leaves one out. */
function look(depthOf, { middle = 0, half = 6 } = {}) {
    const points = []
    for (let azimuth = -half; azimuth <= half; azimuth += 0.6) {
        for (let rise = -half; rise <= half; rise += 0.6) {
            const range = depthOf(azimuth, rise)
            if (range === null) continue
            const [a, e] = [deg(azimuth) + middle, deg(rise)]
            points.push(range * Math.cos(e) * Math.cos(a), range * Math.cos(e) * Math.sin(a), range * Math.sin(e))
        }
    }
    return new Float32Array(points)
}

const every = (positions) => Array.from({ length: positions.length / 3 }, (_, i) => i)
const surfaceOf = (positions, pose = STILL) => personSurface(positions, every(positions), pose)

function corners({ positions }) {
    return every(positions).map((i) => {
        const [x, y, z] = positions.slice(i * 3, i * 3 + 3)
        return { x, y, z, range: Math.hypot(x, y, z), azimuth: (Math.atan2(y, x) * 180) / Math.PI, rise: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI }
    })
}

function triangles(surface) {
    const at = corners(surface)
    return Array.from({ length: surface.indices.length / 3 }, (_, t) => [...surface.indices.slice(t * 3, t * 3 + 3)].map((i) => at[i]))
}

test('a sheet of points gives one surface at their distance', () => {
    const surface = surfaceOf(look(() => 3))
    assert.ok(surface.indices.length / 3 > 1000)
    for (const { range } of corners(surface)) assert.ok(Math.abs(range - 3) < 1e-3)
    assert.ok(Math.max(...surface.indices) < surface.positions.length / 3)
})

test('the surface ends within a degree of the points', () => {
    for (const { azimuth, rise } of corners(surfaceOf(look(() => 3)))) assert.ok(Math.abs(azimuth) < 7 && Math.abs(rise) < 7)
})

test('a gap in the points stays a gap', () => {
    const surface = surfaceOf(look((azimuth) => (Math.abs(azimuth) < 2 ? null : 3)))
    const across = triangles(surface).filter((t) => t.some((c) => Math.abs(c.azimuth) < 1))
    assert.equal(across.length, 0)
    assert.ok(triangles(surface).some((t) => t[0].azimuth < -2) && triangles(surface).some((t) => t[0].azimuth > 2))
})

test('parts at different depths are not joined', () => {
    const surface = surfaceOf(look((azimuth) => (azimuth < 0 ? 3 : 3.4)))
    for (const t of triangles(surface)) {
        const ranges = t.map((c) => c.range)
        assert.ok(Math.max(...ranges) - Math.min(...ranges) <= 0.076)
    }
    const nearest = (metres) => corners(surface).some((c) => Math.abs(c.range - metres) < 0.01)
    assert.ok(nearest(3) && nearest(3.4))
})

test('the surface is placed by the pose of the sensor', () => {
    const quarter = { p: [1, 2, 3], q: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }
    const { positions } = surfaceOf(look(() => 3), quarter)
    const middle = [0, 1, 2].map((axis) => every(positions).reduce((sum, i) => sum + positions[i * 3 + axis], 0) / every(positions).length)
    middle.forEach((v, axis) => assert.ok(Math.abs(v - [1, 5, 3][axis]) < 0.05, `${middle}`))
})

test('a person straight behind the sensor has one surface', () => {
    const ahead = surfaceOf(look(() => 3))
    const behind = surfaceOf(look(() => 3, { middle: Math.PI }))
    assert.equal(behind.indices.length, ahead.indices.length)
})

test('only the given points are used', () => {
    const positions = look((azimuth) => (azimuth < 0 ? 3 : 5))
    const own = every(positions).filter((i) => Math.hypot(...positions.slice(i * 3, i * 3 + 3)) < 4)
    for (const { range } of corners(personSurface(positions, own, STILL))) assert.ok(range < 3.01)
})

test('a few points give no surface', () => {
    assert.equal(surfaceOf(look(() => 3).slice(0, 29 * 3)), null)
    assert.equal(personSurface(look(() => 3), [], STILL), null)
})

test('normals point along the line of sight on a sheet facing the sensor', () => {
    const surface = surfaceOf(look(() => 3))
    const normals = surfaceNormals(surface)
    const used = new Set(surface.indices)
    corners(surface).forEach(({ x, y, z }, i) => {
        if (!used.has(i)) return
        const [nx, ny, nz] = normals.slice(i * 3, i * 3 + 3)
        assert.ok(Math.abs(nx * x + ny * y + nz * z) / (Math.hypot(nx, ny, nz) * 3) > 0.98)
    })
})
