// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { POINT_FIELD_DATATYPE } from './vocabulary.js'

// Decoder of packed point clouds, version 1. No DOM dependency.

const { INT8, UINT8, INT16, UINT16, INT32, UINT32, FLOAT32, FLOAT64 } = POINT_FIELD_DATATYPE
const ARRAYS = {
    [INT8]: Int8Array,
    [UINT8]: Uint8Array,
    [INT16]: Int16Array,
    [UINT16]: Uint16Array,
    [INT32]: Int32Array,
    [UINT32]: Uint32Array,
    [FLOAT32]: Float32Array,
    [FLOAT64]: Float64Array,
}

const MAGIC = 0x5043504b
const VERSION = 1
const PLAIN_BODY = 0
const DEFLATED_BODY = 1
const STAMP_END = 16
const FRAME_AT = 26
const POSITION_WIDTH = 6
const INVALID_STEP = -32768
/** The most points a message may have. */
const MOST_POINTS = 1 << 20
/** The most bytes its body may have once inflated. */
const MOST_BYTES = 1 << 26
/** The most bytes one byte of DEFLATE can inflate to. */
const MOST_INFLATED = 1032
/** Bytes given to the decompressor at a time. */
const INFLATE_STEP = 4096

const rejected = (text, properties) => Object.assign(new RangeError(`packed point cloud: ${text}`), properties)

/** Bytes of the mark a packed point cloud starts with. */
export const MARK_BYTES = 4

/** Whether a message starts with the mark of a packed point cloud. */
export const isPacked = (buffer) => buffer.byteLength >= MARK_BYTES && new DataView(buffer).getUint32(0) === MAGIC

/** Whether the browser can inflate compressed bodies. */
export function canInflate() {
    try {
        return Boolean(new DecompressionStream('deflate-raw'))
    } catch {
        return false
    }
}

/**
 * Read the header of a packed point cloud message.
 * @param {ArrayBuffer} buffer
 * @returns {{stamp: {sec: number, nanosec: number}, frameId: string, count: number, stepUm: number, encoding: number,
 *   bodyAt: number, bodySize: number, fields: {name: string, datatype: number, count: number, width: number}[]}|null}
 *   bodySize is the size of the body in bytes once inflated, and width that of a field in one point. null when the
 *   message does not start with the mark of a packed one.
 * @throws {RangeError} When the header is damaged, of a version, encoding or field type that is not known, has points
 *   with a step of 0, or gives more than MOST_POINTS or a body of more than MOST_BYTES. Its `stamp` is there when the
 *   message reaches that far.
 */
export function readPackedHeader(buffer) {
    if (!isPacked(buffer)) return null
    const view = new DataView(buffer)
    if (buffer.byteLength < STAMP_END) throw rejected('header cut short')
    const stamp = { sec: view.getInt32(8, true), nanosec: view.getUint32(12, true) }
    if (view.getUint8(4) !== VERSION) throw rejected(`version ${view.getUint8(4)}`, { stamp })
    const encoding = view.getUint8(5)
    if (encoding !== PLAIN_BODY && encoding !== DEFLATED_BODY) throw rejected(`body encoding ${encoding}`, { stamp })
    const bodyAt = view.getUint16(6, true)
    if (bodyAt > buffer.byteLength) throw rejected('header cut short', { stamp })

    let at = FRAME_AT
    const take = (size) => {
        at += size
        if (at > bodyAt) throw rejected('header longer than it says', { stamp })
        return at - size
    }
    const text = (size) => new TextDecoder().decode(new Uint8Array(buffer, take(size), size))

    take(0)
    const count = view.getUint32(16, true)
    const stepUm = view.getUint32(20, true)
    if (count > MOST_POINTS) throw rejected(`${count} points`, { stamp })
    if (count > 0 && stepUm === 0) throw rejected('step of 0', { stamp })
    const frameId = text(view.getUint16(24, true))
    const fields = []
    let pointWidth = POSITION_WIDTH
    for (let left = view.getUint8(take(1)); left > 0; left--) {
        const entry = take(3)
        const datatype = view.getUint8(entry)
        const elements = view.getUint8(entry + 1)
        const name = text(view.getUint8(entry + 2))
        if (!ARRAYS[datatype] || elements === 0) throw rejected(`field ${name} of type ${datatype} x ${elements}`, { stamp })
        const width = ARRAYS[datatype].BYTES_PER_ELEMENT * elements
        fields.push({ name, datatype, count: elements, width })
        pointWidth += width
    }
    if (at !== bodyAt) throw rejected('header shorter than it says', { stamp })
    const bodySize = count * pointWidth
    if (bodySize > MOST_BYTES) throw rejected(`body of ${bodySize} bytes`, { stamp })
    return { stamp, frameId, count, stepUm, encoding, bodyAt, bodySize, fields }
}

