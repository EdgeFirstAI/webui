// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadRobotModel, readRobotModel } from '../../src/js/robotModel.js'

const URL_ = 'http://127.0.0.1/models/robot.json'

function model(lastIndex = 2) {
    const binary = new ArrayBuffer(3 * 16 + 12 + 16)
    new Float32Array(binary, 0, 12).set([0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1])
    new Uint32Array(binary, 48, 3).set([0, 1, lastIndex])
    new Float32Array(binary, 60, 4).set([0.5, 0, 0, 2])
    return { description: { binary: 'robot.bin', offset: [-0.1, 0, 0.05], yaw: 0.1, parts: { body: { v: [0, 3], i: [48, 3], e: [60, 1] } } }, binary }
}

const reply = (body, type = 'application/json', ok = true) => ({
    ok, headers: new Map([['content-type', type]]), json: async () => body, arrayBuffer: async () => body,
})

test('the parts are read from the binary', () => {
    const { description, binary } = model()
    const { offset, yaw, parts } = readRobotModel(description, binary)
    assert.deepEqual([offset, yaw], [[-0.1, 0, 0.05], 0.1])
    assert.deepEqual([...parts[0].indices], [0, 1, 2])
    assert.equal(parts[0].vertices[4], 1)
    assert.deepEqual([...parts[0].edges], [0.5, 0, 0, 2])
})

test('a part that does not fit is refused', () => {
    const { description, binary } = model(3)
    assert.throws(() => readRobotModel(description, binary))
    assert.throws(() => readRobotModel(model().description, new ArrayBuffer(20)))
    assert.throws(() => readRobotModel({ ...model().description, parts: {} }, model().binary))
})

test('the binary is fetched from beside the description', async () => {
    const { description, binary } = model()
    const asked = []
    const loaded = await loadRobotModel(URL_, async (url) => {
        asked.push(url)
        return url.endsWith('.json') ? reply(description) : reply(binary, 'application/octet-stream')
    })
    assert.deepEqual(asked, [URL_, 'http://127.0.0.1/models/robot.bin'])
    assert.equal(loaded.parts.length, 1)
})

test('a missing model, a page in its place and a failed request give none', async () => {
    assert.equal(await loadRobotModel(URL_, async () => reply('', 'text/plain', false)), null)
    assert.equal(await loadRobotModel(URL_, async () => reply('<html>', 'text/html')), null)
    assert.equal(await loadRobotModel(URL_, async () => { throw new TypeError('offline') }), null)
})
