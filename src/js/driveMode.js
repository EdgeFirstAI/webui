// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** Path of the route that sets the mode of the controller. */
export const MODE_PATH = '/api/navigation/mode'

/** Modes the controller is switched between: 'preview' plans paths and drives none, 'drive' drives them. */
export const DRIVE_MODES = Object.freeze(['preview', 'drive'])

/** Sentence that says what each of the DRIVE_MODES does. */
export const DRIVE_MODE_HINTS = Object.freeze({
    preview: 'The path to a goal is planned and shown. The robot is not driven until you switch to Drive.',
    drive: 'The robot drives to its goal.',
})

/**
 * Ask for a mode of the controller.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @param {string} mode A DRIVE_MODES entry.
 * @returns {Promise<boolean>} True when the route answers with a 2xx status. False without a request for a mode
 *   outside DRIVE_MODES, and when the request fails.
 */
export async function setDriveMode(source, mode) {
    if (!DRIVE_MODES.includes(mode)) return false
    try {
        const reply = await source.request('POST', MODE_PATH, { mode })
        return reply?.status >= 200 && reply.status <= 299
    } catch {
        return false
    }
}

/**
 * Answer a request on the mode route for a simulated controller.
 * @param {string} method
 * @param {string} path
 * @param {object|null|undefined} body
 * @param {{setMode: function(string): void}} controller
 * @returns {{status: number, body: *}|null} null for a path other than MODE_PATH. POST answers 204 after
 *   setting the mode, or 400 with `{error}` for a body whose mode is not a DRIVE_MODES entry. Another method
 *   answers 405.
 */
export function answerModeRequest(method, path, body, { setMode }) {
    if (path !== MODE_PATH) return null
    if (method !== 'POST') return { status: 405, body: null }
    if (!DRIVE_MODES.includes(body?.mode)) return { status: 400, body: { error: 'mode must be preview or drive' } }
    setMode(body.mode)
    return { status: 204, body: null }
}
