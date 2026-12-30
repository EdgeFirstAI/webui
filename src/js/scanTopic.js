// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import {
    TOPIC_POLL_MS, applyTopicPoll, classifyTopicResponse, createTopicGateState, decideSection, shouldPollTopics, topicStatusUrl,
} from './topicGate.js'

/** Topics a whole scan is taken from, the preferred one first. */
export const SCAN_TOPICS = Object.freeze(['fusion/lidar', 'lidar/points'])

const SERVICES = { 'fusion/lidar': 'fusion', 'lidar/points': 'lidarpub' }

const PACKED = 'format=packed'

/** The address of a scan topic's stream without packed scans, null when it does not ask for them. */
export function plainScanUrl(url) {
    return url.includes(PACKED) ? url.replace(PACKED, 'compress=false') : null
}

/**
 * Address of a scan topic's stream, with packed scans asked for.
 * @param {string} topic One of SCAN_TOPICS.
 * @param {{protocol: string, host: string}} location The page's location.
 * @returns {string} Absolute WebSocket address.
 */
export function scanUrl(topic, { protocol, host }) {
    return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/api/rt/${topic}/?${PACKED}`
}

/**
 * Follows which of SCAN_TOPICS to use: the first unless it is not published and the second is.
 * @param {object} options
 * @param {function(string): Promise<{status: number, contentType: (string|null), body: string}|null>} options.fetchStatus
 *   Answers a GET of the given address, null when it fails.
 * @param {function(): (object[]|null)} options.serviceStatuses As window.serviceCache.serviceStatuses, used when
 *   the server cannot tell which topics are published.
 * @param {function(string): void} options.onTopic Called with the topic to use, at the start and on each change.
 * @param {function(): number} [options.now] Clock in ms.
 * @param {function(function(): void, number): *} [options.setTimer]
 * @param {function(*): void} [options.clearTimer]
 * @returns {{start: function(): void, stop: function(): void}} start asks the server every TOPIC_POLL_MS until stop.
 */
export function createScanTopicWatch({
    fetchStatus,
    serviceStatuses,
    onTopic,
    now = () => performance.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
}) {
    let gate = createTopicGateState([...SCAN_TOPICS])
    let topic = SCAN_TOPICS[0]
    let timer = null
    let run = 0

    const published = (name) => decideSection(gate, name, SERVICES[name], serviceStatuses(), { visible: topic === name, on: false }).visible

    async function poll(started) {
        timer = null
        if (shouldPollTopics(gate, now())) {
            const response = await fetchStatus(topicStatusUrl(gate.topics))
            if (started !== run) return
            gate = applyTopicPoll(gate, classifyTopicResponse(response), now(), {}, { [topic]: true })
        }
        const [preferred, other] = SCAN_TOPICS
        const next = !published(preferred) && published(other) ? other : preferred
        if (next !== topic) {
            topic = next
            onTopic(topic)
        }
        timer = setTimer(() => poll(started), TOPIC_POLL_MS)
    }

    function stop() {
        run++
        if (timer !== null) clearTimer(timer)
        timer = null
    }

    return {
        start() {
            stop()
            onTopic(topic)
            poll(run)
        },
        stop,
    }
}
