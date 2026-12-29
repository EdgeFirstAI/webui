// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerModeRequest, DRIVE_MODE_HINTS, DRIVE_MODES, MODE_PATH, setDriveMode } from '../../src/js/driveMode.js'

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

test('the drive modes are preview and drive', () => {
    assert.deepEqual([...DRIVE_MODES], ['preview', 'drive'])
    assert.ok(Object.isFrozen(DRIVE_MODES))
    assert.deepEqual(DRIVE_MODE_HINTS, {
        preview: 'The path to a goal is planned and shown. The robot is not driven until you switch to Drive.',
        drive: 'The robot drives to its goal.',
    })
})

test('setting a drive mode posts it to the mode route', async () => {
    const source = recorder({ status: 204, body: null })
    assert.equal(await setDriveMode(source, 'preview'), true)
    assert.deepEqual(source.calls, [{ method: 'POST', path: MODE_PATH, body: { mode: 'preview' } }])
})

test('a mode the route refuses or cannot be asked for is not set', async () => {
    assert.equal(await setDriveMode(recorder({ status: 404, body: null }), 'drive'), false)
    assert.equal(await setDriveMode(recorder({ status: 0, body: null }), 'drive'), false)
    assert.equal(await setDriveMode(recorder(new Error('offline')), 'drive'), false)
})

test('a mode that is not a drive mode is not asked for', async () => {
    const source = recorder({ status: 204, body: null })
    assert.equal(await setDriveMode(source, 'watch'), false)
    assert.deepEqual(source.calls, [])
})

test('the simulated mode route sets the mode of the controller', () => {
    const set = []
    const controller = { setMode: (mode) => set.push(mode) }
    assert.deepEqual(answerModeRequest('POST', MODE_PATH, { mode: 'preview' }, controller), { status: 204, body: null })
    assert.deepEqual(answerModeRequest('POST', MODE_PATH, { mode: 'drive' }, controller), { status: 204, body: null })
    assert.deepEqual(set, ['preview', 'drive'])
})

test('the simulated mode route refuses another mode, another method and leaves other paths', () => {
    const controller = { setMode: () => assert.fail('mode set') }
    assert.equal(answerModeRequest('POST', MODE_PATH, { mode: 'watch' }, controller).status, 400)
    assert.equal(answerModeRequest('POST', MODE_PATH, null, controller).status, 400)
    assert.equal(answerModeRequest('GET', MODE_PATH, null, controller).status, 405)
    assert.equal(answerModeRequest('POST', '/api/navigation/goal', { mode: 'drive' }, controller), null)
})
