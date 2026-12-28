// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawMap } from '../../src/js/mapView.js'
import { gridFrame } from '../../src/js/mapGeometry.js'

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

globalThis.Path2D ??= class {
    moveTo() {}
    lineTo() {}
}

const SIZE = { widthPx: 800, heightPx: 600 }
const LAYER_NAMES = ['hidden', 'points', 'obstacles', 'plan', 'corridor', 'goal', 'footprint', 'wedge', 'scale', 'extent']
const COLORS = {
    free: '#ffffff', remembered: '#008000', occupied: '#000000', unknown: '#808080',
    plan: 'plan', corridor: 'corridor', goal: 'goal', wedge: 'wedge', person: 'person', other: 'other', text: 'text',
}
const yawQ = (yaw) => ({ x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) })

function settings(off = []) {
    const layers = Object.fromEntries(LAYER_NAMES.map((name) => [name, !off.includes(name)]))
    return { layers, wedgeFovDeg: 120, wedgeRangeM: null, footprintWidthM: 0.6 }
}

function recorder() {
    const calls = []
    const ctx = new Proxy({}, {
        get: (target, prop) => (prop in target ? target[prop] : (...args) => calls.push({ op: prop, args })),
        set: (target, prop, value) => {
            target[prop] = value
            return true
        },
    })
    return { ctx, calls }
}

function canvasFactory() {
    const made = { canvases: 0, puts: 0 }
    const create = (width, height) => {
        made.canvases++
        const context = {
            createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: () => {
                made.puts++
            },
        }
        return { width, height, getContext: () => context }
    }
    return { made, create }
}

function grid({ width = 200, height = 200, resolution = 0.1, x = -2, y = -10, yaw = 0, fill = 0 } = {}) {
    const info = { resolution, width, height, origin: { position: { x, y, z: 0 }, orientation: yawQ(yaw) } }
    return { header: { frameId: 'base_footprint' }, info, data: new Int8Array(width * height).fill(fill) }
}

function viewModel(g = grid(), extra = {}) {
    return {
        grid: g,
        gridInfoFrame: gridFrame(g.info),
        mapStale: false,
        age: null,
        module: null,
        points: [],
        labels: [],
        obstacles: [],
        plan: [],
        corridor: [],
        goal: null,
        ...extra,
    }
}

function fullViewModel() {
    const g = grid()
    const age = new Float32Array(g.info.width * g.info.height)
    age.fill(2, 0, 400)
    return viewModel(g, {
        age,
        module: { x: 0, y: 0, yaw: 0 },
        points: [{ x: 4, y: 0, z: 1, classId: 0 }],
        labels: ['person'],
        obstacles: [{ id: 1, classId: 0, label: 'person', position: { x: 4, y: 0 }, size: 0.6, distance: 4, speed: null }],
        plan: [{ x: 0, y: 0 }, { x: 5, y: 0 }],
        corridor: [{ x: 0, y: -0.3 }, { x: 5, y: -0.3 }, { x: 5, y: 0.3 }, { x: 0, y: 0.3 }],
        goal: { x: 5, y: 0 },
    })
}

function draw(vm, opts = {}) {
    const { ctx, calls } = recorder()
    const factory = opts.factory ?? canvasFactory()
    const view = drawMap(opts.ctx ?? ctx, SIZE, vm, opts.settings ?? settings(), opts.colors ?? COLORS, factory.create)
    return { view, calls, factory }
}

function cellMatrix(calls) {
    const at = calls.findIndex((c) => c.op === 'drawImage')
    assert.ok(at > 0)
    return calls.slice(0, at).filter((c) => c.op === 'transform').at(-1).args
}

test('drawMap returns null and says so with no grid', () => {
    const { view, calls } = draw({ ...viewModel(), grid: null, gridInfoFrame: null })
    assert.equal(view, null)
    assert.deepEqual(calls.filter((c) => c.op === 'fillText').map((c) => c.args[0]), ['No map'])
    assert.equal(calls.some((c) => c.op === 'drawImage'), false)
})

