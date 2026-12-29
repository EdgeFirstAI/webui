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
 * Commands for the mode of the controller, sent one at a time with the last one asked for sent last.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @param {function(string): Promise<boolean>} confirm Starts a wait and resolves, at its end, whether the
 *   controller reports the given mode.
 * @returns {{wanted: string|null, set: function(string): Promise<'changed'|'failed'|'unconfirmed'|'superseded'>}}
 *   `wanted` is the last mode asked for until its request is answered and `set` has resolved for it, and null
 *   otherwise. `set` sends the mode at once unless a request is unanswered; then it waits for that answer and
 *   takes the place of a mode that already waits. `confirm` is called when the mode is sent. `set` resolves
 *   'failed' when the route does not take the mode before `confirm` resolves or the name is not a DRIVE_MODES
 *   entry, otherwise 'changed' when `confirm` resolves true and 'unconfirmed' when it resolves false, whether
 *   or not the request is answered by then; and 'superseded' when a later mode was asked for first.
 */
export function modeCommands(source, confirm) {
    let flying = false
    let waiting = null
    let latest = 0
    let wanted = null
    async function send(mode, asked) {
        flying = true
        const confirmed = confirm(mode).then((reported) => (reported ? 'changed' : 'unconfirmed'))
        const answered = setDriveMode(source, mode).then((taken) => {
            const next = waiting
            waiting = null
            flying = next !== null
            if (next !== null) send(next.mode, next.asked).then(next.resolve)
            return taken ? confirmed : 'failed'
        })
        answered.then(() => {
            if (asked === latest) wanted = null
        })
        const result = await Promise.race([answered, confirmed])
        return asked === latest ? result : 'superseded'
    }
    return {
        get wanted() {
            return wanted
        },
        set(mode) {
            if (!DRIVE_MODES.includes(mode)) return Promise.resolve('failed')
            const asked = ++latest
            wanted = mode
            if (!flying) return send(mode, asked)
            waiting?.resolve('superseded')
            return new Promise((resolve) => {
                waiting = { mode, asked, resolve }
            })
        },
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
