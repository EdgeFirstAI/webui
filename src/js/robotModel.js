// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

const VERTEX_FLOATS = 4

/**
 * Read a robot model.
 * @param {{binary: string, offset?: number[], yaw?: number,
 *   parts: Object<string, {v: number[], i: number[], e?: number[]}>}} description Each part gives `[byteOffset,
 *   count]` into the binary, little-endian: `v` its vertices, four 32-bit floats each, x forward, y left and z up
 *   in metres and a tone; `i` its triangles' vertex indices, unsigned 32-bit; `e` the points along its edges, laid
 *   out as vertices. `offset`, metres, and `yaw`, radians, place the model from the floor under the module.
 * @param {ArrayBuffer} binary
 * @returns {{offset: number[], yaw: number, parts: {vertices: Float32Array, indices: Uint32Array, edges: Float32Array}[]}}
 * @throws {Error} When a part does not fit the binary or its vertices.
 */
export function readRobotModel(description, binary) {
    const { offset = [0, 0, 0], yaw = 0, parts } = description
    if (offset.length !== 3 || ![...offset, yaw].every(Number.isFinite)) throw new RangeError('model place')
    const read = Object.values(parts).map(({ v, i, e = [0, 0] }) => {
        const vertices = new Float32Array(binary, v[0], v[1] * VERTEX_FLOATS)
        const indices = new Uint32Array(binary, i[0], i[1])
        const edges = new Float32Array(binary, e[0], e[1] * VERTEX_FLOATS)
        if (indices.some((index) => index >= v[1])) throw new RangeError('model index')
        return { vertices, indices, edges }
    })
    if (read.length === 0) throw new RangeError('model without parts')
    return { offset, yaw, parts: read }
}

/**
 * Fetch the robot model a device serves.
 * @param {string} url Address of the description; its `binary` is an address relative to it.
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<object|null>} As readRobotModel; null when there is none or it cannot be read.
 */
export async function loadRobotModel(url, fetchImpl = fetch) {
    try {
        const reply = await fetchImpl(url)
        if (!reply.ok || !reply.headers.get('content-type')?.includes('json')) return null
        const description = await reply.json()
        const binary = await fetchImpl(new URL(description.binary, url).href)
        if (!binary.ok) return null
        return readRobotModel(description, await binary.arrayBuffer())
    } catch (error) {
        console.warn('Navigation: robot model not read:', error.message)
        return null
    }
}
