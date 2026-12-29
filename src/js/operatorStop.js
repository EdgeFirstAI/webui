// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** Path of the routes that hold and release the operator's stop of the controller. */
export const STOP_PATH = '/api/navigation/stop'

/** Sentence shown while the operator's stop is held. */
export const STOP_HELD_HINT = 'The stop is held. Release it, then set a goal to drive.'

/** Time, in milliseconds, after which the controller's status is to show a stop or a mode that was asked for. */
export const CONTROLLER_REPLY_MS = 3000

async function succeeds(send) {
    try {
        const reply = await send()
        return reply?.status >= 200 && reply.status <= 299
    } catch {
        return false
    }
}

/**
 * Hold the operator's stop.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @returns {Promise<boolean>} true on a 2xx status; false on any other status, a rejection or a throw.
 */
export function holdStop(source) {
    return succeeds(() => source.request('POST', STOP_PATH))
}

/**
 * Release the operator's stop.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @returns {Promise<boolean>} true on a 2xx status; false on any other status, a rejection or a throw.
 */
export function releaseStop(source) {
    return succeeds(() => source.request('DELETE', STOP_PATH))
}

/**
 * Commands for the operator's stop, ordered so that no release is the last request after a later hold.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @returns {{hold: function(): Promise<boolean>, release: function(): Promise<boolean>}} `hold` sends a hold
 *   at once and resolves as holdStop does. While a release is in flight it also sends one more hold after that
 *   release answers, shared by every hold asked for meanwhile, and resolves true only when both are taken.
 *   `release` sends a release, or shares the one in flight, and resolves as releaseStop does.
 */
export function stopCommands(source) {
    let releasing = null
    let holdAgain = null
    return {
        hold() {
            const now = holdStop(source)
            if (releasing === null) return now
            holdAgain ??= releasing.then(() => holdStop(source))
            return Promise.all([now, holdAgain]).then((taken) => taken.every(Boolean))
        },
        release() {
            releasing ??= releaseStop(source).finally(() => {
                releasing = null
                holdAgain = null
            })
            return releasing
        },
    }
}

/**
 * Stop and release actions that warn when one is not carried out.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @param {object} feedback
 * @param {function(): Promise<boolean>} feedback.heldAfterWait Starts a wait and resolves, at its end, whether
 *   the controller reports the stop as held.
 * @param {function(string): void} feedback.warn Shows a warning.
 * @returns {{stop: function(): void, release: function(): void}} `stop` holds the stop as stopCommands does
 *   and starts a wait at once. It warns 'Stop not sent' when the hold is not taken, or else 'Stop not confirmed
 *   by the controller' when the wait resolves false; neither after a later `stop` or `release`. `release`
 *   releases the stop and warns 'Stop not released' when the release is not taken.
 */
export function stopControls(source, { heldAfterWait, warn }) {
    const commands = stopCommands(source)
    let latest = 0
    return {
        stop() {
            const asked = ++latest
            commands.hold().then((sent) => {
                if (sent || asked !== latest) return
                latest++
                warn('Stop not sent')
            })
            heldAfterWait().then((held) => {
                if (!held && asked === latest) warn('Stop not confirmed by the controller')
            })
        },
        release() {
            latest++
            commands.release().then((released) => {
                if (!released) warn('Stop not released')
            })
        },
    }
}

/**
 * Answer a request on the stop route for a simulated controller.
 * @param {string} method
 * @param {string} path
 * @param {object|null|undefined} body Not read.
 * @param {{setStop: function(boolean): void}} controller
 * @returns {{status: number, body: *}|null} null for a path other than STOP_PATH. POST answers 204 after
 *   holding the stop and DELETE 204 after releasing it. Another method answers 405.
 */
export function answerStopRequest(method, path, body, { setStop }) {
    if (path !== STOP_PATH) return null
    if (method !== 'POST' && method !== 'DELETE') return { status: 405, body: null }
    setStop(method === 'POST')
    return { status: 204, body: null }
}