/** The bytes of a DEFLATE stream that must inflate to exactly `size` bytes. */
async function inflate(compressed, size) {
    if (size > compressed.length * MOST_INFLATED) throw new RangeError('compressed body too small')
    const { readable, writable } = new DecompressionStream('deflate-raw')
    const writer = writable.getWriter()
    const reader = readable.getReader()
    async function feed() {
        for (let at = 0; at < compressed.length; at += INFLATE_STEP) await writer.write(compressed.subarray(at, at + INFLATE_STEP))
        await writer.close()
    }
    feed().catch(() => {})

    const chunks = []
    let length = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.length
        if (length > size) {
            reader.cancel().catch(() => {})
            throw new RangeError('compressed body too long')
        }
        chunks.push(value)
    }
    if (length !== size) throw new RangeError('compressed body cut short')
    const out = new Uint8Array(size)
    let at = 0
    for (const chunk of chunks) {
        out.set(chunk, at)
        at += chunk.length
    }
    return out
}

function decodePositions(body, count, stepUm) {
    const positions = new Float32Array(count * 3)
    for (let axis = 0; axis < 3; axis++) {
        const low = axis * 2 * count
        const high = low + count
        let step = 0
        for (let i = 0; i < count; i++) {
            const coded = body[low + i] | (body[high + i] << 8)
            step = ((step + ((coded >>> 1) ^ -(coded & 1))) << 16) >> 16
            positions[i * 3 + axis] = step === INVALID_STEP ? NaN : step * stepUm / 1e6
        }
    }
    for (let i = 0; i < positions.length; i += 3) {
        if (Number.isNaN(positions[i] + positions[i + 1] + positions[i + 2])) positions.fill(NaN, i, i + 3)
    }
    return positions
}

function decodeField(body, at, count, { datatype, width }) {
    const bytes = new Uint8Array(count * width)
    for (let k = 0; k < width; k++) {
        const plane = at + k * count
        for (let i = 0; i < count; i++) bytes[i * width + k] = body[plane + i]
    }
    return new ARRAYS[datatype](bytes.buffer)
}

function decodeBody({ stamp, frameId, count, stepUm, fields }, body) {
    let at = POSITION_WIDTH * count
    const columns = fields.map((field) => {
        const values = decodeField(body, at, count, field)
        at += field.width * count
        return [field.name, values]
    })
    return {
        stamp,
        frameId,
        count,
        stepMetres: stepUm / 1e6,
        positions: decodePositions(body, count, stepUm),
        fields: Object.fromEntries(columns),
    }
}

/**
 * Decode a packed point cloud message whose body is not compressed.
 * @param {ArrayBuffer} buffer
 * @returns {{stamp: {sec: number, nanosec: number}, frameId: string, count: number, stepMetres: number,
 *   positions: Float32Array, fields: Object<string, ArrayBufferView>}|null}
 *   positions are x, y and z of each point in metres, NaN for an invalid point. fields has the values of each other
 *   field, point after point. null when the message does not start with the mark of a packed one.
 * @throws {RangeError} When the message is damaged or of a kind that is not known. Its `stamp` is there when the
 *   message reaches that far, and `needsInflate` is true when the body is compressed.
 */
export function decodePacked(buffer) {
    const header = readPackedHeader(buffer)
    if (!header) return null
    const { stamp, encoding, bodyAt, bodySize } = header
    if (encoding === DEFLATED_BODY) throw rejected('compressed body', { stamp, needsInflate: true })
    if (buffer.byteLength - bodyAt !== bodySize) throw rejected('body of another length than the header gives', { stamp })
    return decodeBody(header, new Uint8Array(buffer, bodyAt))
}

/**
 * Decode a packed point cloud message, whether or not its body is compressed.
 * @param {ArrayBuffer} buffer
 * @returns {Promise<object|null>} As decodePacked. Rejects with the same RangeError.
 */
export async function decodePackedAsync(buffer) {
    const header = readPackedHeader(buffer)
    if (header?.encoding !== DEFLATED_BODY) return decodePacked(buffer)
    const { stamp, bodyAt, bodySize } = header
    try {
        return decodeBody(header, await inflate(new Uint8Array(buffer, bodyAt), bodySize))
    } catch (error) {
        throw rejected(error.message, { stamp })
    }
}
