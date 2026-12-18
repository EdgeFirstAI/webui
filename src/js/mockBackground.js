// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { invertRigidTransform, projectPolyline } from './projection.js'
import { circlePoints, imageFit } from './pathView.js'

const FLOOR_LINE_STEP_M = 1
const FLOOR_RANGE_M = 20

function horizonSide(cameraFromFloor, k) {
    const nx = cameraFromFloor[8]
    const ny = cameraFromFloor[9]
    const nz = cameraFromFloor[10]
    return (u, v) => (nx * (u - k.cx)) / k.fx + (ny * (v - k.cy)) / k.fy + nz
}

function groundPolygon(side, width, height) {
    const corners = [{ u: 0, v: 0 }, { u: width, v: 0 }, { u: width, v: height }, { u: 0, v: height }]
    const out = []
    for (let i = 0; i < corners.length; i++) {
        const a = corners[(i + corners.length - 1) % corners.length]
        const b = corners[i]
        const fa = side(a.u, a.v)
        const fb = side(b.u, b.v)
        if ((fa < 0) !== (fb < 0)) {
            const t = fa / (fa - fb)
            out.push({ u: a.u + t * (b.u - a.u), v: a.v + t * (b.v - a.v) })
        }
        if (fb < 0) out.push(b)
    }
    return out
}

function tracePolyline(ctx, fit, run, closed = false) {
    run.forEach((p, i) => {
        const c = fit.toCanvas(p)
        if (i === 0) ctx.moveTo(c.x, c.y)
        else ctx.lineTo(c.x, c.y)
    })
    if (closed) ctx.closePath()
}

function convexHull(points) {
    const sorted = [...points].sort((a, b) => a.u - b.u || a.v - b.v)
    if (sorted.length < 3) return sorted
    const cross = (o, a, b) => (a.u - o.u) * (b.v - o.v) - (a.v - o.v) * (b.u - o.u)
    const half = (list) => {
        const out = []
        for (const p of list) {
            while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop()
            out.push(p)
        }
        out.pop()
        return out
    }
    return [...half(sorted), ...half([...sorted].reverse())]
}

function drawFloorLines(ctx, fit, s) {
    const cx = Math.round(s.eye.x)
    const cy = Math.round(s.eye.y)
    ctx.beginPath()
    for (let d = -FLOOR_RANGE_M; d <= FLOOR_RANGE_M; d += FLOOR_LINE_STEP_M) {
        const lines = [
            [{ x: cx + d, y: cy - FLOOR_RANGE_M }, { x: cx + d, y: cy + FLOOR_RANGE_M }],
            [{ x: cx - FLOOR_RANGE_M, y: cy + d }, { x: cx + FLOOR_RANGE_M, y: cy + d }],
        ]
        for (const line of lines) {
            for (const run of projectPolyline(s.m, s.k, line)) tracePolyline(ctx, fit, run)
        }
    }
    ctx.strokeStyle = s.colors.floorLine
    ctx.lineWidth = 1
    ctx.stroke()
}

function drawDisc(ctx, fit, s, disc) {
    const bottom = circlePoints(disc, disc.radius, 0)
    const top = circlePoints(disc, disc.radius, disc.heightM)
    const pixels = []
    const topRuns = projectPolyline(s.m, s.k, [...top, top[0]])
    for (const run of [...projectPolyline(s.m, s.k, [...bottom, bottom[0]]), ...topRuns]) pixels.push(...run)
    bottom.forEach((b, i) => {
        for (const run of projectPolyline(s.m, s.k, [b, top[i]])) pixels.push(...run)
    })
    const hull = convexHull(pixels)
    if (hull.length < 3) return
    const label = disc.classId === null ? null : s.labels[disc.classId]
    const color = label === 'person' ? s.colors.person : s.colors.other
    ctx.beginPath()
    tracePolyline(ctx, fit, hull, true)
    ctx.fillStyle = color
    ctx.fill()
    ctx.strokeStyle = s.colors.edge
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.beginPath()
    for (const run of topRuns) tracePolyline(ctx, fit, run)
    ctx.stroke()
}

/**
 * Paint a stand-in camera image: sky, ground, floor lines every 1 m out to 20 m and each disc as an upright
 * cylinder filled by class colour, nearest last, all through the pinhole projection. Fills the canvas outside
 * the image, which is fitted to the canvas by imageFit, with the letterbox colour.
 * @param {CanvasRenderingContext2D} ctx Drawn in the units of its current transform.
 * @param {{widthPx: number, heightPx: number}} size Canvas size in those units.
 * @param {{truth: {discs: {x: number, y: number, radius: number, heightM: number, classId: (number|null)}[]},
 *   cameraFromFloor: Float64Array, k: {fx: number, fy: number, cx: number, cy: number}, imageWidth: number,
 *   imageHeight: number, labels: string[]}} scene Discs in metres in the floor's frame (z = 0 is the floor);
 *   cameraFromFloor maps that frame to the camera optical frame; labels names each classId.
 * @param {{letterbox: string, sky: string, ground: string, floorLine: string, edge: string, person: string,
 *   other: string}} colors CSS colours.
 */
export function paintMockBackground(ctx, size, { truth, cameraFromFloor, k, imageWidth, imageHeight, labels }, colors) {
    const fit = imageFit(size, imageWidth, imageHeight)
    ctx.fillStyle = colors.letterbox
    ctx.fillRect(0, 0, size.widthPx, size.heightPx)
    ctx.save()
    ctx.beginPath()
    ctx.rect(fit.x, fit.y, fit.width, fit.height)
    ctx.clip()
    ctx.fillStyle = colors.sky
    ctx.fillRect(fit.x, fit.y, fit.width, fit.height)

    const side = horizonSide(cameraFromFloor, k)
    const ground = groundPolygon(side, imageWidth, imageHeight)
    if (ground.length >= 3) {
        ctx.beginPath()
        tracePolyline(ctx, fit, ground, true)
        ctx.fillStyle = colors.ground
        ctx.fill()
    }

    const eyeMatrix = invertRigidTransform(cameraFromFloor)
    const eye = { x: eyeMatrix[12], y: eyeMatrix[13] }
    const s = { m: cameraFromFloor, k, eye, labels, colors }
    drawFloorLines(ctx, fit, s)

    const discs = [...truth.discs].sort((a, b) => Math.hypot(b.x - eye.x, b.y - eye.y) - Math.hypot(a.x - eye.x, a.y - eye.y))
    for (const disc of discs) drawDisc(ctx, fit, s, disc)
    ctx.restore()
}
