// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { srgbToLinear } from '../../src/js/colorMaps.js'
import createLidarOverlay, { overlayIdColor } from '../../src/js/lidarOverlay.js'
import { projectToImage, sensorToCameraMatrix } from '../../src/js/projection.js'
import { mirrorCssTransform } from '../../src/js/viewMirror.js'
import { LAYOUTS, encodePointCloud } from './fixtures/pointCloud.mjs'

const WIDTH = 1920
const HEIGHT = 1080
const DOT_RADIUS = 3
const INTRINSICS = { fx: 1260.5, fy: 1248.25, cx: 941.75, cy: 566.5 }
const MATRIX = sensorToCameraMatrix(
    { translation: { x: 0.12, y: -0.04, z: 0.31 }, rotation: { x: 0.01, y: 0.03, z: 0.7, w: 0.71 } },
    { translation: { x: 0.2, y: 0.02, z: 0.18 }, rotation: { x: -0.52, y: 0.49, z: -0.48, w: 0.51 } },
)
const SETTINGS = { mode: 'distance', showNoise: true, showGround: true, drawBackground: false, isBackground: () => false }

/** Points on rings all round the sensor, so some are behind the camera and some outside the image. */
function ringScan() {
    const points = []
    for (let ring = 0; ring < 16; ring++) {
        for (let step = 0; step < 90; step++) {
            const a = step / 90 * 2 * Math.PI
            const range = 1.5 + ((ring * 7 + step * 3) % 40)
            const pitch = (ring - 8) * 0.045
            points.push({
                x: range * Math.cos(a) * Math.cos(pitch),
                y: range * Math.sin(a) * Math.cos(pitch),
                z: range * Math.sin(pitch),
                cluster_id: step % 4, vision_class: step % 3, instance_id: step % 5, track_id: step % 6,
            })
        }
    }
    return points
}

/** Pixels of the points a pinhole projection puts on the image, by point index. */
function expectedPixels(points) {
    const out = new Map()
    points.forEach((p, i) => {
        const [x, y, z] = [p.x, p.y, p.z].map(Math.fround)
        if (![x, y, z].every(Number.isFinite)) return
        const px = projectToImage(MATRIX, INTRINSICS, x, y, z)
        if (!px) return
        if (px.u < -DOT_RADIUS || px.u > WIDTH + DOT_RADIUS || px.v < -DOT_RADIUS || px.v > HEIGHT + DOT_RADIUS) return
        out.set(i, px)
    })
    return out
}

function multiply(m, [x, y, z, w]) {
    return [0, 1, 2, 3].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w)
}

/** Pixels where the overlay's scene and camera put its shown points inside a viewport, by point index. */
function overlayPixels(overlay, viewport = { x: 0, y: 0, width: WIDTH, height: HEIGHT }) {
    const { object, camera } = overlay
    const out = new Map()
    if (!object.visible) return out
    object.updateMatrixWorld()
    camera.updateMatrixWorld()
    const { position, shown } = object.geometry.attributes
    for (let i = 0; i < object.geometry.drawRange.count; i++) {
        if (!shown.array[i]) continue
        const local = [position.getX(i), position.getY(i), position.getZ(i), 1]
        const view = multiply(camera.matrixWorldInverse.elements, multiply(object.matrixWorld.elements, local))
        const [x, y, z, w] = multiply(camera.projectionMatrix.elements, view)
        if (!(w > 0) || z < -w || z > w) continue
        out.set(i, {
            u: viewport.x + (x / w * 0.5 + 0.5) * viewport.width,
            v: viewport.y + (0.5 - y / w * 0.5) * viewport.height,
        })
    }
    return out
}

function onImage(pixels) {
    return new Map([...pixels].filter(([, p]) =>
        p.u >= -DOT_RADIUS && p.u <= WIDTH + DOT_RADIUS && p.v >= -DOT_RADIUS && p.v <= HEIGHT + DOT_RADIUS))
}

function assertSamePixels(actual, expected) {
    assert.deepEqual([...actual.keys()], [...expected.keys()])
    for (const [i, p] of expected) {
        const q = actual.get(i)
        assert.ok(Math.hypot(p.u - q.u, p.v - q.v) < 1, `point ${i}: ${p.u},${p.v} and ${q.u},${q.v}`)
    }
}

function overlayOf(points, { layout = 'xyz', ...settings } = {}) {
    const overlay = createLidarOverlay({ width: WIDTH, height: HEIGHT })
    overlay.update({
        cloud: encodePointCloud(LAYOUTS[layout], points), matrix: MATRIX, intrinsics: INTRINSICS,
        ...SETTINGS, ...settings,
    })
    return overlay
}

const colorsOf = (overlay, count) => [...overlay.object.geometry.attributes.color.array.slice(0, count * 3)]
const shownOf = (overlay, count) => [...overlay.object.geometry.attributes.shown.array.slice(0, count)]

