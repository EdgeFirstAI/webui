// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { SCAN_TOPICS, scanUrl } from './scanTopic.js'

/**
 * The page's side of scanWorker.js: whole LiDAR scans, received only while they are shown.
 * @param {object} options
 * @param {function(): Worker} options.createWorker Makes the worker, when the scans are first shown.
 * @param {(function(function(string): void): {start: function(): void, stop: function(): void})|null} options.topicWatch
 *   Makes a createScanTopicWatch from its onTopic; null takes the messages from `subscribe` in place of a
 *   connection.
 * @param {function(string, function(ArrayBuffer): void): function(): void} options.subscribe Subscribes to a key
 *   and returns the function that ends it. The buffers are handed over to the worker.
 * @param {{protocol: string, host: string}} options.location The page's location.
 * @param {function({stampMs: number, positions: Float32Array, count: number}): void} options.onScan Called with
 *   the scan to show, in the grid's frame, when it changes.
 * @param {function(string, number): void} options.onArrived Called with the topic and stamp of each scan received.
 * @returns {{show: function(): void, hide: function(): void, view: function(object, object): void,
 *   settings: function(object): void, pageHidden: function(): void, topic: string, frameId: (string|null), newestMs: (number|null),
 *   shown: boolean}}
 *   show opens the stream and hide closes it. view({displayMs, frame, floorZ, mapStampMs}, tracks) asks for the
 *   scan at a display time, with the poses from createTfTracks that the worker does not have yet. settings takes
 *   the fields of the worker's `settings` that changed. pageHidden tells the worker that the page was hidden.
 *   frameId is the frame of the newest scan received. newestMs is the stamp of the newest scan received since the stream was opened, null before one.
 */
export function createScanFeed({ createWorker, topicWatch, subscribe, location, onScan, onArrived }) {
    let worker = null
    let shown = false
    let topic = SCAN_TOPICS[0]
    let newestMs = null
    let scanFrame = null
    let unsubscribe = null
    let sentPoses = { tracks: null, frame: null, scanFrame: null, revision: 0 }
    const settings = {}
    const watch = topicWatch?.(open) ?? null

    function receive({ data }) {
        if (!shown) return
        if (data.type === 'arrived') {
            newestMs = data.stampMs
            scanFrame = data.frameId
            onArrived(topic, newestMs)
        } else if (data.type === 'scan') {
            onScan(data)
        }
    }

    function open(next) {
        topic = next
        newestMs = null
        worker.postMessage({ type: 'open', url: scanUrl(topic, location), device: location.host })
    }

    function start() {
        worker = createWorker()
        worker.onmessage = receive
        worker.onerror = (event) => console.error('Navigation: the LiDAR worker failed:', event.message)
        if (Object.keys(settings).length > 0) worker.postMessage({ type: 'settings', ...settings })
    }

    return {
        show() {
            if (shown) return
            shown = true
            newestMs = null
            if (!worker) start()
            if (watch) watch.start()
            else unsubscribe = subscribe(topic, (buffer) => worker.postMessage({ type: 'message', buffer }, [buffer]))
        },
        hide() {
            if (!shown) return
            shown = false
            newestMs = null
            watch?.stop()
            unsubscribe?.()
            unsubscribe = null
            worker.postMessage({ type: 'close' })
        },
        view({ displayMs, frame, floorZ, mapStampMs }, tracks) {
            let poses = []
            if (scanFrame !== null) {
                if (sentPoses.tracks !== tracks || sentPoses.frame !== frame || sentPoses.scanFrame !== scanFrame) {
                    sentPoses = { tracks, frame, scanFrame, revision: 0 }
                }
                const since = tracks.posesSince(frame, scanFrame, sentPoses.revision, displayMs)
                poses = since.poses
                sentPoses.revision = since.revision
            }
            worker.postMessage({ type: 'view', displayMs, frame, floorZ, mapStamp: mapStampMs, poses })
        },
        settings(changed) {
            const news = Object.entries(changed).filter(([name, value]) => settings[name] !== value)
            if (news.length === 0) return
            Object.assign(settings, changed)
            worker?.postMessage({ type: 'settings', ...Object.fromEntries(news) })
        },
        pageHidden() {
            if (shown) worker.postMessage({ type: 'hidden' })
        },
        get topic() {
            return topic
        },
        get frameId() {
            return scanFrame
        },
        get newestMs() {
            return newestMs
        },
        get shown() {
            return shown
        },
    }
}
