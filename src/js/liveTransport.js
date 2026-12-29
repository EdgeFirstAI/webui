// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import createReconnectingSocket from './reconnectingSocket.js'

function parseJson(text) {
    if (!text) return null
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}

/** Time, in milliseconds, after which a request that is not answered fails. */
export const REQUEST_TIMEOUT_MS = 10000

/**
 * Transport over the device's WebSocket topics and REST routes.
 * @param {object} [options]
 * @param {function(object): {stop: function(): void}} [options.socketFactory] Takes `{url, label, onmessage}`.
 * @param {typeof fetch} [options.fetchImpl]
 * @param {function(number): AbortSignal} [options.timeoutSignal] Signal that aborts after the given ms.
 * @param {function(): number} [options.clock] Monotonic clock in ms.
 * @returns {{kind: 'live',
 *   open: function(string, function(ArrayBuffer): void): function(): void,
 *   request: function(string, string, object=): Promise<{status: number, body: *}>,
 *   now: function(): number}}
 *   open connects `/api/rt/<key>/` and returns a function that closes it. request sends `body` as JSON and
 *   resolves with the HTTP status and the parsed JSON reply (null when empty or not JSON), or
 *   `{status: 0, body: null}` when the request fails or is not answered within REQUEST_TIMEOUT_MS.
 */
export function createLiveTransport({
    socketFactory = createReconnectingSocket,
    fetchImpl = fetch,
    timeoutSignal = (ms) => AbortSignal.timeout(ms),
    clock = () => performance.now(),
} = {}) {
    function open(key, onBytes) {
        const socket = socketFactory({ url: `/api/rt/${key}/`, label: key, onmessage: (event) => onBytes(event.data) })
        return () => socket.stop()
    }

    async function request(method, path, body) {
        const init = { method, headers: {}, signal: timeoutSignal(REQUEST_TIMEOUT_MS) }
        if (body !== undefined && body !== null) {
            init.headers['Content-Type'] = 'application/json'
            init.body = JSON.stringify(body)
        }
        let response
        let text
        try {
            response = await fetchImpl(path, init)
            text = await response.text()
        } catch {
            return { status: 0, body: null }
        }
        return { status: response.status, body: parseJson(text) }
    }

    return { kind: 'live', open, request, now: () => clock() }
}
