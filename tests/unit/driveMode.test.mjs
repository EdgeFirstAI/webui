// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    answerModeRequest,
    DRIVE_MODE_HINTS,
    DRIVE_MODES,
    MODE_PATH,
    modeCommands,
    setDriveMode,
} from '../../src/js/driveMode.js'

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

function gated() {
    const calls = []
    return {
        calls,
        request: (method, path, body) =>
            new Promise((resolve) => {
                calls.push({ mode: body.mode, answer: (status = 204) => resolve({ status, body: null }) })
            }),
        modes: () => calls.map((call) => call.mode),
    }
}

function confirmer() {
    const asked = []
    return {
        asked,
        confirm: (mode) =>
            new Promise((resolve) => {
                asked.push({ mode, answer: resolve })
            }),
    }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

test('a mode is sent and its wait for the status starts before the request is answered', () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    assert.equal(modes.wanted, null)
    modes.set('drive')
    assert.deepEqual(source.modes(), ['drive'])
    assert.deepEqual(status.asked.map((ask) => ask.mode), ['drive'])
    assert.equal(modes.wanted, 'drive')
})

test('a mode the route takes and the controller reports is changed', async () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    const drive = modes.set('drive')
    source.calls[0].answer()
    await settle()
    assert.equal(modes.wanted, 'drive')
    status.asked[0].answer(true)
    assert.equal(await drive, 'changed')
    assert.equal(modes.wanted, null)
})

test('a mode the route takes and the controller does not report is unconfirmed', async () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    const preview = modes.set('preview')
    source.calls[0].answer()
    await settle()
    status.asked[0].answer(false)
    assert.equal(await preview, 'unconfirmed')
    assert.equal(modes.wanted, null)
})

test('a mode the controller does not report is unconfirmed while its request is unanswered', async () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    const preview = modes.set('preview')
    status.asked[0].answer(false)
    assert.equal(await preview, 'unconfirmed')
    assert.equal(modes.wanted, 'preview')
    const drive = modes.set('drive')
    assert.deepEqual(source.modes(), ['preview'])
    source.calls[0].answer()
    await settle()
    assert.deepEqual(source.modes(), ['preview', 'drive'])
    source.calls[1].answer()
    status.asked[1].answer(true)
    assert.equal(await drive, 'changed')
})

test('an unconfirmed mode is wanted until its request is answered', async () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    const drive = modes.set('drive')
    status.asked[0].answer(false)
    assert.equal(await drive, 'unconfirmed')
    await settle()
    assert.equal(modes.wanted, 'drive')
    source.calls[0].answer(0)
    await settle()
    assert.equal(modes.wanted, null)
    assert.deepEqual(source.modes(), ['drive'])
})

test('a mode the route refuses has failed before its wait ends', async () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    const preview = modes.set('preview')
    source.calls[0].answer(500)
    assert.equal(await preview, 'failed')
    assert.equal(modes.wanted, null)
})

test('modes asked for during a request wait for it and only the last one is sent', async () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    const first = modes.set('drive')
    const second = modes.set('preview')
    const third = modes.set('drive')
    const fourth = modes.set('preview')
    assert.deepEqual(source.modes(), ['drive'])
    assert.equal(modes.wanted, 'preview')
    assert.equal(await second, 'superseded')
    assert.equal(await third, 'superseded')
    source.calls[0].answer(500)
    assert.equal(await first, 'superseded')
    await settle()
    assert.deepEqual(source.modes(), ['drive', 'preview'])
    source.calls[1].answer()
    status.asked[1].answer(true)
    assert.equal(await fourth, 'changed')
    assert.equal(modes.wanted, null)
})

test('a mode asked for while an earlier one waits for the status is sent at once and supersedes it', async () => {
    const source = gated()
    const status = confirmer()
    const modes = modeCommands(source, status.confirm)
    const drive = modes.set('drive')
    source.calls[0].answer()
    await settle()
    const preview = modes.set('preview')
    assert.deepEqual(source.modes(), ['drive', 'preview'])
    status.asked[0].answer(false)
    assert.equal(await drive, 'superseded')
    assert.equal(modes.wanted, 'preview')
    source.calls[1].answer()
    status.asked[1].answer(true)
    assert.equal(await preview, 'changed')
})

test('a name that is not a mode is not sent', async () => {
    const source = gated()
    const modes = modeCommands(source, async () => true)
    assert.equal(await modes.set('watch'), 'failed')
    assert.deepEqual(source.modes(), [])
    assert.equal(modes.wanted, null)
})
