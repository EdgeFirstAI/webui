// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { applyPose } from './poseTrack.js'

// A surface through one person's LiDAR points. No DOM or three.js dependency.

const STEP_RAD = (0.31 * Math.PI) / 180
const FEWEST_POINTS = 30

/** Distance over which a point adds to the image, and over which it can set the front, cells. */
const REACH = 3
const FRONT_REACH = 2.2
const SPREAD = 1.55
/** Depth behind the front at which a point's weight has fallen to 1/e, metres. */
const FRONT_M = 0.07
const LEAST_WEIGHT = 0.42

const SMOOTH_REACH = 2
const SMOOTH_M = 0.07
const FEWEST_NEIGHBOURS = 8
const NEIGHBOUR_SHARE = 0.3

/** Largest difference of range inside a triangle, metres. */
const JOIN_M = 0.075

/** Direction and range of each point, the azimuth measured from that of the points' middle. */
function sightLines(positions, indices) {
    let mx = 0
    let my = 0
    for (const i of indices) {
        mx += positions[i * 3]
        my += positions[i * 3 + 1]
    }
    const middle = Math.atan2(my, mx)
    const cos = Math.cos(middle)
    const sin = Math.sin(middle)
    const lines = indices.map((i) => {
        const x = positions[i * 3]
        const y = positions[i * 3 + 1]
        const z = positions[i * 3 + 2]
        return { azimuth: Math.atan2(cos * y - sin * x, cos * x + sin * y), rise: Math.atan2(z, Math.hypot(x, y)), range: Math.hypot(x, y, z) }
    })
    return { middle, lines }
}

function extentOf(values) {
    let low = Infinity
    let high = -Infinity
    for (const v of values) {
        low = Math.min(low, v)
        high = Math.max(high, v)
    }
    const from = low - REACH * STEP_RAD
    return { from, cells: Math.ceil((high - from) / STEP_RAD) + REACH + 1 }
}

/** Range at each cell of an image of the points, 0 where there are none near. */
function rangeImage(lines, across, up) {
    const width = across.cells
    const front = new Float32Array(width * up.cells).fill(Infinity)
    const weights = new Float32Array(front.length)
    const sums = new Float32Array(front.length)

    function around({ azimuth, rise }, visit) {
        const x = (azimuth - across.from) / STEP_RAD
        const y = (rise - up.from) / STEP_RAD
        for (let row = Math.ceil(y - REACH); row <= y + REACH; row++) {
            for (let column = Math.ceil(x - REACH); column <= x + REACH; column++) {
                const distance = Math.hypot(column - x, row - y)
                if (distance <= REACH) visit(row * width + column, distance)
            }
        }
    }

    for (const line of lines) {
        around(line, (cell, distance) => {
            if (distance < FRONT_REACH && line.range < front[cell]) front[cell] = line.range
        })
    }
    for (const line of lines) {
        around(line, (cell, distance) => {
            const behind = front[cell] === Infinity ? 0 : Math.max(0, line.range - front[cell])
            const weight = Math.exp(-(distance ** 2) / (2 * SPREAD ** 2) - behind / FRONT_M)
            weights[cell] += weight
            sums[cell] += weight * line.range
        })
    }
    return sums.map((sum, cell) => (weights[cell] < LEAST_WEIGHT ? 0 : sum / weights[cell]))
}

/** The image with each cell the mean of the cells about as far around it, 0 where too few are. */
function smoothed(image, width) {
    const height = image.length / width
    const out = new Float32Array(image.length)
    for (let cell = 0; cell < image.length; cell++) {
        const range = image[cell]
        if (range === 0) continue
        const row = Math.floor(cell / width)
        const column = cell % width
        let sum = 0
        let near = 0
        let all = 0
        for (let v = Math.max(0, row - SMOOTH_REACH); v <= Math.min(height - 1, row + SMOOTH_REACH); v++) {
            for (let u = Math.max(0, column - SMOOTH_REACH); u <= Math.min(width - 1, column + SMOOTH_REACH); u++) {
                const other = image[v * width + u]
                if (other === 0) continue
                all++
                if (Math.abs(other - range) >= SMOOTH_M) continue
                near++
                sum += other
            }
        }
        if (near >= FEWEST_NEIGHBOURS && near > all * NEIGHBOUR_SHARE) out[cell] = sum / near
    }
    return out
}

function trianglesOf(image, width, vertexAt) {
    const triangles = []
    const add = (...cells) => {
        const ranges = cells.map((cell) => image[cell])
        if (ranges.includes(0) || Math.max(...ranges) - Math.min(...ranges) > JOIN_M) return
        triangles.push(...cells.map((cell) => vertexAt[cell]))
    }
    for (let cell = 0; cell + width < image.length; cell++) {
        if (cell % width === width - 1) continue
        add(cell, cell + 1, cell + width)
        add(cell + 1, cell + width + 1, cell + width)
    }
    return triangles
}

/**
 * The surface through one person's points as seen from the sensor. Places where the sensor has no points, and steps
 * in depth, stay open.
 * @param {Float32Array} positions x, y and z of each point of the scan, metres in the sensor's frame, z up.
 * @param {number[]} indices The person's points.
 * @param {{p: number[], q: number[]}} pose Pose of the sensor in the frame of the result.
 * @returns {{positions: Float32Array, indices: Uint32Array}|null} x, y and z of each corner, metres, and the corners
 *   of each triangle; null when there are too few points for a surface.
 */
export function personSurface(positions, indices, pose) {
    if (indices.length < FEWEST_POINTS) return null
    const { middle, lines } = sightLines(positions, indices)
    const across = extentOf(lines.map((line) => line.azimuth))
    const up = extentOf(lines.map((line) => line.rise))
    const width = across.cells
    const image = smoothed(rangeImage(lines, across, up), width)

    const corners = []
    const vertexAt = new Int32Array(image.length)
    image.forEach((range, cell) => {
        if (range === 0) return
        const azimuth = middle + across.from + (cell % width) * STEP_RAD
        const rise = up.from + Math.floor(cell / width) * STEP_RAD
        const level = range * Math.cos(rise)
        vertexAt[cell] = corners.length / 3
        corners.push(...applyPose(pose, level * Math.cos(azimuth), level * Math.sin(azimuth), range * Math.sin(rise)))
    })
    const triangles = trianglesOf(image, width, vertexAt)
    return triangles.length === 0 ? null : { positions: new Float32Array(corners), indices: new Uint32Array(triangles) }
}

/**
 * Smooth normals of a surface.
 * @param {{positions: Float32Array, indices: Uint32Array}} surface From personSurface.
 * @returns {Float32Array} x, y and z for each corner, not of unit length; 0 for one in no triangle.
 */
export function surfaceNormals({ positions, indices }) {
    const normals = new Float32Array(positions.length)
    for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3]
        const ux = positions[b] - positions[a]
        const uy = positions[b + 1] - positions[a + 1]
        const uz = positions[b + 2] - positions[a + 2]
        const vx = positions[c] - positions[a]
        const vy = positions[c + 1] - positions[a + 1]
        const vz = positions[c + 2] - positions[a + 2]
        for (const corner of [a, b, c]) {
            normals[corner] += uy * vz - uz * vy
            normals[corner + 1] += uz * vx - ux * vz
            normals[corner + 2] += ux * vy - uy * vx
        }
    }
    return normals
}
