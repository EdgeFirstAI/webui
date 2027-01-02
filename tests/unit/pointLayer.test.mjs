// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from '../../src/js/three.js'
import { cappedPixelRatio, createPointLayer, grownCapacity } from '../../src/js/pointLayer.js'

const NAMES = ['position', 'color', 'shown']

function cloud(count, value = 1) {
    return {
        positions: new Float32Array(count * 3).fill(value),
        colors: new Float32Array(count * 3).fill(value / 10),
        visible: new Uint8Array(count).fill(1),
        count,
    }
}

const arrays = (layer) => NAMES.map((name) => layer.object.geometry.attributes[name].array)
const shown = (layer, count) => [...layer.object.geometry.attributes.shown.array.slice(0, count)]

test('capacity grows only when it is exceeded, by at least double', () => {
    assert.equal(grownCapacity(100, 0), 100)
    assert.equal(grownCapacity(100, 100), 100)
    assert.equal(grownCapacity(100, 101), 200)
    assert.equal(grownCapacity(100, 950), 950)
    assert.equal(grownCapacity(0, 5), 5)
})

test('the pixel ratio is capped at 2', () => {
    assert.equal(cappedPixelRatio(1), 1)
    assert.equal(cappedPixelRatio(1.5), 1.5)
    assert.equal(cappedPixelRatio(3), 2)
    assert.equal(cappedPixelRatio(undefined), 1)
})

test('updates within the capacity reuse the buffers', () => {
    const layer = createPointLayer({ capacity: 4 })
    const { object } = layer
    const { geometry, material } = object
    const before = arrays(layer)
    layer.update(cloud(4, 2))
    layer.update(cloud(2, 3))
    assert.equal(layer.object, object)
    assert.equal(object.geometry, geometry)
    assert.equal(object.material, material)
    arrays(layer).forEach((array, i) => assert.equal(array, before[i]))
    assert.deepEqual([...before[0].slice(0, 9)], [3, 3, 3, 3, 3, 3, 2, 2, 2])
    assert.deepEqual(geometry.drawRange, { start: 0, count: 2 })
})

test('exceeding the capacity grows the buffers once and frees the old ones', () => {
    const layer = createPointLayer({ capacity: 4 })
    let freed = 0
    layer.object.geometry.addEventListener('dispose', () => { freed++ })
    layer.update(cloud(5))
    const grown = arrays(layer)
    assert.deepEqual(grown.map((a) => a.length), [24, 24, 8])
    assert.equal(freed, 1)
    layer.update(cloud(8))
    layer.update(cloud(3))
    arrays(layer).forEach((array, i) => assert.equal(array, grown[i]))
    assert.equal(freed, 1)
})

test('only the points in use are uploaded', () => {
    const layer = createPointLayer({ capacity: 10 })
    const versions = NAMES.map((name) => layer.object.geometry.attributes[name].version)
    layer.update(cloud(3))
    layer.update(cloud(4))
    NAMES.forEach((name, i) => {
        const attribute = layer.object.geometry.attributes[name]
        assert.ok(attribute.version > versions[i], name)
        assert.deepEqual(attribute.updateRanges, [{ start: 0, count: 4 * attribute.itemSize }], name)
    })
})

test('hidden points and points with NaN positions are not shown', () => {
    const layer = createPointLayer({ capacity: 5 })
    const c = cloud(5)
    c.visible[1] = 0
    c.positions[2 * 3] = NaN
    c.positions[3 * 3 + 1] = Infinity
    c.positions[4 * 3 + 2] = NaN
    layer.update(c)
    assert.deepEqual(shown(layer, 5), [1, 0, 0, 0, 0])
    layer.update({ ...cloud(5), visible: undefined })
    assert.deepEqual(shown(layer, 5), [1, 1, 1, 1, 1])
})

test('the renderer has no bounds to compute from positions that hold NaN', () => {
    const layer = createPointLayer({ capacity: 2 })
    const { geometry } = layer.object
    layer.update(cloud(1, NaN))
    assert.ok(Number.isFinite(geometry.boundingSphere.radius))
    layer.update(cloud(3, NaN))
    assert.ok(Number.isFinite(geometry.boundingSphere.radius))
})

test('no points draws nothing', () => {
    const layer = createPointLayer({ capacity: 4 })
    assert.equal(layer.object.geometry.drawRange.count, 0)
    layer.update(cloud(4))
    layer.update(cloud(0))
    assert.equal(layer.object.geometry.drawRange.count, 0)
})

