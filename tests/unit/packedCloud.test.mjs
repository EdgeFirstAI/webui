// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { decodePacked, decodePackedAsync, readPackedHeader } from '../../src/js/packedCloud.js'
import { parsePointCloud2 } from '../../src/js/pointcloud2.js'
import { POINT_FIELD_DATATYPE } from '../../src/js/vocabulary.js'
import { arrayBufferOf, encodePacked, packedHeader } from './fixtures/packedCloud.mjs'

const { INT8, UINT8, INT16, UINT16, INT32, UINT32, FLOAT32, FLOAT64 } = POINT_FIELD_DATATYPE
const FOLDER = new URL('./fixtures/packed/', import.meta.url)
const bytesOf = (name) => readFileSync(new URL(name, FOLDER))
const load = (name) => arrayBufferOf(bytesOf(name))
const FILES = readdirSync(FOLDER)
const CLOUDS = FILES.filter((name) => name.endsWith('.cdr')).map((name) => name.slice(0, -4))
const COMPRESSED = CLOUDS.filter((name) => FILES.includes(`${name}.deflated.packed`))
const STAMP = { sec: 100, nanosec: 7 }

const KINDS = {
    [INT8]: [Int8Array, 'getInt8'],
    [UINT8]: [Uint8Array, 'getUint8'],
    [INT16]: [Int16Array, 'getInt16'],
    [UINT16]: [Uint16Array, 'getUint16'],
    [INT32]: [Int32Array, 'getInt32'],
    [UINT32]: [Uint32Array, 'getUint32'],
    [FLOAT32]: [Float32Array, 'getFloat32'],
    [FLOAT64]: [Float64Array, 'getFloat64'],
}

/** The points of a plain message, read without the packed decoder. */
function readPlain(name) {
    const buffer = load(`${name}.cdr`)
    const cloud = parsePointCloud2(buffer)
    const stamp = new DataView(buffer)
    const rowStep = cloud.dataView.byteLength / (rowsOf(buffer) || 1)
    const columns = cloud.totalPoints / (rowsOf(buffer) || 1)
    const values = ({ datatype, offset, count }) => {
        const [Values, get] = KINDS[datatype]
        const out = new Values(cloud.totalPoints * count)
        for (let i = 0; i < cloud.totalPoints; i++) {
            const at = Math.floor(i / columns) * rowStep + (i % columns) * cloud.pointStep + offset
            for (let k = 0; k < count; k++) out[i * count + k] = cloud.dataView[get](at + k * Values.BYTES_PER_ELEMENT, cloud.littleEndian)
        }
        return out
    }
    const { x, y, z } = cloud.fieldMap
    return {
        stamp: { sec: stamp.getInt32(4, true), nanosec: stamp.getUint32(8, true) },
        frameId: cloud.header.frameId,
        count: cloud.totalPoints,
        axes: [x, y, z].map(values),
        fields: Object.fromEntries(cloud.fields.filter((f) => !['x', 'y', 'z'].includes(f.name)).map((f) => [f.name, values(f)])),
    }
}

function rowsOf(buffer) {
    const view = new DataView(buffer)
    return view.getUint32(4 * Math.ceil((16 + view.getUint32(12, true)) / 4), true)
}

function assertSameCloud(decoded, plain) {
    assert.deepEqual(decoded.stamp, plain.stamp)
    assert.equal(decoded.frameId, plain.frameId)
    assert.equal(decoded.count, plain.count)
    assert.deepEqual(decoded.fields, plain.fields)
    assert.ok(decoded.positions instanceof Float32Array)
    assert.equal(decoded.positions.length, plain.count * 3)
    for (let i = 0; i < plain.count; i++) {
        const point = plain.axes.map((axis) => axis[i])
        const found = [...decoded.positions.subarray(i * 3, i * 3 + 3)]
        if (!point.every(Number.isFinite)) assert.deepEqual(found, [NaN, NaN, NaN], `point ${i}`)
        else found.forEach((v, k) => assert.ok(Math.abs(v - point[k]) <= decoded.stepMetres / 2 + 1e-5, `point ${i}: ${v} for ${point[k]}`))
    }
}