test('cell (0, 0) lands on the grid\'s first corner with +x up and +y left', () => {
    const { view, calls } = draw(viewModel())
    const [a, b, c, d, e, f] = cellMatrix(calls)
    const corner = view.toCanvas(-2, -10)
    close(e, corner.px)
    close(f, corner.py)
    const step = 0.1 * view.scale
    close(a, 0)
    close(b, -step)
    close(c, -step)
    close(d, 0)
})

test('a grid whose origin is rotated 90 degrees runs its columns left and its rows down', () => {
    const { view, calls } = draw(viewModel(grid({ width: 100, height: 60, x: 3, y: -4, yaw: Math.PI / 2 })))
    const [a, b, c, d, e, f] = cellMatrix(calls)
    const corner = view.toCanvas(3, -4)
    close(e, corner.px)
    close(f, corner.py)
    const step = 0.1 * view.scale
    close(a, -step)
    close(b, 0)
    close(c, 0)
    close(d, step)
})

test('the grid image is rebuilt for a new grid, size or colours, and only then', () => {
    const { ctx } = recorder()
    const factory = canvasFactory()
    const first = viewModel()
    draw(first, { ctx, factory })
    assert.deepEqual(factory.made, { canvases: 1, puts: 1 })
    draw(first, { ctx, factory })
    assert.deepEqual(factory.made, { canvases: 1, puts: 1 })
    draw(first, { ctx, factory, colors: { ...COLORS } })
    assert.deepEqual(factory.made, { canvases: 1, puts: 2 })
    const colors = { ...COLORS }
    draw(viewModel(grid({ fill: 100 })), { ctx, factory, colors })
    assert.deepEqual(factory.made, { canvases: 1, puts: 3 })
    draw(viewModel(grid({ width: 120 })), { ctx, factory, colors })
    assert.deepEqual(factory.made, { canvases: 2, puts: 4 })
})

test('a stale map draws the grid faded', () => {
    const { ctx } = recorder()
    let alphaAtDraw = null
    const watched = new Proxy(ctx, {
        get: (target, prop) => (prop === 'drawImage' ? () => {
            alphaAtDraw = target.globalAlpha
        } : target[prop]),
    })
    draw(viewModel(grid(), { mapStale: true }), { ctx: watched })
    assert.ok(alphaAtDraw > 0 && alphaAtDraw < 1, `${alphaAtDraw}`)
})

test('the module marker is drawn at the view model\'s module', () => {
    const module = { x: 3, y: 1.5, yaw: 0.4 }
    const only = settings(LAYER_NAMES.filter((name) => name !== 'footprint'))
    const { view, calls } = draw(viewModel(grid(), { module }), { settings: only })
    const start = calls.findIndex((c) => c.op === 'drawImage')
    const corners = []
    for (const c of calls.slice(start)) {
        if (c.op === 'moveTo' || c.op === 'lineTo') corners.push(c.args)
        if (c.op === 'closePath') break
    }
    assert.equal(corners.length, 4)
    const centre = view.toCanvas(module.x, module.y)
    close(corners.reduce((sum, p) => sum + p[0], 0) / 4, centre.px)
    close(corners.reduce((sum, p) => sum + p[1], 0) / 4, centre.py)
})

test('no module pose draws no module, wedge or scale', () => {
    const vm = fullViewModel()
    const moduleLayers = settings(LAYER_NAMES.filter((n) => !['footprint', 'wedge', 'scale'].includes(n)))
    const drawing = (calls) => calls.filter((c) => c.op !== 'save' && c.op !== 'restore').map((c) => c.op)
    assert.ok(drawing(draw(vm, { settings: moduleLayers }).calls).includes('stroke'))
    const without = drawing(draw({ ...vm, module: null }, { settings: moduleLayers }).calls)
    assert.deepEqual(without, ['clearRect', 'transform', 'drawImage'])
})

