// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** Width of the window `rate` counts arrivals over, in ms. */
export const RATE_WINDOW_MS = 2000

/**
 * Fan out the message bytes of a transport to any number of subscribers per key.
 * @param {{kind: string, open: function(string, function(ArrayBuffer): void): function(): void,
 *   request: function(string, string, object=): Promise<{status: number, body: *}>, now: function(): number}} transport
 * @returns {{kind: string,
 *   subscribe: function(string, function(ArrayBuffer): void): function(): void,
 *   request: function(string, string, object=): Promise<{status: number, body: *}>,
 *   now: function(): number,
 *   rate: function(string): (number|null)}}
 *   subscribe opens one transport subscription per key, shared by every subscriber, and returns an
 *   unsubscribe function; the last unsubscribe of a key closes it. now is the transport's clock in ms.
 *   rate is arrivals per second over the last RATE_WINDOW_MS of now(), or null before any arrival on the key.
 */
export function createTopicSource(transport) {
    const topics = new Map()
    const arrivals = new Map()

    function trim(times, nowMs) {
        while (times.length > 0 && times[0] <= nowMs - RATE_WINDOW_MS) times.shift()
    }

    function record(key) {
        const nowMs = transport.now()
        if (!arrivals.has(key)) arrivals.set(key, [])
        const times = arrivals.get(key)
        times.push(nowMs)
        trim(times, nowMs)
    }

    function subscribe(key, onBytes) {
        let topic = topics.get(key)
        const entry = { onBytes }
        if (topic) {
            topic.subscribers.add(entry)
        } else {
            topic = { subscribers: new Set([entry]), close: null }
            topics.set(key, topic)
            const subscribers = topic.subscribers
            try {
                topic.close = transport.open(key, (bytes) => {
                    record(key)
                    for (const s of [...subscribers]) s.onBytes(bytes)
                })
            } catch (error) {
                topics.delete(key)
                throw error
            }
        }
        let active = true
        return () => {
            if (!active) return
            active = false
            topic.subscribers.delete(entry)
            if (topic.subscribers.size === 0) {
                topics.delete(key)
                topic.close()
            }
        }
    }

    function rate(key) {
        const times = arrivals.get(key)
        if (!times) return null
        trim(times, transport.now())
        return times.length / (RATE_WINDOW_MS / 1000)
    }

    return {
        kind: transport.kind,
        subscribe,
        request: (method, path, body) => transport.request(method, path, body),
        now: () => transport.now(),
        rate,
    }
}