async function rejection(buffer) {
    let error = null
    await assert.rejects(decodePackedAsync(buffer), (e) => { error = e; return e instanceof RangeError })
    assert.match(error.message, /^packed point cloud: /)
    return error
}

test('the fixture files are unchanged', () => {
    const listed = bytesOf('SHA256SUMS').toString().trim().split('\n').map((line) => line.split(/\s+/))
    assert.deepEqual(listed.map(([, name]) => name).sort(), FILES.filter((name) => name !== 'SHA256SUMS').sort())
    for (const [sum, name] of listed) assert.equal(createHash('sha256').update(bytesOf(name)).digest('hex'), sum, name)
})

test('there are plain and compressed clouds to decode', () => {
    assert.equal(CLOUDS.length, 12)
    assert.equal(COMPRESSED.length, 6)
})

for (const name of CLOUDS) {
    test(`the packed cloud ${name} has the points and fields of the plain one`, async () => {
        const plain = readPlain(name)
        assertSameCloud(decodePacked(load(`${name}.packed`)), plain)
        assertSameCloud(await decodePackedAsync(load(`${name}.packed`)), plain)
    })
}

for (const name of COMPRESSED) {
    test(`the compressed cloud ${name} decodes to the same as the uncompressed one`, async () => {
        assert.deepEqual(await decodePackedAsync(load(`${name}.deflated.packed`)), decodePacked(load(`${name}.packed`)))
    })
}

test('the example decodes to its exact values', () => {
    assert.deepEqual(decodePacked(load('example.packed')), {
        stamp: { sec: 100, nanosec: 500000000 },
        frameId: 'lidar',
        count: 4,
        stepMetres: 0.002,
        positions: new Float32Array([1, -0.5, 0.25, 1.004, -0.498, 0.25, NaN, NaN, NaN, 1.01, -0.5, 0.252]),
        fields: { vision_class: new Uint16Array([0, 0, 65535, 1]), reflect: new Uint8Array([10, 12, 0, 200]) },
    })
})

test('a cloud beyond the reach of 2 mm steps has larger ones', () => {
    assert.equal(decodePacked(load('far.packed')).stepMetres, 0.004)
    assert.equal(decodePacked(load('range-edge.packed')).stepMetres, 0.002)
})

test('a point is invalid when any of its axes is', () => {
    const buffer = encodePacked({ points: [{ x: 1, y: 2, z: 3 }] }, { compressed: false })
    const body = new Uint8Array(buffer, new DataView(buffer).getUint16(6, true))
    body[2] = 0xff
    body[3] = 0xff
    assert.deepEqual([...decodePacked(buffer).positions], [NaN, NaN, NaN])
})

test('every type of field keeps its values', () => {
    const fields = Object.entries(POINT_FIELD_DATATYPE).map(([name, datatype]) => ({ name, datatype }))
    const point = { INT8: -5, UINT8: 250, INT16: -30000, UINT16: 60000, INT32: -2000000000, UINT32: 4000000000, FLOAT32: 1.5, FLOAT64: 0.1 }
    const decoded = decodePacked(encodePacked({ fields, points: [{ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 1, ...point }] }, { compressed: false }))
    for (const { name, datatype } of fields) assert.deepEqual(decoded.fields[name], KINDS[datatype][0].of(0, point[name]), name)
})

test('a field named as a property of every object is a field', () => {
    const fields = [{ name: '__proto__', datatype: UINT8 }]
    const decoded = decodePacked(encodePacked({ fields, points: [{ x: 1, y: 1, z: 1 }] }, { compressed: false }))
    assert.deepEqual(Object.keys(decoded.fields), ['__proto__'])
})

test('a message without the packed mark gives null', async () => {
    for (const buffer of [load('example.cdr'), new ArrayBuffer(0), new Uint8Array([0x50, 0x43, 0x50]).buffer, new Uint8Array(64).fill(0x50).buffer]) {
        assert.equal(readPackedHeader(buffer), null)
        assert.equal(decodePacked(buffer), null)
        assert.equal(await decodePackedAsync(buffer), null)
    }
})

