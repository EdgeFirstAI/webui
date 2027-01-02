// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRoomLayer } from '../../src/js/roomLayer.js'
import { NOWHERE_M } from '../../src/js/roomMap.js'

const PLACE = { floorZ: 0, share: 1, people: [] }
const run = (first, count, total) => ({
    first,
    count,
    positions: Float32Array.from({ length: count * 3 }, (_, i) => first + i),
    colors: Uint8Array.from({ length: count * 4 }, (_, i) => first + i),
    total,
})
const renderer = { getCurrentViewport: (v) => v.set(0, 0, 100, 100) }
const ranges = (layer) => layer.object.geometry.attributes.position.updateRanges.map(({ start, count }) => [start / 3, count / 3])

test('nothing is allocated before the first points', () => {
    const layer = createRoomLayer({ capacity: 10 })
    layer.place(PLACE)
    assert.deepEqual(Object.keys(layer.object.geometry.attributes), [])
    assert.equal(layer.count, 0)
})

test('points go to their slots, and only what changed is uploaded', () => {
    const layer = createRoomLayer({ capacity: 100000 })
    layer.update(run(0, 4, 4))
    layer.update(run(4, 2, 6))
    layer.place(PLACE)
    const { position, tint } = layer.object.geometry.attributes
    assert.deepEqual([...position.array.slice(12, 18)], [4, 5, 6, 7, 8, 9])
    assert.deepEqual([...tint.array.slice(16, 24)], [4, 5, 6, 7, 8, 9, 10, 11])
    assert.deepEqual(ranges(layer), [[0, 6]])
    layer.object.onBeforeRender(renderer)
    layer.update(run(90000, 5, 90005))
    layer.update(run(2, 1, 90005))
    layer.place(PLACE)
    assert.deepEqual(ranges(layer), [[2, 1], [90000, 5]])
    assert.equal(layer.count, 90005)
})

test('points that only change colour stay where they are, and their places are not uploaded', () => {
    const layer = createRoomLayer({ capacity: 100000 })
    layer.update(run(0, 4, 4))
    layer.place(PLACE)
    layer.object.onBeforeRender(renderer)
    const { position, tint } = layer.object.geometry.attributes
    const before = [position.version, tint.version]
    layer.update({ ...run(2, 1, 4), positions: null, colors: Uint8Array.of(7, 7, 7, 7) })
    layer.place(PLACE)
    assert.deepEqual([...position.array.slice(6, 9)], [6, 7, 8])
    assert.deepEqual([...tint.array.slice(8, 12)], [7, 7, 7, 7])
    assert.deepEqual([position.version, tint.version], [before[0], before[1] + 1])
    assert.deepEqual(tint.updateRanges, [{ start: 8, count: 4 }])
})

test('the surroundings of each person in a crowd are left empty', () => {
    const layer = createRoomLayer({ capacity: 10 })
    const people = Array.from({ length: 300 }, (_, i) => ({ x: i, y: -i, radius: 0.5 }))
    const { uniforms } = layer.object.material
    layer.place({ ...PLACE, people: people.slice(0, 9) })
    assert.equal(uniforms.peopleCount.value, 9)
    assert.deepEqual([...uniforms.people.value.image.data.slice(32, 35)], [8, -8, 0.5])
    layer.place({ ...PLACE, people })
    assert.equal(uniforms.peopleCount.value, 255)
})

test('changes stay to be uploaded until a frame is drawn', () => {
    const layer = createRoomLayer({ capacity: 100000 })
    layer.update(run(0, 4, 4))
    layer.place(PLACE)
    layer.update(run(50000, 1, 50001))
    layer.place(PLACE)
    assert.deepEqual(ranges(layer), [[0, 4], [50000, 1]])
})

test('many changes far apart are uploaded as one range', () => {
    const layer = createRoomLayer({ capacity: 600000 })
    for (let i = 0; i < 100; i++) layer.update(run(i * 5000, 1, 500000))
    layer.place(PLACE)
    assert.deepEqual(ranges(layer), [[0, 495001]])
})

test('a cleared layer draws nothing until there are points again', () => {
    const layer = createRoomLayer({ capacity: 10 })
    layer.update(run(0, 6, 6))
    layer.clear()
    layer.place(PLACE)
    assert.deepEqual([layer.count, layer.object.geometry.drawRange.count], [0, 0])
    layer.update(run(0, 2, 2))
    layer.place(PLACE)
    assert.equal(layer.object.geometry.drawRange.count, 2)
})

test('the shader fades points out long before NOWHERE_M and leaves out those without light', () => {
    const { vertexShader } = createRoomLayer({ capacity: 1 }).object.material
    const [, clear] = vertexShader.match(/float far = pow\(clamp\(1\.0 - metres \/ (\d+\.\d+), 0\.0, 1\.0\), 0\.7\);/)
    assert.ok(Number(clear) * 1000 < NOWHERE_M, `${clear} m`)
    const [outside, skip, drawn] = ['gl_Position = OUTSIDE;', 'if (far <= 0.0 ||', 'gl_Position = projectionMatrix'].map((line) => vertexShader.indexOf(line))
    assert.ok(outside >= 0 && outside < skip && skip < drawn)
    assert.match(vertexShader.slice(skip, drawn), /^if \(far <= 0\.0 \|\|.*\) return;/)
    assert.match(vertexShader, /OUTSIDE = vec4\(0\.0, 0\.0, 2\.0, 1\.0\)/)
})

for (const share of [1, 0.5]) {
    test(`an emptied slot keeps its place among the others with ${share} of the points drawn`, () => {
        const layer = createRoomLayer({ capacity: 10 })
        layer.update(run(0, 6, 6))
        layer.update({ first: 2, count: 1, positions: new Float32Array(3).fill(NOWHERE_M), colors: new Uint8Array(4), total: 6 })
        layer.place({ ...PLACE, share })
        const { attributes: { position }, index, drawRange } = layer.object.geometry
        const slots = Array.from({ length: drawRange.count }, (_, i) => (index ? index.array[i] : i))
        assert.deepEqual(slots, share === 1 ? [0, 1, 2, 3, 4, 5] : [0, 2, 4])
        assert.deepEqual(slots.filter((slot) => position.array[slot * 3] === NOWHERE_M), [2])
        layer.update(run(2, 1, 6))
        layer.place({ ...PLACE, share })
        assert.deepEqual([...position.array.slice(6, 9)], [2, 3, 4])
        assert.equal(layer.object.geometry.drawRange.count, slots.length)
    })
}
