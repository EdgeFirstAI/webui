// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerStopRequest, holdStop, releaseStop, STOP_PATH } from '../../src/js/operatorStop.js'

function recorder(reply) {
    const calls = []
    return {
        calls,
        request: async (method, path, body) => {
            calls.push({ method, path, body })
            if (reply instanceof Error) throw reply
            return reply
        },
    }
}

test('holding the stop posts to the stop route without a body', async () => {
    const source = recorder({ status: 204, body: null })
    assert.equal(await holdStop(source), true)
    assert.deepEqual(source.calls, [{ method: 'POST', path: STOP_PATH, body: undefined }])
})

test('releasing the stop sends a delete to the stop route', async () => {
    const source = recorder({ status: 204, body: null })
    assert.equal(await releaseStop(source), true)
    assert.deepEqual(source.calls, [{ method: 'DELETE', path: STOP_PATH, body: undefined }])
})

test('a stop the route refuses or cannot be asked for is not held or released', async () => {
    for (const reply of [{ status: 404, body: null }, { status: 500, body: null }, { status: 0, body: null }, new Error('offline')]) {
        assert.equal(await holdStop(recorder(reply)), false)
        assert.equal(await releaseStop(recorder(reply)), false)
    }
})

test('the simulated stop route holds and releases the stop of the controller', () => {
    const held = []
    const controller = { setStop: (on) => held.push(on) }
    assert.deepEqual(answerStopRequest('POST', STOP_PATH, null, controller), { status: 204, body: null })
    assert.deepEqual(answerStopRequest('POST', STOP_PATH, { stop: false }, controller), { status: 204, body: null })
    assert.deepEqual(answerStopRequest('DELETE', STOP_PATH, null, controller), { status: 204, body: null })
    assert.deepEqual(held, [true, true, false])
})

test('the simulated stop route refuses another method and leaves other paths', () => {
    const controller = { setStop: () => assert.fail('stop set') }
    assert.equal(answerStopRequest('GET', STOP_PATH, null, controller).status, 405)
    assert.equal(answerStopRequest('PUT', STOP_PATH, null, controller).status, 405)
    assert.equal(answerStopRequest('POST', '/api/navigation/mode', null, controller), null)
})
