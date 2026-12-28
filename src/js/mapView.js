// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { aheadOf, boundsOf, createMapView, headingUp, viewWedge, wedgePolygon } from './mapGeometry.js'
import { gridToRgba, isRemembered } from './gridImage.js'

const SCALE_STEPS_M = [0.5, 1, 2, 5, 10, 20, 50, 100]
const SCALE_MIN_GAP_PX = 48
const OBSTACLE_MIN_RADIUS_M = 0.2
const GOAL_RADIUS_M = 0.3
const GOAL_MIN_RADIUS_PX = 6
const FONT = '12px system-ui, sans-serif'
const GREY = [128, 128, 128]
const STALE_GRID_ALPHA = 0.4
const VIEW_BEHIND_M = 0.5
const PLAN_SHORT_DASH_PX = [8, 6]
const VIEW_MARGIN_PX = 16

const caches = new WeakMap()

function rgbOf(color) {
    const s = String(color ?? '').trim()
    let m = /^#([0-9a-f]{6})$/i.exec(s)
    if (m) {
        const n = parseInt(m[1], 16)
        return [n >> 16, (n >> 8) & 255, n & 255]
    }
    m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s)
    if (m) return m.slice(1).map((h) => parseInt(h + h, 16))
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s)
    if (m) return m.slice(1).map(Number)
    return [...GREY]
}

function cacheFor(ctx) {
    let cache = caches.get(ctx)
    if (!cache) {
        cache = { canvas: null, image: null, grid: null, age: null, colors: null, palette: null, hiddenGrid: null, hiddenAge: null, hiddenPath: null }
        caches.set(ctx, cache)
    }
    return cache
}

const browserCanvas = (width, height) => new OffscreenCanvas(width, height)

function gridImage(cache, grid, age, colors, createCanvas) {
    const { width, height } = grid.info
    if (!cache.canvas || cache.canvas.width !== width || cache.canvas.height !== height) {
        cache.canvas = createCanvas(width, height)
        cache.image = cache.canvas.getContext('2d').createImageData(width, height)
        cache.grid = null
    }
    if (cache.colors !== colors) {
        cache.colors = colors
        cache.palette = {
            free: rgbOf(colors.free),
            remembered: rgbOf(colors.remembered),
            occupied: rgbOf(colors.occupied),
            unknown: rgbOf(colors.unknown),
        }
        cache.grid = null
    }
    if (cache.grid !== grid || cache.age !== age) {
        cache.grid = grid
        cache.age = age
        cache.image.data.set(gridToRgba({ data: grid.data, width, height }, cache.palette, age))
        cache.canvas.getContext('2d').putImageData(cache.image, 0, 0)
    }
    return cache.canvas
}

function hiddenOutline(cache, grid, age, width, height) {
    if (cache.hiddenGrid === grid && cache.hiddenAge === age) return cache.hiddenPath
    const hidden = (c, r) => c >= 0 && r >= 0 && c < width && r < height && isRemembered(grid.data[r * width + c], age?.[r * width + c])
    let path = null
    const edge = (x0, y0, x1, y1) => {
        path ??= new Path2D()
        path.moveTo(x0, y0)
        path.lineTo(x1, y1)
    }
    for (let r = 0; r < height; r++) {
        for (let c = 0; c < width; c++) {
            if (!hidden(c, r)) continue
            if (!hidden(c, r - 1)) edge(c, r, c + 1, r)
            if (!hidden(c, r + 1)) edge(c, r + 1, c + 1, r + 1)
            if (!hidden(c - 1, r)) edge(c, r, c, r + 1)
            if (!hidden(c + 1, r)) edge(c + 1, r, c + 1, r + 1)
        }
    }
    cache.hiddenGrid = grid
    cache.hiddenAge = age
    cache.hiddenPath = path
    return path
}

function cellTransform(view, frame) {
    const [c0, c1, , c3] = frame.corners().map((p) => view.toCanvas(p.x, p.y))
    return [
        (c1.px - c0.px) / frame.width, (c1.py - c0.py) / frame.width,
        (c3.px - c0.px) / frame.height, (c3.py - c0.py) / frame.height,
        c0.px, c0.py,
    ]
}

function tracePath(ctx, view, points, closed = false) {
    ctx.beginPath()
    points.forEach((p, i) => {
        const { px, py } = view.toCanvas(p.x, p.y)
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
    })
    if (closed) ctx.closePath()
}

function circle(ctx, view, p, radiusPx) {
    const { px, py } = view.toCanvas(p.x, p.y)
    ctx.beginPath()
    ctx.arc(px, py, radiusPx, 0, 2 * Math.PI)
}

const classColor = (label, colors) => (label === 'person' ? colors.person : colors.other)