test('a message cut short anywhere is rejected, with the stamp once it is there', async () => {
    for (const name of ['example.packed', 'example.deflated.packed']) {
        const whole = load(name)
        for (let length = 4; length < whole.byteLength; length++) {
            const { stamp } = await rejection(whole.slice(0, length))
            assert.deepEqual(stamp, length < 16 ? undefined : { sec: 100, nanosec: 500000000 }, `${name} ${length}`)
        }
    }
    assert.throws(() => decodePacked(load('truncated.packed')), RangeError)
})

test('bytes after an uncompressed body are rejected', () => {
    const whole = bytesOf('example.packed')
    assert.throws(() => decodePacked(arrayBufferOf(Buffer.concat([whole, Buffer.alloc(1)]))), { name: 'RangeError', stamp: { sec: 100, nanosec: 500000000 } })
})

/** Whether this runtime's DecompressionStream rejects bytes after the end of its stream, as those of browsers do. */
const seesTrailing = await new Response(
    new Blob([deflateRawSync(Buffer.alloc(9)), Buffer.alloc(1)]).stream().pipeThrough(new DecompressionStream('deflate-raw')),
).arrayBuffer().then(() => false, () => true)
const ifSeen = { skip: seesTrailing ? false : 'this Node.js ignores bytes after a compressed stream' }

for (const name of ['too-long', 'short', 'trailing']) {
    test(`the damaged compressed body ${name} is rejected with its stamp`, name === 'trailing' ? ifSeen : {}, async () => {
        const { stamp } = await rejection(load(`${name}.deflated.packed`))
        assert.deepEqual(stamp, readPackedHeader(load('fusion-lidar.packed')).stamp)
    })
}

test('bytes after the end of a compressed body are rejected wherever they start', ifSeen, async () => {
    const points = Array.from({ length: 4000 }, (_, i) => ({ x: Math.sin(i * i) * 9, y: Math.cos(i * i * i) * 9, z: 1 }))
    const whole = encodePacked({ points })
    const rest = new DataView(whole).getUint16(6, true)
    for (const extra of [1, 5000, 4096 - ((whole.byteLength - rest) % 4096), 70000]) {
        await rejection(arrayBufferOf(Buffer.concat([Buffer.from(whole), Buffer.alloc(extra)])))
    }
    assert.equal((await decodePackedAsync(whole)).count, 4000)
})

test('a body that is no compressed data is rejected with the stamp', async () => {
    const header = packedHeader({ ...STAMP, encoding: 1, count: 4 })
    assert.deepEqual((await rejection(arrayBufferOf(Buffer.concat([header, Buffer.alloc(20, 0xff)])))).stamp, STAMP)
})

test('a compressed body is not read without waiting', () => {
    assert.throws(() => decodePacked(load('example.deflated.packed')), {
        name: 'RangeError', needsInflate: true, stamp: { sec: 100, nanosec: 500000000 },
    })
})

test('versions, encodings and field types that are not known are rejected with the stamp', async () => {
    const odd = [
        { version: 0 }, { version: 2 }, { encoding: 2 }, { encoding: 255 },
        { fields: [{ name: 'a', datatype: 0 }] }, { fields: [{ name: 'a', datatype: 9 }] }, { fields: [{ name: 'a', datatype: UINT8, count: 0 }] },
    ]
    for (const change of odd) {
        const error = await rejection(arrayBufferOf(packedHeader({ ...STAMP, ...change })))
        assert.deepEqual(error.stamp, STAMP, JSON.stringify(change))
        assert.equal(error.needsInflate, undefined)
    }
})

test('a header whose length does not fit its content is rejected', async () => {
    const fields = [{ name: 'reflect', datatype: UINT8 }]
    for (const change of [-1, 1, 1000]) {
        const header = packedHeader({ ...STAMP, fields })
        header.writeUInt16LE(header.length + change, 6)
        const rest = Buffer.alloc(Math.max(0, change))
        assert.deepEqual((await rejection(arrayBufferOf(Buffer.concat([header, rest])))).stamp, STAMP, `${change}`)
    }
})

