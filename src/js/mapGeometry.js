// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { invertRigidTransform } from './projection.js'

/**
 * Heading of an orientation.
 * @param {{x: number, y: number, z: number, w: number}} q Unit quaternion.
 * @returns {number} Rotation about +z in radians, counter-clockwise from +x.
 */
export function yawOf(q) {
    return Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z))
}

/**
 * Geometry of an occupancy grid in its own frame.
 * @param {{resolution: number, width: number, height: number,
 *   origin: {position: {x: number, y: number}, orientation: {x: number, y: number, z: number, w: number}}}} info
 *   Resolution in metres per cell; origin is the pose of the corner of cell (0, 0).
 * @returns {{width: number, height: number, resolution: number,
 *   cellToPoint: function(number, number): {x: number, y: number},
 *   pointToCell: function(number, number): ({col: number, row: number}|null),
 *   corners: function(): {x: number, y: number}[],
 *   contains: function(number, number): boolean,
 *   reachM: function(number, number): number}}
 *   reachM(x, y) is the distance in metres from a point to the grid corner farthest from it.
 */
export function gridFrame(info) {
    const { resolution, width, height, origin } = info
    const ox = origin.position.x
    const oy = origin.position.y
    const yaw = yawOf(origin.orientation)
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)

    const localToFrame = (lx, ly) => ({ x: ox + cos * lx - sin * ly, y: oy + sin * lx + cos * ly })
    const cellToPoint = (col, row) => localToFrame((col + 0.5) * resolution, (row + 0.5) * resolution)
    const pointToCell = (x, y) => {
        const dx = x - ox
        const dy = y - oy
        const col = Math.floor((cos * dx + sin * dy) / resolution)
        const row = Math.floor((-sin * dx + cos * dy) / resolution)
        if (col < 0 || row < 0 || col >= width || row >= height) return null
        return { col, row }
    }
    const corners = () => [
        localToFrame(0, 0),
        localToFrame(width * resolution, 0),
        localToFrame(width * resolution, height * resolution),
        localToFrame(0, height * resolution),
    ]
    const reachM = (x, y) => Math.max(...corners().map((p) => Math.hypot(p.x - x, p.y - y)))

    return { width, height, resolution, cellToPoint, pointToCell, corners, contains: (x, y) => pointToCell(x, y) !== null, reachM }
}

/**
 * Top-down map view: +x is up on the canvas, +y is left, with one uniform scale and the bounds centred.
 * @param {object} opts
 * @param {number} opts.widthPx Canvas width in pixels.
 * @param {number} opts.heightPx Canvas height in pixels.
 * @param {{minX: number, maxX: number, minY: number, maxY: number}} opts.bounds Metres, after viewMatrix is applied.
 * @param {number} [opts.marginPx=16] Margin around the bounds in pixels.
 * @param {Float64Array|null} [opts.viewMatrix=null] Column-major rigid 4x4 applied to world points (z = 0) first.
 * @returns {{scale: number,
 *   toCanvas: function(number, number): {px: number, py: number},
 *   toWorld: function(number, number): {x: number, y: number}}} scale is pixels per metre
 */
export function createMapView({ widthPx, heightPx, bounds, marginPx = 16, viewMatrix = null }) {
    const spanX = Math.max(bounds.maxX - bounds.minX, 1e-9)
    const spanY = Math.max(bounds.maxY - bounds.minY, 1e-9)
    const scale = Math.max(Math.min((widthPx - 2 * marginPx) / spanY, (heightPx - 2 * marginPx) / spanX), 1e-9)
    const midX = (bounds.minX + bounds.maxX) / 2
    const midY = (bounds.minY + bounds.maxY) / 2
    const inverse = viewMatrix ? invertRigidTransform(viewMatrix) : null
    const apply = (m, x, y) => ({
        x: m[0] * x + m[4] * y + m[12],
        y: m[1] * x + m[5] * y + m[13],
    })

    return {
        scale,
        toCanvas(x, y) {
            const p = viewMatrix ? apply(viewMatrix, x, y) : { x, y }
            return { px: widthPx / 2 - (p.y - midY) * scale, py: heightPx / 2 - (p.x - midX) * scale }
        },
        toWorld(px, py) {
            const p = { x: midX - (py - heightPx / 2) / scale, y: midY - (px - widthPx / 2) / scale }
            return inverse ? apply(inverse, p.x, p.y) : p
        },
    }
}

/**
 * Axis-aligned bounds of a point set.
 * @param {{x: number, y: number}[]} points
 * @returns {{minX: number, maxX: number, minY: number, maxY: number}}
 */
