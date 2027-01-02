// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { imageToFloor, projectPolygon, projectPolyline, projectToImage } from './projection.js'
import { cleanPath, curveShift, ribbonQuads, splitPath } from './ribbon.js'
import { isRemembered } from './gridImage.js'
import { reasonLines } from './navReasons.js'
import { solidLength } from './routeStrip.js'

const SOLID_ALPHA = 0.75
const FADED_ALPHA = 0.3
const GOAL_RADIUS_M = 0.3
const CIRCLE_SEGMENTS = 32
const DASH_PX = [12, 8]

/** Width of the plan's ribbon on the floor, metres. */
export const RIBBON_WIDTH_M = 0.3
/** How many times as far from the straight line between its ends the plan's ribbon is drawn. */
export const CURVE_GAIN = 2
/** The most a ribbon point is moved from its place on the plan, metres. */
export const CURVE_ADDED_MAX_M = 0.5

const BANNERS = {
    no_goal: 'No goal',
    planning: 'Planning',
    replanning: 'Replanning',
    no_path: 'No path',
    goal_blocked: 'Goal blocked',
    goal_refused: 'Goal refused',
    at_target: 'At target',
    stale: 'Stale',
    no_data: 'No data',
}

/**
 * Text of the planner state banner.
 * @param {{plannerState: string, planIncomplete: (boolean|undefined), plan: ({x: number, y: number}[]|undefined),
 *   goal: ({x: number, y: number}|null|undefined), status: (object|null|undefined)}} viewModel
 * @returns {string|null} The sentence of the planner's reason when reasonLines gives one. Otherwise, for an
 *   incomplete plan, that it is incomplete and, when there is a goal, how far from it the plan ends; otherwise
 *   the state's text, null when the state is 'following' or has no banner.
 */
export function bannerText({ plannerState, planIncomplete, plan, goal, status }) {
    const reason = reasonLines(plannerState, status).text
    if (reason) return reason
    if (!planIncomplete) return BANNERS[plannerState] ?? null
    if (!goal) return 'Path incomplete'
    const end = plan[plan.length - 1]
    return `Path incomplete: ends ${Math.hypot(goal.x - end.x, goal.y - end.y).toFixed(1)} m from the goal`
}

/**
 * Fit of a camera image in a canvas: scaled to fit keeping its aspect ratio, centred.
 * @param {{widthPx: number, heightPx: number}} size Canvas size.
 * @param {number} imageWidth Image width in pixels.
 * @param {number} imageHeight Image height in pixels.
 * @returns {{scale: number, x: number, y: number, width: number, height: number,
 *   toCanvas: function({u: number, v: number}): {x: number, y: number},
 *   toImage: function(number, number): {u: number, v: number}}}
 *   x, y, width and height are the image rectangle in canvas units.
 */
export function imageFit({ widthPx, heightPx }, imageWidth, imageHeight) {
    const scale = Math.min(widthPx / imageWidth, heightPx / imageHeight)
    const width = imageWidth * scale
    const height = imageHeight * scale
    const x = (widthPx - width) / 2
    const y = (heightPx - height) / 2
    return {
        scale, x, y, width, height,
        toCanvas: (p) => ({ x: x + p.u * scale, y: y + p.v * scale }),
        toImage: (px, py) => ({ u: (px - x) / scale, v: (py - y) / scale }),
    }
}

/**
 * Points on a floor circle.
 * @param {{x: number, y: number}} centre Metres.
 * @param {number} radiusM Metres.
 * @param {number} [z] Height in metres.
 * @returns {{x: number, y: number, z: number}[]}
 */
export function circlePoints(centre, radiusM, z = 0) {
    const out = []
    for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
        const a = (2 * Math.PI * i) / CIRCLE_SEGMENTS
        out.push({ x: centre.x + radiusM * Math.cos(a), y: centre.y + radiusM * Math.sin(a), z })
    }
    return out
}

function addPolygon(ctx, fit, pixels) {
    if (pixels.length < 3) return
    pixels.forEach((p, i) => {
        const c = fit.toCanvas(p)
        if (i === 0) ctx.moveTo(c.x, c.y)
        else ctx.lineTo(c.x, c.y)
    })
    ctx.closePath()
}

function addPolylines(ctx, fit, runs) {
    for (const run of runs) {
        run.forEach((p, i) => {
            const c = fit.toCanvas(p)
            if (i === 0) ctx.moveTo(c.x, c.y)
            else ctx.lineTo(c.x, c.y)
        })
    }
}

/**
 * Whether the floor at a point is seen now or only remembered.
 * @param {object} viewModel From navState's view.
 * @returns {function({x: number, y: number}): string} 'remembered' or 'seen', for a point in the grid's frame,
 *   metres; 'seen' outside the grid.
 */
export function rememberedTest(viewModel) {
    const { age, grid, gridInfoFrame } = viewModel
    if (!gridInfoFrame) return () => 'seen'
    return (p) => {
        const cell = gridInfoFrame.pointToCell(p.x, p.y)
        if (!cell) return 'seen'
        const i = cell.row * gridInfoFrame.width + cell.col
        return isRemembered(grid?.data?.[i], age?.[i]) ? 'remembered' : 'seen'
    }
}

function quadRuns(points, widthM, kindOf, shift) {
    const path = cleanPath(points)
    const runs = []
    ribbonQuads(path.map(shift), widthM).forEach((quad, i) => {
        const kind = kindOf(path[i + 1])
        const last = runs[runs.length - 1]
        if (last && last.kind === kind) last.quads.push(quad)
        else runs.push({ kind, quads: [quad] })
    })
    return runs
}