/** Counts what goes into and comes out of each DecompressionStream made while `run` runs. */
async function countInflated(run) {
    const Original = globalThis.DecompressionStream
    const seen = { made: 0, given: 0, inflated: 0 }
    globalThis.DecompressionStream = class {
        constructor(format) {
            seen.made++
            const inner = new Original(format)
            const writer = inner.writable.getWriter()
            this.writable = new WritableStream({
                write(chunk) { seen.given += chunk.byteLength; return writer.write(chunk) },
                close: () => writer.close(),
                abort: (reason) => writer.abort(reason),
            })
            this.readable = inner.readable.pipeThrough(new TransformStream({
                transform(chunk, controller) { seen.inflated += chunk.byteLength; controller.enqueue(chunk) },
            }))
        }
    }
    try {
        await run()
    } finally {
        globalThis.DecompressionStream = Original
    }
    return seen
}

test('inflating stops soon after the size the header gives', async () => {
    const body = deflateRawSync(Buffer.alloc(200_000_000))
    const message = arrayBufferOf(Buffer.concat([packedHeader({ encoding: 1, count: 1000 }), body]))
    const seen = await countInflated(() => rejection(message))
    assert.ok(seen.given < body.length / 2, `${seen.given} bytes of ${body.length} given`)
    assert.ok(seen.inflated < 20_000_000, `${seen.inflated} bytes inflated`)
})

test('points without a step are rejected with the stamp, and a cloud without points needs none', async () => {
    for (const compressed of [true, false]) {
        const error = await rejection(encodePacked({ ...STAMP, points: [{ x: 0, y: 0, z: 0 }], stepUm: 0 }, { compressed }))
        assert.deepEqual(error.stamp, STAMP)
    }
    assert.equal(decodePacked(encodePacked({ points: [], stepUm: 0 }, { compressed: false })).count, 0)
})

test('more points or bytes than a scan can have are rejected before inflating, though the body has them', async () => {
    const wide = [{ name: 'a', datatype: UINT8, count: 255 }]
    for (const [count, fields, pointWidth] of [[(1 << 20) + 1, [], 6], [300_000, wide, 261]]) {
        const body = deflateRawSync(Buffer.alloc(count * pointWidth), { level: 9 })
        const message = arrayBufferOf(Buffer.concat([packedHeader({ ...STAMP, encoding: 1, count, fields }), body]))
        const seen = await countInflated(async () => assert.deepEqual((await rejection(message)).stamp, STAMP))
        assert.equal(seen.made, 0)
    }
})

test('a size that the compressed bytes cannot reach is rejected before inflating', async () => {
    const count = 1_000_000
    const message = arrayBufferOf(Buffer.concat([packedHeader({ ...STAMP, encoding: 1, count }), deflateRawSync(Buffer.alloc(600))]))
    const seen = await countInflated(async () => assert.deepEqual((await rejection(message)).stamp, STAMP))
    assert.equal(seen.made, 0)
    assert.throws(() => decodePacked(arrayBufferOf(packedHeader({ count }))), RangeError)
})

test('a body size over 32 bits is not taken for a small one', async () => {
    const fields = [{ name: 'a', datatype: FLOAT64, count: 255 }, { name: 'b', datatype: FLOAT64, count: 255 }, { name: 'c', datatype: UINT8, count: 10 }]
    for (const encoding of [0, 1]) {
        const { stamp } = await rejection(arrayBufferOf(packedHeader({ ...STAMP, encoding, count: 1 << 20, fields })))
        assert.deepEqual(stamp, STAMP)
    }
})

test('a body as small as compression can make it is read', async () => {
    const points = Array.from({ length: 1_000_000 }, () => ({ x: 0, y: 0, z: 0 }))
    const header = packedHeader({ encoding: 1, count: points.length })
    const body = deflateRawSync(Buffer.alloc(points.length * 6), { level: 9 })
    assert.equal((await decodePackedAsync(arrayBufferOf(Buffer.concat([header, body])))).count, points.length)
})