export function boundsOf(points) {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const p of points) {
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.y < minY) minY = p.y
        if (p.y > maxY) maxY = p.y
    }
    return { minX, maxX, minY, maxY }
}

/**
 * The part of a convex polygon ahead of a pose.
 * @param {{x: number, y: number}[]} points The polygon's corners in order.
 * @param {{x: number, y: number, yaw: number}} pose Metres and radians, counter-clockwise from +x.
 * @param {number} [behindM=0] Distance behind the pose that is kept, in metres.
 * @returns {{x: number, y: number}[]} The polygon cut along the line across the heading behindM behind the
 *   pose; empty when none of it is ahead of that line.
 */
export function aheadOf(points, pose, behindM = 0) {
    const cos = Math.cos(pose.yaw)
    const sin = Math.sin(pose.yaw)
    const ahead = (p) => (p.x - pose.x) * cos + (p.y - pose.y) * sin + behindM
    const out = []
    points.forEach((p, i) => {
        const q = points[(i + 1) % points.length]
        const dp = ahead(p)
        const dq = ahead(q)
        if (dp >= 0) out.push({ x: p.x, y: p.y })
        if (dp >= 0 !== dq >= 0) {
            const t = dp / (dp - dq)
            out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
        }
    })
    return out
}

/**
 * Outline of a circular sector centred on the heading: the apex followed by points along the arc.
 * @param {object} opts
 * @param {number} opts.fovRad Full opening angle in radians.
 * @param {number} opts.rangeM Radius in metres.
 * @param {{x: number, y: number}} [opts.origin] Apex in metres.
 * @param {number} [opts.yaw=0] Heading in radians, counter-clockwise from +x.
 * @param {number} [opts.arcSteps=32] Arc segments.
 * @returns {{x: number, y: number}[]} arcSteps + 2 points
 */
export function wedgePolygon({ fovRad, rangeM, origin = { x: 0, y: 0 }, yaw = 0, arcSteps = 32 }) {
    const points = [{ x: origin.x, y: origin.y }]
    for (let i = 0; i <= arcSteps; i++) {
        const a = yaw - fovRad / 2 + (fovRad * i) / arcSteps
        points.push({ x: origin.x + rangeM * Math.cos(a), y: origin.y + rangeM * Math.sin(a) })
    }
    return points
}

/**
 * View matrix that puts a pose at the origin with its heading along +x.
 * @param {{x: number, y: number, yaw: number}} pose Metres and radians, counter-clockwise from +x.
 * @returns {Float64Array} Column-major rigid 4x4, as createMapView's viewMatrix.
 */
export function headingUp(pose) {
    const cos = Math.cos(pose.yaw)
    const sin = Math.sin(pose.yaw)
    return new Float64Array([
        cos, -sin, 0, 0,
        sin, cos, 0, 0,
        0, 0, 1, 0,
        -(cos * pose.x + sin * pose.y), sin * pose.x - cos * pose.y, 0, 1,
    ])
}

/**
 * Whether a point lies inside a circular sector.
 * @param {number} x Metres.
 * @param {number} y Metres.
 * @param {{fovRad: number, rangeM: number, origin?: {x: number, y: number}, yaw?: number}} wedge Same meaning as wedgePolygon.
 * @returns {boolean}
 */
export function inWedge(x, y, { fovRad, rangeM, origin = { x: 0, y: 0 }, yaw = 0 }) {
    const dx = x - origin.x
    const dy = y - origin.y
    if (Math.hypot(dx, dy) > rangeM) return false
    let d = Math.atan2(dy, dx) - yaw
    d = Math.atan2(Math.sin(d), Math.cos(d))
    return Math.abs(d) <= fovRad / 2
}

/**
 * The sector the sensors see from the module, as wedgePolygon and inWedge options.
 * @param {{wedgeFovDeg: number, wedgeRangeM: (number|null)}} settings Degrees and metres; a null range means as
 *   far as the grid corner farthest from the module.
 * @param {{reachM: function(number, number): number}} gridInfoFrame A gridFrame result.
 * @param {{x: number, y: number, yaw: number}|null} pose Module position and heading, metres and radians.
 * @returns {{fovRad: number, rangeM: number, origin: {x: number, y: number}, yaw: number}|null} null without a pose.
 */
export function viewWedge(settings, gridInfoFrame, pose) {
    if (!pose) return null
    return {
        fovRad: (settings.wedgeFovDeg * Math.PI) / 180,
        rangeM: settings.wedgeRangeM ?? gridInfoFrame.reachM(pose.x, pose.y),
        origin: { x: pose.x, y: pose.y },
        yaw: pose.yaw,
    }
}