test('points land on the pixels the pinhole projection gives', () => {
    const points = ringScan()
    const expected = expectedPixels(points)
    assert.ok(expected.size > 100 && expected.size < points.length / 2)
    assertSamePixels(onImage(overlayPixels(overlayOf(points))), expected)
})

test('points on or behind the camera plane are not drawn', () => {
    const points = ringScan()
    const behind = points.map((p, i) => [p, i]).filter(([p]) => !projectToImage(MATRIX, INTRINSICS, p.x, p.y, p.z))
    assert.ok(behind.length > 100)
    const drawn = overlayPixels(overlayOf(points))
    for (const [, i] of behind) assert.equal(drawn.has(i), false)
})

// A LiDAR at the camera, facing the same way. The two points are at pixels
// (700, 520) and (1100, 680) of the image.
const LEVEL_MATRIX = sensorToCameraMatrix(
    { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    { translation: { x: 0, y: 0, z: 0 }, rotation: { x: -0.5, y: 0.5, z: -0.5, w: 0.5 } },
)
const LEVEL_STATE = {
    cloud: encodePointCloud(LAYOUTS.xyz, [{ x: 10, y: 2, z: 1 }, { x: 5, y: -1, z: -0.5 }]),
    matrix: LEVEL_MATRIX,
    intrinsics: { fx: 1000, fy: 800, cx: 900, cy: 600 },
    ...SETTINGS,
}

function assertAt(pixels, expected) {
    assert.deepEqual([...pixels.keys()], expected.map((_, i) => i))
    expected.forEach(([u, v], i) => {
        const p = pixels.get(i)
        assert.ok(Math.hypot(p.u - u, p.v - v) < 0.01, `point ${i}: ${p.u},${p.v} and ${u},${v}`)
    })
}

test('points are at their known places in a mirrored view', () => {
    const overlay = createLidarOverlay({ width: WIDTH, height: HEIGHT })
    overlay.update(LEVEL_STATE)
    const stage = { width: 1280, height: 720 }
    for (const [mode, expected] of [
        ['none', [[466.667, 346.667], [733.333, 453.333]]],
        ['horizontal', [[813.333, 346.667], [546.667, 453.333]]],
        ['vertical', [[466.667, 373.333], [733.333, 266.667]]],
        ['both', [[813.333, 373.333], [546.667, 266.667]]],
    ]) {
        const [x, y] = (mirrorCssTransform(mode).match(/-?\d+/g) ?? [1, 1]).map(Number)
        const displayed = new Map([...overlayPixels(overlay, { x: 0, y: 0, ...stage })].map(([i, p]) => [i, {
            u: stage.width / 2 + x * (p.u - stage.width / 2),
            v: stage.height / 2 + y * (p.v - stage.height / 2),
        }]))
        assertAt(displayed, expected)
    }
})

test('points are at their known places in a letterboxed or stretched viewport', () => {
    const overlay = createLidarOverlay({ width: WIDTH, height: HEIGHT })
    overlay.update(LEVEL_STATE)
    for (const [viewport, expected] of [
        [{ x: 0, y: 150, width: 1600, height: 900 }, [[583.333, 583.333], [916.667, 716.667]]],
        [{ x: 240, y: 0, width: 1440, height: 810 }, [[765, 390], [1065, 510]]],
        [{ x: 0, y: 0, width: 1000, height: 1000 }, [[364.583, 481.481], [572.917, 629.63]]],
    ]) {
        assertAt(overlayPixels(overlay, viewport), expected)
    }
})

test('the smallest point keeps its size on the image at any drawing height', () => {
    const overlay = createLidarOverlay({ width: WIDTH, height: HEIGHT })
    const { minPixels } = overlay.object.material.uniforms
    assert.equal(minPixels.value, 4)
    overlay.setDrawingHeight(2160)
    assert.equal(minPixels.value, 8)
    overlay.setDrawingHeight(1620)
    assert.equal(minPixels.value, 6)
})

test('NaN positions and an empty scan draw nothing', () => {
    const [ahead] = expectedPixels(ringScan()).keys()
    const point = ringScan()[ahead]
    const broken = [{ ...point, x: NaN }, { ...point, y: NaN }, { ...point, z: Infinity }]
    assert.equal(overlayPixels(overlayOf(broken)).size, 0)
    assert.deepEqual([...overlayPixels(overlayOf([...broken, point])).keys()], [3])
    assert.equal(overlayPixels(overlayOf([])).size, 0)
})

test('nothing is drawn without a scan or calibration, and drawing resumes with them', () => {
    const points = ringScan()
    const cloud = encodePointCloud(LAYOUTS.xyz, points)
    const overlay = createLidarOverlay({ width: WIDTH, height: HEIGHT })
    const all = { cloud, matrix: MATRIX, intrinsics: INTRINSICS, ...SETTINGS }
    for (const missing of ['cloud', 'matrix', 'intrinsics']) {
        overlay.update({ ...all, [missing]: null })
        assert.equal(overlay.object.visible, false, missing)
        overlay.update(all)
        assert.equal(overlay.object.visible, true, missing)
        assertSamePixels(onImage(overlayPixels(overlay)), expectedPixels(points))
    }
    overlay.clear()
    assert.equal(overlay.object.visible, false)
})

test('the buffers change only with the scan or the colour settings', () => {
    const cloud = encodePointCloud(LAYOUTS.clusters, ringScan())
    const all = { cloud, matrix: MATRIX, intrinsics: INTRINSICS, ...SETTINGS, mode: 'cluster' }
    const overlay = createLidarOverlay({ width: WIDTH, height: HEIGHT })
    overlay.update(all)
    const version = () => overlay.object.geometry.attributes.position.version
    let last = version()
    overlay.update({ ...all })
    overlay.update({ ...all, cloud: null })
    overlay.update({ ...all })
    overlay.update({ ...all, intrinsics: { ...INTRINSICS } })
    assert.equal(version(), last)
    for (const change of [{ showNoise: false }, { showGround: false }, { mode: 'fixed' }, { cloud: cloud.slice(0) }]) {
        overlay.update({ ...all, ...change })
        assert.ok(version() > last, JSON.stringify(change))
        last = version()
    }
})

test('a change of calibration moves the points', () => {
    const points = ringScan()
    const overlay = overlayOf(points)
    const moved = { ...INTRINSICS, cx: INTRINSICS.cx + 100 }
    const before = overlayPixels(overlay)
    overlay.update({ cloud: encodePointCloud(LAYOUTS.xyz, points), matrix: MATRIX, intrinsics: moved, ...SETTINGS })
    for (const [i, p] of overlayPixels(overlay)) assert.ok(Math.abs(p.u - before.get(i).u - 100) < 1e-6)
})

test('both fusion layouts draw the same with and without reflectivity', () => {
    const points = ringScan()
    for (const [older, newer] of [['fusion', 'fusionReflect'], ['fusionModel', 'fusionModelReflect']]) {
        for (const mode of ['distance', 'vision_class', 'instance_id']) {
            const a = overlayOf(points, { layout: older, mode })
            const b = overlayOf(points, { layout: newer, mode })
            assert.deepEqual(colorsOf(b, points.length), colorsOf(a, points.length))
            assert.deepEqual(shownOf(b, points.length), shownOf(a, points.length))
            assertSamePixels(overlayPixels(b), overlayPixels(a))
        }
    }
})

test('a mode whose field is missing falls back to distance', () => {
    const points = ringScan()
    const distance = colorsOf(overlayOf(points), points.length)
    for (const mode of ['cluster', 'vision_class', 'track_id', 'instance_id']) {
        assert.deepEqual(colorsOf(overlayOf(points, { mode }), points.length), distance, mode)
    }
})

test('unassigned and background points are hidden', () => {
    const points = ringScan().slice(0, 6)
    const isBackground = (cls) => cls === 0
    const layout = 'fusion'
    assert.deepEqual(shownOf(overlayOf(points, { layout, mode: 'track_id' }), 6), [0, 1, 1, 1, 1, 1])
    assert.deepEqual(shownOf(overlayOf(points, { layout, mode: 'instance_id' }), 6), [0, 1, 1, 1, 1, 0])
    assert.deepEqual(shownOf(overlayOf(points, { layout, mode: 'vision_class', isBackground }), 6), [0, 1, 1, 0, 1, 1])
    assert.deepEqual(
        shownOf(overlayOf(points, { layout, mode: 'vision_class', isBackground, drawBackground: true }), 6),
        [1, 1, 1, 1, 1, 1],
    )
})

test('unsigned ids of any size have the colour of their id', () => {
    const ids = [2147483647, 2147483648, 4294967295]
    const linear = ids.flatMap((id) => {
        const { r, g, b } = overlayIdColor(id)
        assert.notDeepEqual({ r, g, b }, overlayIdColor(0))
        return [r, g, b].map((c) => Math.fround(srgbToLinear(Math.fround(c))))
    })
    for (const [layout, mode, field] of [['clusters', 'cluster', 'cluster_id'], ['fusion', 'track_id', 'track_id']]) {
        const points = ids.map((id) => ({ x: 5, y: 0, z: 0, [field]: id }))
        assert.deepEqual(colorsOf(overlayOf(points, { layout, mode }), 3), linear, mode)
    }
})

test('a cloud that cannot be parsed is reported once and draws nothing', () => {
    const warnings = []
    const overlay = createLidarOverlay({ width: WIDTH, height: HEIGHT, logger: { warn: (...a) => warnings.push(a) } })
    const all = { cloud: new ArrayBuffer(20), matrix: MATRIX, intrinsics: INTRINSICS, ...SETTINGS }
    overlay.update(all)
    overlay.update(all)
    assert.equal(overlay.object.visible, false)
    assert.equal(warnings.length, 1)
    overlay.update({ ...all, cloud: encodePointCloud(LAYOUTS.xyz, ringScan()) })
    assert.equal(overlay.object.visible, true)
})