function drawRibbonPart(ctx, s, points, alpha) {
    for (const { kind, quads } of quadRuns(points, RIBBON_WIDTH_M, s.kindOf, s.shift)) {
        ctx.beginPath()
        for (const quad of quads) addPolygon(ctx, s.fit, projectPolygon(s.m, s.k, s.onFloor(quad)))
        ctx.globalAlpha = alpha
        ctx.fillStyle = s.colors.plan
        ctx.fill()
        if (kind !== 'remembered') continue
        const left = [quads[0][0], ...quads.map((q) => q[1])]
        const right = [quads[0][3], ...quads.map((q) => q[2])]
        ctx.beginPath()
        addPolylines(ctx, s.fit, [...projectPolyline(s.m, s.k, s.onFloor(left)), ...projectPolyline(s.m, s.k, s.onFloor(right))])
        ctx.globalAlpha = 1
        ctx.setLineDash(DASH_PX)
        ctx.lineWidth = 3
        ctx.strokeStyle = s.colors.text
        ctx.stroke()
        ctx.setLineDash([])
    }
}

function drawRibbon(ctx, s) {
    const { plan } = s.vm
    const solidM = solidLength(s.vm)
    if (plan.length < 2 || solidM === null) return
    const { head, tail } = splitPath(plan, solidM)
    if (head.length > 1) drawRibbonPart(ctx, s, head, SOLID_ALPHA)
    if (tail.length > 1) drawRibbonPart(ctx, s, tail, FADED_ALPHA)
}

function drawCorridor(ctx, s) {
    if (s.vm.corridor.length < 3) return
    ctx.beginPath()
    addPolygon(ctx, s.fit, projectPolygon(s.m, s.k, s.onFloor(s.vm.corridor)))
    ctx.strokeStyle = s.colors.corridor
    ctx.lineWidth = 2
    ctx.stroke()
}

function drawPoints(ctx, s) {
    const { points, labels } = s.vm
    for (const p of points) {
        const pixel = projectToImage(s.m, s.k, p.x, p.y, p.z ?? 0)
        if (!pixel) continue
        const c = s.fit.toCanvas(pixel)
        ctx.fillStyle = p.classId !== null && labels[p.classId] === 'person' ? s.colors.person : s.colors.other
        ctx.fillRect(c.x - 2, c.y - 2, 4, 4)
    }
}

function drawGoal(ctx, s) {
    const { goal } = s.vm
    if (!goal) return
    ctx.beginPath()
    addPolygon(ctx, s.fit, projectPolygon(s.m, s.k, circlePoints(goal, GOAL_RADIUS_M, s.floorZ)))
    ctx.globalAlpha = 0.35
    ctx.fillStyle = s.colors.goal
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = s.colors.goal
    ctx.lineWidth = 3
    ctx.stroke()
}

/**
 * Draw the plan, goal, corridor and obstacle points over the camera image, which is fitted to the canvas by
 * imageFit. Draws nothing outside the image rectangle and does not clear the canvas.
 * @param {CanvasRenderingContext2D} ctx Drawn in the units of its current transform.
 * @param {{widthPx: number, heightPx: number}} size Canvas size in those units.
 * @param {object} viewModel From navState's view, positions in metres in the grid's frame. The plan, corridor
 *   and goal are drawn at the height floorZ (0 when absent); obstacle points at their own.
 * @param {{layers: Object<string, boolean>, curveGain?: number, ribbon?: boolean}} settings Plan, goal, corridor
 *   and points toggles; false in `ribbon` leaves out the plan's ribbon (drawn by default); how many times as far from the straight line between its ends the plan's ribbon is drawn
 *   (CURVE_GAIN by default), each point moved by no more than CURVE_ADDED_MAX_M. The ribbon is RIBBON_WIDTH_M
 *   wide; floor remembered or seen is taken where the plan is.
 * @param {{plan: string, corridor: string, goal: string, person: string, other: string, text: string}} colors
 *   CSS colours.
 * @returns {{floorAt: function(number, number): ({x: number, y: number}|null)}|null} floorAt maps a canvas point
 *   to the floor, at the height floorZ, in the grid's frame, metres; null outside the image or above the horizon. null when there is
 *   no camera or grid, or the camera's frame is not connected to the grid's frame.
 */
export function drawPath(ctx, size, viewModel, settings, colors) {
    const { camera, grid, frames } = viewModel
    if (!camera || !grid) return null
    const drawingFrame = grid.header.frameId
    const m = frames.matrix(camera.frameId, drawingFrame)
    const mFrameFromCamera = frames.matrix(drawingFrame, camera.frameId)
    if (!m || !mFrameFromCamera) return null

    const fit = imageFit(size, camera.width, camera.height)
    const shift = curveShift(viewModel.plan, settings.curveGain ?? CURVE_GAIN, CURVE_ADDED_MAX_M)
    const floorZ = viewModel.floorZ ?? 0
    const onFloor = (points) => points.map((p) => ({ x: p.x, y: p.y, z: floorZ }))
    const s = { vm: viewModel, m, k: camera.k, fit, colors, shift, kindOf: rememberedTest(viewModel), floorZ, onFloor }
    ctx.save()
    ctx.beginPath()
    ctx.rect(fit.x, fit.y, fit.width, fit.height)
    ctx.clip()
    ctx.lineJoin = 'round'
    if (settings.layers.corridor) drawCorridor(ctx, s)
    if (settings.layers.plan && settings.ribbon !== false) drawRibbon(ctx, s)
    if (settings.layers.goal) drawGoal(ctx, s)
    if (settings.layers.points) drawPoints(ctx, s)
    ctx.restore()

    return {
        floorAt(px, py) {
            const { u, v } = fit.toImage(px, py)
            if (u < 0 || v < 0 || u > camera.width || v > camera.height) return null
            return imageToFloor(mFrameFromCamera, camera.k, u, v, floorZ)
        },
    }
}