function drawHidden(ctx, view, s) {
    const { width, height, resolution } = s.frame
    const path = hiddenOutline(s.cache, s.vm.grid, s.vm.age, width, height)
    if (!path) return
    ctx.save()
    ctx.transform(...s.cellMatrix)
    ctx.strokeStyle = s.colors.wedge
    ctx.lineWidth = 1.5 / (resolution * view.scale)
    ctx.stroke(path)
    ctx.restore()
}

function drawPoints(ctx, view, s) {
    for (const p of s.vm.points) {
        const label = p.classId === null ? null : s.vm.labels[p.classId]
        ctx.fillStyle = classColor(label, s.colors)
        const { px, py } = view.toCanvas(p.x, p.y)
        ctx.fillRect(px - 1.5, py - 1.5, 3, 3)
    }
}

function drawObstacles(ctx, view, s) {
    ctx.font = FONT
    ctx.textBaseline = 'middle'
    for (const o of s.vm.obstacles) {
        const color = classColor(o.label, s.colors)
        const radiusPx = Math.max(o.size / 2, OBSTACLE_MIN_RADIUS_M) * view.scale
        circle(ctx, view, o.position, radiusPx)
        ctx.globalAlpha = 0.35
        ctx.fillStyle = color
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.stroke()
        const { px, py } = view.toCanvas(o.position.x, o.position.y)
        ctx.fillStyle = s.colors.text
        ctx.fillText(o.label, px + radiusPx + 4, py)
    }
}

function drawPlan(ctx, view, s) {
    if (s.vm.plan.length < 2) return
    tracePath(ctx, view, s.vm.plan)
    if (s.vm.planIncomplete) ctx.setLineDash(PLAN_SHORT_DASH_PX)
    ctx.strokeStyle = s.colors.plan
    ctx.lineWidth = 3
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.stroke()
}

function drawCorridor(ctx, view, s) {
    if (s.vm.corridor.length < 3) return
    tracePath(ctx, view, s.vm.corridor, true)
    ctx.globalAlpha = 0.15
    ctx.fillStyle = s.colors.corridor
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = s.colors.corridor
    ctx.lineWidth = 1.5
    ctx.stroke()
}

function drawGoal(ctx, view, s) {
    const { goal } = s.vm
    if (!goal) return
    const radiusPx = Math.max(GOAL_RADIUS_M * view.scale, GOAL_MIN_RADIUS_PX)
    circle(ctx, view, goal, radiusPx)
    ctx.strokeStyle = s.colors.goal
    ctx.lineWidth = 2.5
    ctx.stroke()
    circle(ctx, view, goal, 2.5)
    ctx.fillStyle = s.colors.goal
    ctx.fill()
}

function drawFootprint(ctx, view, s) {
    const { pose } = s
    if (!pose) return
    const half = s.settings.footprintWidthM / 2
    const cos = Math.cos(pose.yaw)
    const sin = Math.sin(pose.yaw)
    const at = (fx, fy) => ({ x: pose.x + cos * fx - sin * fy, y: pose.y + sin * fx + cos * fy })
    tracePath(ctx, view, [at(half, half), at(half, -half), at(-half, -half), at(-half, half)], true)
    ctx.strokeStyle = s.colors.text
    ctx.lineWidth = 1.5
    ctx.stroke()
    const tipM = half + 8 / view.scale
    tracePath(ctx, view, [at(tipM, 0), at(half * 0.2, half * 0.6), at(half * 0.2, -half * 0.6)], true)
    ctx.fillStyle = s.colors.text
    ctx.fill()
}

function drawWedge(ctx, view, s) {
    if (!s.pose) return
    tracePath(ctx, view, wedgePolygon(s.wedge), true)
    ctx.globalAlpha = 0.08
    ctx.fillStyle = s.colors.wedge
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = s.colors.wedge
    ctx.lineWidth = 1.5
    ctx.stroke()
}

function drawScale(ctx, view, s) {
    if (!s.pose) return
    const step = SCALE_STEPS_M.find((m) => m * view.scale >= SCALE_MIN_GAP_PX) ?? SCALE_STEPS_M.at(-1)
    ctx.font = FONT
    ctx.textBaseline = 'top'
    ctx.strokeStyle = s.colors.text
    ctx.fillStyle = s.colors.text
    ctx.lineWidth = 1
    ctx.globalAlpha = 0.5
    for (let r = step; r <= s.wedge.rangeM + 1e-9; r += step) {
        const arc = wedgePolygon({ ...s.wedge, rangeM: r }).slice(1)
        tracePath(ctx, view, arc)
        ctx.stroke()
        const { px, py } = view.toCanvas(arc[0].x, arc[0].y)
        ctx.fillText(`${r} m`, px + 3, py + 2)
    }
    ctx.globalAlpha = 1
}