test('each layer toggle removes its drawing calls', () => {
    const vm = fullViewModel()
    const all = draw(vm).calls.length
    for (const name of LAYER_NAMES) {
        const without = draw(vm, { settings: settings([name]) }).calls.length
        assert.ok(without < all, `${name}: ${without} of ${all}`)
    }
    const none = draw(vm, { settings: settings(LAYER_NAMES) }).calls
    const ops = none.map((c) => c.op)
    assert.deepEqual(ops.slice(ops.indexOf('clip')), ['clip', 'transform', 'drawImage', 'restore'])
})

test('the goal is a ring and a dot, with no line', () => {
    const others = LAYER_NAMES.filter((name) => name !== 'goal')
    const ops = (off) => draw({ ...viewModel(), goal: { x: 5, y: 0 } }, { settings: settings(off) }).calls.map((c) => c.op)
    const count = (list, op) => list.filter((o) => o === op).length
    const withGoal = ops(others)
    const without = ops(LAYER_NAMES)
    assert.equal(count(withGoal, 'arc') - count(without, 'arc'), 2)
    assert.equal(count(withGoal, 'lineTo'), count(without, 'lineTo'))
})

test('floor remembered by its cost is outlined as hidden without an age layer', () => {
    const g = grid()
    g.data.fill(1, 0, 400)
    const strokes = (vm, off) => draw(vm, { settings: settings(off) }).calls.filter((c) => c.op === 'stroke').length
    assert.equal(strokes(viewModel(g), []) - strokes(viewModel(g), ['hidden']), 1)
    assert.equal(strokes(viewModel(grid()), []), strokes(viewModel(g), ['hidden']))
})

test('with no module pose the whole grid is in view', () => {
    const { view } = draw(viewModel())
    close(view.scale, 568 / 20)
    close(view.toCanvas(-2, 0).py, 584)
    close(view.toCanvas(18, 0).py, 16)
})

test('with a module pose the view starts 0.5 m behind the module and runs to the grid\'s far edge', () => {
    const { view } = draw(viewModel(grid(), { module: { x: 0, y: 0, yaw: 0 } }))
    close(view.scale, 568 / 18.5)
    close(view.toCanvas(-0.5, 0).py, 584)
    close(view.toCanvas(18, 0).py, 16)
})

test('a grid centred on the module is shown from the module forward at its full width', () => {
    const { view } = draw(viewModel(grid({ x: -10 }), { module: { x: 0, y: 0, yaw: 0 } }))
    close(view.scale, 768 / 20)
    close(view.toCanvas(0, 10).px, 16)
    close(view.toCanvas(0, -10).px, 784)
    close(view.toCanvas(-0.5, 0).py, 584)
})

test('a module facing -x is drawn facing up, the view starting 0.5 m behind it', () => {
    const { view } = draw(viewModel(grid({ x: -10 }), { module: { x: 0, y: 0, yaw: Math.PI } }))
    close(view.scale, 768 / 20)
    close(view.toCanvas(0.5, 0).py, 584)
    close(view.toCanvas(0, -10).px, 16)
    close(view.toCanvas(0, 10).px, 784)
    assert.ok(view.toCanvas(-5, 0).py < view.toCanvas(0, 0).py)
})

test('the grid behind the start of the view is not drawn', () => {
    const only = settings(LAYER_NAMES.filter((name) => name !== 'extent'))
    const { view, calls } = draw(viewModel(grid({ x: -10 }), { module: { x: 0, y: 0, yaw: 0 } }), { settings: only })
    const image = calls.findIndex((c) => c.op === 'drawImage')
    const clip = calls.findIndex((c) => c.op === 'clip')
    assert.ok(clip >= 0 && clip < image, 'the grid image is clipped')
    const clipped = calls.slice(0, clip).filter((c) => c.op === 'moveTo' || c.op === 'lineTo').map((c) => c.args)
    close(Math.max(...clipped.map((p) => p[1])), view.toCanvas(-0.5, 0).py)
    const outline = calls.slice(image).filter((c) => c.op === 'moveTo' || c.op === 'lineTo').map((c) => c.args)
    assert.equal(outline.length, 4)
    close(Math.max(...outline.map((p) => p[1])), view.toCanvas(-0.5, 0).py)
    close(Math.min(...outline.map((p) => p[1])), view.toCanvas(10, 0).py)
})

