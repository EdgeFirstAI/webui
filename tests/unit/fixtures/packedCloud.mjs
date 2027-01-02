// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { deflateRawSync } from 'node:zlib'
import { POINT_FIELD_DATATYPE } from '../../../src/js/vocabulary.js'

const { INT8, UINT8, INT16, UINT16, INT32, UINT32, FLOAT32, FLOAT64 } = POINT_FIELD_DATATYPE
const WIDTHS = { [INT8]: 1, [UINT8]: 1, [INT16]: 2, [UINT16]: 2, [INT32]: 4, [UINT32]: 4, [FLOAT32]: 4, [FLOAT64]: 8 }
const INVALID = -32768

/**
 * The header of a packed point cloud message.
 * @param {object} header
 * @param {{name: string, datatype: number, count?: number}[]} header.fields
 * @returns {Buffer}
 */
export function packedHeader({ version = 1, encoding = 0, sec = 100, nanosec = 0, count = 0, stepUm = 2000, frameId = 'lidar', fields = [] }) {
    const frame = Buffer.from(frameId)
    const fixed = Buffer.alloc(26)
    fixed.write('PCPK', 0, 'latin1')
    fixed[4] = version
    fixed[5] = encoding
    fixed.writeInt32LE(sec, 8)
    fixed.writeUInt32LE(nanosec, 12)
    fixed.writeUInt32LE(count, 16)
    fixed.writeUInt32LE(stepUm, 20)
    fixed.writeUInt16LE(frame.length, 24)
    const entries = fields.map(({ name, datatype, count: elements = 1 }) => {
        const text = Buffer.from(name)
        return Buffer.concat([Buffer.from([datatype, elements, text.length]), text])
    })
    const header = Buffer.concat([fixed, frame, Buffer.from([fields.length]), ...entries])
    header.writeUInt16LE(header.length, 6)
    return header
}

/** The bytes of a Buffer in an ArrayBuffer of their own. */
export const arrayBufferOf = (bytes) => Uint8Array.from(bytes).buffer

/**
 * A packed point cloud message.
 * @param {object} cloud The arguments of packedHeader, with points in place of its count.
 * @param {object[]} cloud.points One object per point: x, y and z in metres, and a number for each field, or an array of
 *   them for a field with a count over 1; a missing one is 0.
 * @param {{compressed?: boolean}} [options]
 * @returns {ArrayBuffer}
 */
export function encodePacked({ points, fields = [], stepUm = 2000, ...rest }, { compressed = true } = {}) {
    const n = points.length
    const planes = []
    const steps = points.map(({ x, y, z }) => (
        [x, y, z].every(Number.isFinite) ? [x, y, z].map((v) => Math.sign(v) * Math.round(Math.abs(v) * 1e6 / stepUm)) : [INVALID, INVALID, INVALID]
    ))
    for (let axis = 0; axis < 3; axis++) {
        const coded = Buffer.alloc(n * 2)
        let previous = 0
        steps.forEach((step, i) => {
            const difference = ((step[axis] - previous) << 16) >> 16
            const folded = ((difference << 1) ^ (difference >> 15)) & 0xffff
            coded[i] = folded & 0xff
            coded[n + i] = folded >> 8
            previous = step[axis]
        })
        planes.push(coded)
    }
    for (const { name, datatype, count = 1 } of fields) {
        const width = WIDTHS[datatype]
        const coded = Buffer.alloc(n * width * count)
        points.forEach((point, i) => {
            const elements = [point[name] ?? 0].flat()
            for (let element = 0; element < count; element++) {
                const value = Buffer.alloc(8)
                if (datatype === FLOAT32) value.writeFloatLE(elements[element] ?? 0)
                else if (datatype === FLOAT64) value.writeDoubleLE(elements[element] ?? 0)
                else value.writeInt32LE((elements[element] ?? 0) | 0)
                for (let k = 0; k < width; k++) coded[(element * width + k) * n + i] = value[k]
            }
        })
        planes.push(coded)
    }
    const body = Buffer.concat(planes)
    const header = packedHeader({ ...rest, encoding: compressed ? 1 : 0, count: n, stepUm, fields })
    return arrayBufferOf(Buffer.concat([header, compressed ? deflateRawSync(body, { level: 1 }) : body]))
}
