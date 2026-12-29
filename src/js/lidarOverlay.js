// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// LiDAR points drawn over the camera image, as a WebGL pass seen by a pinhole
// camera with the calibration of the real one.

import * as THREE from './three.js'
import { srgbToLinear, turboColormap } from './colorMaps.js'
import { colorPoints, fieldForMode } from './lidarColors.js'
import { createPointLayer } from './pointLayer.js'
import { atLeast, extractFieldArray, extractPositions, parsePointCloud2 } from './pointcloud2.js'
import { pinholeProjectionMatrix } from './projection.js'
import { mask_colors } from './utils.js'

const INITIAL_CAPACITY = 65536
// minPixels is in pixels of the camera image
const POINT_SIZE = { metres: 0.025, minPixels: 4 }
const NEAR_M = 0.01
const FAR_M = 1000
const FIXED_COLOR = { r: 0, g: 1, b: 0.4 }
const UNKNOWN_COLOR = { r: 0.5, g: 0.5, b: 0.5 }

/**
 * Colour of a cluster, track or instance ID by golden-angle hue spacing. IDs
 * of 0 and below are grey.
 */
export function overlayIdColor(id) {
    if (id <= 0) return { r: 0.5, g: 0.5, b: 0.55 }

    const hue = (id * 137.508) % 360
    const sat = 0.85
    const light = 0.55

    const c = (1 - Math.abs(2 * light - 1)) * sat
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
    const m = light - c / 2
    let r, g, b
    if (hue < 60) { r = c; g = x; b = 0 }
    else if (hue < 120) { r = x; g = c; b = 0 }
    else if (hue < 180) { r = 0; g = c; b = x }
    else if (hue < 240) { r = 0; g = x; b = c }
    else if (hue < 300) { r = x; g = 0; b = c }
    else { r = c; g = 0; b = x }
    return { r: r + m, g: g + m, b: b + m }
}

/**
 * @param {object} options
 * @param {number} options.width image width the intrinsics refer to, pixels
 * @param {number} options.height image height the intrinsics refer to, pixels
 * @param {{warn: Function}} [options.logger]
 */
export default function createLidarOverlay({ width, height, logger = console }) {
    const layer = createPointLayer({ capacity: INITIAL_CAPACITY })
    setDrawingHeight(height)
    const { object } = layer
    object.matrixAutoUpdate = false
    object.visible = false

    // The camera sits at the optical frame's origin and `object` holds the
    // sensor-to-optical transform.
    const camera = new THREE.Camera()
    const scene = new THREE.Scene()
    scene.add(object)

    let scan = null
    let colorKey = null
    let calibration = {}
    let colors = new Float32Array(0)
    let visible = new Uint8Array(0)

    function readScan(cloud) {
        const next = { cloud, parsed: null, positions: null, count: 0 }
        try {
            const parsed = parsePointCloud2(cloud)
            next.positions = parsed.fieldMap.z ? extractPositions(parsed, scan?.positions) : null
            if (next.positions) {
                next.parsed = parsed
                next.count = parsed.totalPoints
            }
        } catch (e) {
            logger.warn('LiDAR parse error:', e)
        }
        return next
    }

    function paint({ mode, showNoise, showGround, drawBackground, isBackground }) {
        const { parsed, positions, count } = scan
        const field = fieldForMode(mode)
        const hasField = Boolean(field && parsed.fieldMap[field])
        colors = atLeast(colors, count * 3)
        visible = atLeast(visible, count)
        colorPoints({
            mode: field && !hasField ? 'distance' : mode,
            positions,
            ids: hasField ? extractFieldArray(parsed, field) : null,
            count,
            palette: {
                fixed: FIXED_COLOR,
                distance: turboColormap,
                id: overlayIdColor,
                unassigned: null,
                visionClass: (cls) => mask_colors[cls] ?? UNKNOWN_COLOR,
                isBackground: (cls) => !drawBackground && isBackground(cls),
                background: null,
            },
            showNoise,
            showGround,
            colors,
            visible,
        })
        for (let i = 0; i < count * 3; i++) colors[i] = srgbToLinear(colors[i])
        layer.update({ positions, colors, visible, count })
    }

    /**
     * Set what the next render draws. The point buffers are written only when
     * the scan or a colour setting changes. Nothing is drawn while the cloud,
     * matrix or intrinsics are missing.
     * @param {object} state
     * @param {ArrayBuffer|null} state.cloud PointCloud2 message
     * @param {Float64Array|null} state.matrix LiDAR to camera optical matrix
     * @param {{fx:number,fy:number,cx:number,cy:number}|null} state.intrinsics
     * @param {string} state.mode colour mode; one whose field the cloud lacks falls back to distance
     * @param {boolean} state.showNoise
     * @param {boolean} state.showGround
     * @param {boolean} state.drawBackground
     * @param {(cls:number) => boolean} state.isBackground
     * @param {string} [state.classesKey] changes when the answers of `isBackground` do
     */
    function update(state) {
        const { cloud, matrix, intrinsics } = state
        object.visible = Boolean(cloud && matrix && intrinsics)
        if (!object.visible) return

        if (matrix !== calibration.matrix) {
            object.matrix.fromArray(matrix)
            object.matrixWorldNeedsUpdate = true
        }
        if (intrinsics !== calibration.intrinsics) {
            camera.projectionMatrix.fromArray(pinholeProjectionMatrix(intrinsics, width, height, NEAR_M, FAR_M))
            camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
        }
        calibration = { matrix, intrinsics }

        const newScan = cloud !== scan?.cloud
        if (newScan) scan = readScan(cloud)
        if (!scan.parsed) {
            object.visible = false
            return
        }

        const key = [state.mode, state.showNoise, state.showGround, state.drawBackground, state.classesKey]
        if (newScan || !colorKey || key.some((v, i) => v !== colorKey[i])) {
            paint(state)
            colorKey = key
        }
    }

    /** Keep the smallest point's size on the image when the drawing buffer is `pixels` high. */
    function setDrawingHeight(pixels) {
        layer.setSize({ metres: POINT_SIZE.metres, minPixels: POINT_SIZE.minPixels * pixels / height })
    }

    /** Draw the points over what the renderer has already drawn. */
    function render(renderer) {
        if (!object.visible) return
        const { autoClear } = renderer
        renderer.autoClear = false
        renderer.clearDepth()
        renderer.render(scene, camera)
        renderer.autoClear = autoClear
    }

    /** Stop drawing and forget the scan. */
    function clear() {
        object.visible = false
        scan = null
    }

    return { object, camera, update, setDrawingHeight, render, clear }
}