test('with no module pose the grid image is not clipped', () => {
    const { calls } = draw(viewModel())
    assert.equal(calls.filter((c) => c.op === 'clip').length, 0)
})

test('a module facing +y is drawn facing up, with +x to its right', () => {
    const { view } = draw(viewModel(grid({ x: -10 }), { module: { x: 0, y: 0, yaw: Math.PI / 2 } }))
    close(view.scale, 768 / 20)
    close(view.toCanvas(0, -0.5).py, 584)
    close(view.toCanvas(10, 0).px, 784)
    close(view.toCanvas(-10, 0).px, 16)
})

test('the point ahead of a turned module is straight above it and the point to its left is beside it', () => {
    const module = { x: 3, y: 1.5, yaw: 0.7 }
    const { view } = draw(viewModel(grid({ x: -10 }), { module }))
    const at = view.toCanvas(module.x, module.y)
    const ahead = view.toCanvas(module.x + 2 * Math.cos(0.7), module.y + 2 * Math.sin(0.7))
    const left = view.toCanvas(module.x - 2 * Math.sin(0.7), module.y + 2 * Math.cos(0.7))
    close(ahead.px, at.px)
    close(ahead.py, at.py - 2 * view.scale)
    close(left.py, at.py)
    close(left.px, at.px - 2 * view.scale)
})

test('a canvas point of a turned module\'s map is a point in the grid\'s frame', () => {
    const { view } = draw(viewModel(grid({ x: -10 }), { module: { x: 3, y: 1.5, yaw: 0.7 } }))
    const { px, py } = view.toCanvas(6, -2)
    close(view.toWorld(px, py).x, 6)
    close(view.toWorld(px, py).y, -2)
})

test('the grid of a turned module is drawn turned, its cells square', () => {
    const { view, calls } = draw(viewModel(grid({ x: -10 }), { module: { x: 0, y: 0, yaw: Math.PI / 6 } }))
    const [a, b, c, d] = cellMatrix(calls)
    close(Math.hypot(a, b), 0.1 * view.scale)
    close(Math.hypot(c, d), 0.1 * view.scale)
    close(a * c + b * d, 0)
    close(Math.atan2(b, a), -Math.PI / 2 + Math.PI / 6)
})

test('a module with none of the grid ahead of it leaves the whole grid in view', () => {
    const { view } = draw(viewModel(grid(), { module: { x: 30, y: 0, yaw: 0 } }))
    close(view.scale, 568 / 20)
    close(view.toCanvas(-2, 0).py, 584)
})

test('an incomplete plan is drawn dashed and a complete one solid', () => {
    const only = settings(LAYER_NAMES.filter((name) => name !== 'plan'))
    const dashes = (vm) => draw(vm, { settings: only }).calls.filter((c) => c.op === 'setLineDash').map((c) => c.args[0].length)
    assert.deepEqual(dashes(fullViewModel()), [])
    assert.deepEqual(dashes({ ...fullViewModel(), planIncomplete: true }), [2])
})

test('the range scale reaches the grid corner farthest from the module', () => {
    const { ctx, calls } = recorder()
    const vm = viewModel(grid({ x: -10, y: -10 }), { module: { x: -9, y: 0, yaw: 0 } })
    drawMap(ctx, SIZE, vm, settings(), COLORS, canvasFactory().create)
    const ranges = calls.filter((c) => c.op === 'fillText').map((c) => Number.parseFloat(c.args[0]))
    assert.ok(Math.max(...ranges) > Math.hypot(10, 10), `${ranges}`)
    assert.ok(Math.max(...ranges) <= Math.hypot(19, 10), `${ranges}`)
})
