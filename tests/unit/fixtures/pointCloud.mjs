// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { POINT_FIELD_DATATYPE } from '../../../src/js/vocabulary.js'

const { UINT8, UINT16, INT32, UINT32, FLOAT32 } = POINT_FIELD_DATATYPE
const XYZ = [['x', FLOAT32], ['y', FLOAT32], ['z', FLOAT32]]

/** Point layouts, each a list of [field name, datatype] packed without padding. */
export const LAYOUTS = {
    xyz: XYZ,
    clusters: [...XYZ, ['cluster_id', UINT32]],
    fusion: [...XYZ, ['vision_class', UINT16], ['instance_id', UINT16], ['track_id', UINT32]],
    fusionReflect: [...XYZ, ['vision_class', UINT16], ['instance_id', UINT16], ['track_id', UINT32], ['reflect', UINT8]],
    fusionModel: [...XYZ, ['fusion_class', UINT8], ['vision_class', UINT8], ['instance_id', UINT16]],
    fusionModelReflect: [
        ...XYZ, ['fusion_class', UINT8], ['vision_class', UINT8], ['instance_id', UINT16], ['reflect', UINT8],
    ],
}

const WRITERS = {
    [UINT8]: [1, (v, o, x) => v.setUint8(o, x)],
    [UINT16]: [2, (v, o, x) => v.setUint16(o, x, true)],
    [INT32]: [4, (v, o, x) => v.setInt32(o, x, true)],
    [UINT32]: [4, (v, o, x) => v.setUint32(o, x, true)],
    [FLOAT32]: [4, (v, o, x) => v.setFloat32(o, x, true)],
}

/**
 * A little-endian CDR PointCloud2 message.
 * @param {[string, number][]} layout an entry of LAYOUTS
 * @param {object[]} points one object per point, keyed by field name; a missing field is 0
 * @returns {ArrayBuffer}
 */
export function encodePointCloud(layout, points) {
    const step = layout.reduce((n, [, type]) => n + WRITERS[type][0], 0)
    const view = new DataView(new ArrayBuffer(512 + points.length * step))
    let o = 4
    const u8 = (x) => { view.setUint8(o, x); o += 1 }
    const u32 = (x) => { o = 4 * Math.ceil(o / 4); view.setUint32(o, x, true); o += 4 }
    const string = (s) => { u32(s.length + 1); for (const c of s) u8(c.charCodeAt(0)); u8(0) }

    view.setUint8(1, 1)
    u32(1700000000)
    u32(0)
    string('lidar')
    u32(1)
    u32(points.length)
    u32(layout.length)
    let offset = 0
    for (const [name, type] of layout) {
        string(name)
        u32(offset)
        u8(type)
        u32(1)
        offset += WRITERS[type][0]
    }
    u8(0)
    u32(step)
    u32(step * points.length)
    u32(step * points.length)
    for (const point of points) {
        for (const [name, type] of layout) {
            const [size, write] = WRITERS[type]
            write(view, o, point[name] ?? 0)
            o += size
        }
    }
    u8(1)
    return view.buffer.slice(0, o)
}
