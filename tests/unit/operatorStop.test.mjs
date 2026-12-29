// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    answerStopRequest,
    holdStop,
    releaseStop,
    stopCommands,
    stopControls,
    STOP_PATH,
} from '../../src/js/operatorStop.js'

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

function gated() {
    const calls = []
    return {
        calls,
        request: (method) =>
            new Promise((resolve) => {
                calls.push({ method, answer: (status = 204) => resolve({ status, body: null }) })
            }),
        methods: () => calls.map((call) => call.method),
    }
}

test('every hold is sent at once', async () => {
    const source = gated()
    const stop = stopCommands(source)
    const first = stop.hold()
    const second = stop.hold()
    assert.deepEqual(source.methods(), ['POST', 'POST'])
    source.calls[0].answer()
    source.calls[1].answer(500)
    assert.equal(await first, true)
    assert.equal(await second, false)
})

test('releases asked for while one is in flight share its request', async () => {
    const source = gated()
    const stop = stopCommands(source)
    const first = stop.release()
    const second = stop.release()
    assert.deepEqual(source.methods(), ['DELETE'])
    source.calls[0].answer()
    assert.equal(await first, true)
    assert.equal(await second, true)
    const third = stop.release()
    assert.deepEqual(source.methods(), ['DELETE', 'DELETE'])
    source.calls[1].answer(500)
    assert.equal(await third, false)
})

test('a hold asked for during a release is sent at once and again after the release', async () => {
    const source = gated()
    const stop = stopCommands(source)
    const release = stop.release()
    const hold = stop.hold()
    const again = stop.hold()
    assert.deepEqual(source.methods(), ['DELETE', 'POST', 'POST'])
    source.calls[1].answer()
    source.calls[2].answer()
    source.calls[0].answer()
    assert.equal(await release, true)
    await Promise.resolve()
    assert.deepEqual(source.methods(), ['DELETE', 'POST', 'POST', 'POST'])
    source.calls[3].answer()
    assert.equal(await hold, true)
    assert.equal(await again, true)
})

test('a hold is not held when the hold sent after a release fails', async () => {
    const source = gated()
    const stop = stopCommands(source)
    stop.release()
    const hold = stop.hold()
    source.calls[1].answer()
    source.calls[0].answer()
    await new Promise((resolve) => setImmediate(resolve))
    source.calls[2].answer(500)
    assert.equal(await hold, false)
})

function page() {
    const source = gated()
    const waits = []
    const warnings = []
    const controls = stopControls(source, {
        heldAfterWait: () => new Promise((resolve) => waits.push(resolve)),
        warn: (text) => warnings.push(text),
    })
    return { source, waits, warnings, controls }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

test('a stop is sent and its wait for the status starts before the request is answered', () => {
    const { source, waits, controls } = page()
    controls.stop()
    assert.deepEqual(source.methods(), ['POST'])
    assert.equal(waits.length, 1)
})

test('a stop the status shows as held after the wait warns of nothing', async () => {
    const { source, waits, warnings, controls } = page()
    controls.stop()
    source.calls[0].answer()
    waits[0](true)
    await settle()
    assert.deepEqual(warnings, [])
})

test('a stop the status does not show after the wait is warned of while its request is unanswered', async () => {
    const { waits, warnings, controls } = page()
    controls.stop()
    waits[0](false)
    await settle()
    assert.deepEqual(warnings, ['Stop not confirmed by the controller'])
})

test('a stop the route refuses is warned of once', async () => {
    const { source, waits, warnings, controls } = page()
    controls.stop()
    source.calls[0].answer(500)
    await settle()
    assert.deepEqual(warnings, ['Stop not sent'])
    waits[0](false)
    await settle()
    assert.deepEqual(warnings, ['Stop not sent'])
})

test('a stop released before its wait ends is not warned of', async () => {
    const { source, waits, warnings, controls } = page()
    controls.stop()
    source.calls[0].answer()
    controls.release()
    source.calls[1].answer()
    waits[0](false)
    await settle()
    assert.deepEqual(warnings, [])
})

test('only the wait of the last stop warns', async () => {
    const { source, waits, warnings, controls } = page()
    controls.stop()
    controls.stop()
    assert.deepEqual(source.methods(), ['POST', 'POST'])
    waits[0](false)
    await settle()
    assert.deepEqual(warnings, [])
    waits[1](false)
    await settle()
    assert.deepEqual(warnings, ['Stop not confirmed by the controller'])
})

test('a release the route refuses is warned of', async () => {
    const { source, warnings, controls } = page()
    controls.release()
    source.calls[0].answer(500)
    await settle()
    assert.deepEqual(warnings, ['Stop not released'])
})