function drawExtent(ctx, view, s) {
    tracePath(ctx, view, s.outline, true)
    ctx.setLineDash([6, 4])
    ctx.strokeStyle = s.colors.text
    ctx.globalAlpha = 0.6
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1
}

function viewArea(frame, module, widthPx, heightPx) {
    const corners = frame.corners()
    if (!module) return { outline: corners, bounds: boundsOf(corners), cut: false, viewMatrix: null }
    const viewMatrix = headingUp(module)
    const turned = (p) => ({
        x: viewMatrix[0] * p.x + viewMatrix[4] * p.y + viewMatrix[12],
        y: viewMatrix[1] * p.x + viewMatrix[5] * p.y + viewMatrix[13],
    })
    const ahead = aheadOf(corners, module, VIEW_BEHIND_M)
    if (ahead.length < 3) return { outline: corners, bounds: boundsOf(corners.map(turned)), cut: false, viewMatrix }
    const bounds = boundsOf(ahead.map(turned))
    const acrossPx = widthPx - 2 * VIEW_MARGIN_PX
    const alongPx = heightPx - 2 * VIEW_MARGIN_PX
    const scale = Math.min(acrossPx / Math.max(bounds.maxY - bounds.minY, 1e-9), alongPx / Math.max(bounds.maxX - bounds.minX, 1e-9))
    bounds.maxX = bounds.minX + alongPx / scale
    return { outline: ahead, bounds, cut: true, viewMatrix }
}

const LAYERS = [
    ['hidden', drawHidden],
    ['points', drawPoints],
    ['obstacles', drawObstacles],
    ['plan', drawPlan],
    ['corridor', drawCorridor],
    ['goal', drawGoal],
    ['footprint', drawFootprint],
    ['wedge', drawWedge],
    ['scale', drawScale],
    ['extent', drawExtent],
]

/**
 * Draw the map from above, the module's heading up. The view fits the part of the grid ahead of the module,
 * from 0.5 m behind it, and only that part of the grid is drawn; where the canvas is taller than that part, the
 * room left over is ahead of it. The view fits the whole grid, centred, when none of the grid is ahead of the
 * module, and with +x of the grid's frame up when there is no module pose.
 * @param {CanvasRenderingContext2D} ctx Drawn in the units of its current transform.
 * @param {{widthPx: number, heightPx: number}} size Canvas size in those units.
 * @param {object} viewModel From navState's view, positions in the grid's frame; the grid is drawn faded while
 *   mapStale is true.
 * @param {{layers: Object<string, boolean>, wedgeFovDeg: number, wedgeRangeM: (number|null),
 *   footprintWidthM: number}} settings Layer toggles and wedge and footprint sizes, degrees and metres.
 * @param {{free: string, remembered: string, occupied: string, unknown: string, plan: string,
 *   corridor: string, goal: string, wedge: string, person: string, other: string, text: string}} colors CSS colours.
 * @param {function(number, number): {width: number, height: number, getContext: function(string): object}}
 *   [createCanvas] Makes the offscreen canvas the grid image is built in, from its width and height in pixels; an
 *   OffscreenCanvas by default.
 * @returns {object|null} The createMapView result used, or null when there is no grid.
 */
export function drawMap(ctx, { widthPx, heightPx }, viewModel, settings, colors, createCanvas = browserCanvas) {
    ctx.clearRect(0, 0, widthPx, heightPx)
    const { grid, gridInfoFrame: frame } = viewModel
    if (!grid || !frame) {
        ctx.font = FONT
        ctx.fillStyle = colors.text
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('No map', widthPx / 2, heightPx / 2)
        ctx.textAlign = 'start'
        return null
    }

    const area = viewArea(frame, viewModel.module, widthPx, heightPx)
    const view = createMapView({ widthPx, heightPx, bounds: area.bounds, marginPx: VIEW_MARGIN_PX, viewMatrix: area.viewMatrix })
    const cache = cacheFor(ctx)
    const cellMatrix = cellTransform(view, frame)
    const image = gridImage(cache, grid, viewModel.age, colors, createCanvas)
    ctx.save()
    if (area.cut) {
        tracePath(ctx, view, area.outline, true)
        ctx.clip()
    }
    ctx.transform(...cellMatrix)
    ctx.imageSmoothingEnabled = false
    if (viewModel.mapStale) ctx.globalAlpha = STALE_GRID_ALPHA
    ctx.drawImage(image, 0, 0)
    ctx.restore()

    const scene = {
        vm: viewModel,
        settings,
        colors,
        frame,
        outline: area.outline,
        cache,
        cellMatrix,
        pose: viewModel.module,
        wedge: viewWedge(settings, frame, viewModel.module),
    }
    for (const [name, draw] of LAYERS) {
        if (!settings.layers[name]) continue
        ctx.save()
        draw(ctx, view, scene)
        ctx.restore()
    }
    return view
}