test('arrays longer than the count are allowed', () => {
    const layer = createPointLayer({ capacity: 2 })
    layer.update({ ...cloud(9), count: 2 })
    assert.equal(arrays(layer)[2].length, 2)
    assert.equal(layer.object.geometry.drawRange.count, 2)
})

test('the point size is set in metres with a minimum in pixels', () => {
    const layer = createPointLayer({ capacity: 1 })
    layer.setSize({ metres: 0.05, minPixels: 3 })
    const { uniforms } = layer.object.material
    assert.equal(uniforms.metres.value, 0.05)
    assert.equal(uniforms.minPixels.value, 3)
})

/** A renderer whose context has the given sample count and records what it is asked for. */
function fakeRenderer({ samples = 4, largestPoint = 511 } = {}) {
    const values = { ALIASED_POINT_SIZE_RANGE: new Float32Array([1, largestPoint]), SAMPLES: samples }
    const reads = []
    const context = {
        ALIASED_POINT_SIZE_RANGE: 'ALIASED_POINT_SIZE_RANGE',
        SAMPLES: 'SAMPLES',
        getParameter(name) { reads.push(name); return values[name] },
    }
    return {
        reads,
        getContext: () => context,
        getCurrentViewport: (v) => v.set(0, 0, 800, 600),
        getPixelRatio: () => 1.5,
    }
}

test('the largest diameter comes from the point size range of the context', () => {
    const layer = createPointLayer({ capacity: 1 })
    layer.object.onBeforeRender(fakeRenderer({ largestPoint: 511 }))
    const { uniforms } = layer.object.material
    assert.equal(uniforms.maxDiameter.value, 510)
    assert.equal(uniforms.viewportHeight.value, 600)
    assert.equal(uniforms.pixelRatio.value, 1.5)
})

test('the limits of the context are read once', () => {
    const layer = createPointLayer({ capacity: 1 })
    const renderer = fakeRenderer()
    layer.object.onBeforeRender(renderer)
    layer.object.onBeforeRender(renderer)
    assert.deepEqual(renderer.reads.sort(), ['ALIASED_POINT_SIZE_RANGE', 'SAMPLES'])
})

test('edges are smoothed by samples, or by blending where there are none', () => {
    for (const [samples, alphaToCoverage, blendSrc, blendDst] of [
        [4, true, THREE.OneFactor, THREE.ZeroFactor],
        [0, false, THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor],
    ]) {
        const layer = createPointLayer({ capacity: 1 })
        layer.object.onBeforeRender(fakeRenderer({ samples }))
        const { material } = layer.object
        assert.equal(material.alphaToCoverage, alphaToCoverage)
        assert.deepEqual([material.blendSrc, material.blendDst], [blendSrc, blendDst])
        assert.deepEqual([material.blendSrcAlpha, material.blendDstAlpha], [THREE.ZeroFactor, THREE.OneFactor])
    }
})

test('added points add their light with and without samples', () => {
    for (const samples of [4, 0]) {
        const layer = createPointLayer({ capacity: 1, added: true })
        layer.object.onBeforeRender(fakeRenderer({ samples }))
        const { material } = layer.object
        assert.equal(material.uniforms.maxDiameter.value, 510)
        assert.deepEqual([material.blendSrc, material.blendDst], [THREE.OneFactor, THREE.OneFactor])
    }
})

test('dispose frees the geometry and the material', () => {
    const layer = createPointLayer({ capacity: 1 })
    const freed = []
    layer.object.geometry.addEventListener('dispose', () => freed.push('geometry'))
    layer.object.material.addEventListener('dispose', () => freed.push('material'))
    layer.dispose()
    assert.deepEqual(freed, ['geometry', 'material'])
})

test('points are opaque by default and add their light when asked', () => {
    const plain = createPointLayer({ capacity: 1 }).object.material
    assert.equal(plain.alphaToCoverage, true)
    assert.equal(plain.depthWrite, true)
    const added = createPointLayer({ capacity: 1, added: true }).object.material
    assert.equal(added.alphaToCoverage, false)
    assert.equal(added.depthWrite, false)
    assert.equal(added.blendDst, added.blendSrc)
})

test('a light function takes the place of the plain colour, with its uniforms', () => {
    const glsl = 'uniform float half_; vec3 lit(vec3 color, vec3 place) { return color * half_; }'
    const half_ = { value: 0.5 }
    const { material } = createPointLayer({ capacity: 1, light: { glsl, uniforms: { half_ } } }).object
    assert.ok(material.vertexShader.includes(glsl))
    assert.equal(material.vertexShader.match(/vec3 lit\(/g).length, 1)
    assert.equal(material.uniforms.half_, half_)
})
