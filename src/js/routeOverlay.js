// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// The planned path, and the people it passes behind, drawn over the camera image on a transparent WebGL canvas.

import * as THREE from './three.js'
import { CURVE_ADDED_MAX_M, CURVE_GAIN, RIBBON_WIDTH_M, imageFit, rememberedTest } from './pathView.js'
import { NEAR_PLANE_M, pinholeProjectionMatrix } from './projection.js'
import { cleanPath, curveShift } from './ribbon.js'
import { createRouteLayer } from './routeLayer.js'
import { buildStrip } from './routeStrip.js'

const FAR_PLANE_M = 1000

const samePoints = (a, b) => a.length === b.length && a.every((p, i) => p.x === b[i].x && p.y === b[i].y)

/**
 * The strip drawn over the camera for a view model's plan: RIBBON_WIDTH_M wide, on the floor, curved as drawPath
 * curves its ribbon.
 * @returns {function(object, number=): {points: {x: number, y: number}[], strip: object, remembered: boolean[]}}
 *   Takes a view model from navState's view and the curve gain (CURVE_GAIN by default). points is the plan
 *   without repeated points; strip is from buildStrip, `along` measured on the plan; remembered is whether the
 *   floor under each point is remembered. The same object while the plan, grid and gain are the same.
 */
export function createCameraStrip() {
    let last = null
    return (viewModel, curveGain = CURVE_GAIN) => {
        const { plan, grid, age, floorZ = 0 } = viewModel
        if (last && last.grid === grid && last.age === age && last.floorZ === floorZ && last.curveGain === curveGain
            && samePoints(last.plan, plan)) return last.route
        const points = cleanPath(plan)
        const shift = curveShift(plan, curveGain, CURVE_ADDED_MAX_M)
        const moved = points.map((p) => ({ ...shift(p), z: floorZ }))
        const kindOf = rememberedTest(viewModel)
        const route = {
            points,
            strip: buildStrip(moved, RIBBON_WIDTH_M, points),
            remembered: points.map((p) => kindOf(p) === 'remembered'),
        }
        last = { plan, grid, age, floorZ, curveGain, route }
        return route
    }
}

/**
 * Point a three.js camera as a calibrated camera sees a frame. Its viewport is the image's rectangle.
 * @param {THREE.Camera} eye
 * @param {{k: {fx: number, fy: number, cx: number, cy: number}, width: number, height: number}} camera
 *   Intrinsics and image size in pixels.
 * @param {Float64Array} cameraFromFrame Frame to camera optical matrix.
 */
export function aimCamera(eye, { k, width, height }, cameraFromFrame) {
    eye.projectionMatrix.fromArray(pinholeProjectionMatrix(k, width, height, NEAR_PLANE_M, FAR_PLANE_M))
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert()
    eye.matrixWorldInverse.fromArray(cameraFromFrame)
    eye.matrixWorld.copy(eye.matrixWorldInverse).invert()
}

function createRenderer(canvas) {
    const attributes = { alpha: true, premultipliedAlpha: true, antialias: false, depth: true, stencil: false }
    const context = canvas.getContext('webgl2', attributes)
    if (!context) return null
    try {
        return new THREE.WebGLRenderer({ ...attributes, canvas, context })
    } catch (error) {
        console.error('Navigation: the WebGL path failed to start:', error)
        return null
    }
}

/**
 * The planned path over the camera image.
 * @param {HTMLCanvasElement} canvas Laid over the canvas drawPath draws on, at the same place and size.
 * @param {{still?: function(): boolean}} [options] Whether to draw the path without motion, asked at each draw.
 * @returns {{working: boolean, draw: function(object, object, object, object, number): void, clear: function(): void,
 *   reset: function(): void}}
 *   working is false without WebGL 2, while the context is lost and after a shader fails; draw and clear then do
 *   nothing. draw(size, viewModel, settings, colors, seconds, people) takes the canvas size `{widthPx, heightPx}` in
 *   device pixels, the view model, settings and colours of drawPath, and an animation clock in seconds that never
 *   goes back; people is null or `{object, count}`, a THREE.Object3D in the grid's frame drawn with the path, and the
 *   number of people in it. It draws nothing without a camera or a grid or without a transform between them, and no
 *   path with the plan layer off. clear empties the canvas. reset forgets the routes drawn.
 */
export function createRouteOverlay(canvas, { still = () => false } = {}) {
    const renderer = createRenderer(canvas)
    let working = renderer !== null
    let blank = true
    let frameId = null
    let colorsSet = null
    const stripOf = createCameraStrip()
    const layer = createRouteLayer()
    const scene = new THREE.Scene()
    const eye = new THREE.Camera()
    eye.matrixWorldAutoUpdate = false
    scene.add(layer.object)
    let peopleObject = null

    function setPeople(object) {
        if (object === peopleObject) return
        if (peopleObject) scene.remove(peopleObject)
        if (object) scene.add(object)
        peopleObject = object
    }

    function setWorking(value) {
        working = value
        canvas.hidden = !value
        blank = false
    }

    if (renderer) {
        renderer.setPixelRatio(1)
        renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
            console.error('Navigation: the path shader failed:', gl.getShaderInfoLog(vertexShader), gl.getShaderInfoLog(fragmentShader))
            setWorking(false)
        }
        canvas.addEventListener('webglcontextlost', () => setWorking(false))
        canvas.addEventListener('webglcontextrestored', () => setWorking(true))
    }
    canvas.hidden = !working

    function clear() {
        if (!working || blank) return
        renderer.clear()
        blank = true
    }

    function reset() {
        layer.reset()
        clear()
    }

    function draw({ widthPx, heightPx }, viewModel, settings, colors, seconds, people = null) {
        if (!working) return
        const { camera, grid, frames, plannerState, planIncomplete, clearLength } = viewModel
        const cameraFromFrame = camera && grid ? frames.matrix(camera.frameId, grid.header.frameId) : null
        const peopled = people !== null && people.count > 0
        const { plan } = settings.layers
        if (!cameraFromFrame || (!plan && !peopled)) {
            clear()
            return
        }
        if (frameId !== grid.header.frameId) layer.reset()
        frameId = grid.header.frameId
        if (colorsSet !== colors) layer.setColors(colors)
        colorsSet = colors

        setPeople(peopled ? people.object : null)
        layer.object.visible = plan
        const route = stripOf(viewModel, settings.curveGain)
        layer.update({ ...route, plannerState, planIncomplete, clearLength, still: still() }, seconds)
        if (canvas.width !== widthPx || canvas.height !== heightPx) renderer.setSize(widthPx, heightPx, false)
        if (!(plan && layer.drawing) && !peopled) {
            clear()
            return
        }
        const fit = imageFit({ widthPx, heightPx }, camera.width, camera.height)
        renderer.setViewport(fit.x, fit.y, fit.width, fit.height)
        aimCamera(eye, camera, cameraFromFrame)
        renderer.render(scene, eye)
        blank = false
    }

    return {
        get working() {
            return working
        },
        draw,
        clear,
        reset,
    }
}
