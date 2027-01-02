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
 * @param {function({stampMs: number, positions: Float32Array, count: number, labels: Uint8Array}): void} options.onScan
 *   Called with the scan to show, in the grid's frame, when it changes.
 * @param {function({stampMs: number, people: object[], surfaces: object[]}): void} options.onPeople Called with the
 *   people of a scan, before the scan.
 * @param {function({first: number, count: number, positions: Float32Array, colors: Uint8Array, total: number}): void}
 *   options.onRoom Called with the points of the room that changed, whether or not the scans are shown. Those of a room
 *   for another frame or map than the last view's are left out.
 * @param {function(): void} options.onRoomCleared Called when the room was emptied, and by a view with another frame or
 *   map, whether or not the scans are shown.
 * @param {function(string, number): void} options.onArrived Called with the topic and stamp of each scan received.
 * @param {function(Error): void} options.onFailed Called when the worker fails before its first message, as it does
 *   when its script cannot be loaded.
 * @returns {{show: function(): void, hide: function(): void, dispose: function(): void, view: function(object, object): void,
 *   settings: function(object): void, picture: function(object): void, clearRoom: function(): void, saveRoom: function(): void,
 *   topic: string, frameId: (string|null), newestMs: (number|null), shown: boolean}}
 *   show opens the stream and hide closes it. dispose hides and ends the worker. view({displayMs, frame, floorZ, mapStampMs}, tracks) asks for the
 *   scan at a display time, with the poses from createTfTracks that the worker does not have yet; while the scans are
 *   not shown it only tells the worker where the sensor is. settings takes the fields of the worker's `settings` that
 *   changed. picture hands over a result of createPictureReader's read, before the view that reaches its stamp.
 *   clearRoom empties the room and deletes the saved one. saveRoom saves the room now, for a page that is
 *   hidden or left. Before the first show view, picture, clearRoom and saveRoom do nothing.
 *   frameId is the frame of the newest scan received. newestMs is the stamp of the newest scan received since the
 *   stream was opened, null before one.
 */
export function createScanFeed({ createWorker, topicWatch, subscribe, location, onScan, onPeople, onRoom, onRoomCleared, onArrived, onFailed }) {
    let worker = null
    let answered = false
    let shown = false
    /** Closes the worker has not answered. */
    let closing = 0
    let topic = SCAN_TOPICS[0]
    let newestMs = null
    let scanFrame = null
    let unsubscribe = null
    let sentPoses = { tracks: null, frame: null, scanFrame: null, revision: 0 }
    let viewFrame = null
    /** The last map stamp of a view that had one. */
    let viewMap = null
    const settings = {}
    const simulated = `${location.host} simulated`
    const watch = topicWatch?.(open) ?? null

    function takeRoom(data) {
        if (data.frame === viewFrame && (data.mapStamp === null || data.mapStamp === viewMap)) onRoom(data)
    }

    /** Take the frame and map of a view, and clear the room when it was made for others. */
    function follow(frame, mapStampMs) {
        const hasChanged = (viewFrame !== null && frame !== viewFrame) || (viewMap !== null && mapStampMs !== null && mapStampMs !== viewMap)
        viewFrame = frame
        viewMap = mapStampMs ?? viewMap
        if (hasChanged) onRoomCleared()
    }

    function receive({ data }) {
        answered = true
        if (data.type === 'closed') closing--
        if (data.type === 'room') takeRoom(data)
        else if (data.type === 'roomCleared') onRoomCleared()
        if (!shown || closing > 0) return
        if (data.type === 'arrived') {
            newestMs = data.stampMs
            scanFrame = data.frameId
            onArrived(topic, newestMs)
        } else if (data.type === 'scan' && data.frame === viewFrame) {
            onScan(data)
        } else if (data.type === 'people' && data.frame === viewFrame) {
            onPeople(data)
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
        worker.onerror = (event) => {
            if (answered) console.error('Navigation: the LiDAR worker failed:', event.message)
            else onFailed(new Error(event.message ?? 'the LiDAR worker did not load'))
        }
        if (Object.keys(settings).length > 0) worker.postMessage({ type: 'settings', ...settings })
    }

    function hide() {
        if (!shown) return
        shown = false
        newestMs = null
        watch?.stop()
        unsubscribe?.()
        unsubscribe = null
        closing++
        worker.postMessage({ type: 'close' })
    }

    return {
        show() {
            if (shown) return
            if (!worker) start()
            shown = true
            newestMs = null
            if (watch) watch.start()
            else unsubscribe = subscribe(topic, (buffer) => worker.postMessage({ type: 'message', buffer, device: simulated }, [buffer]))
        },
        hide,
        dispose() {
            hide()
            worker?.terminate()
            worker = null
        },
        view({ displayMs, frame, floorZ, mapStampMs }, tracks) {
            if (!worker) return
            follow(frame, mapStampMs)
            let poses = []
            if (scanFrame !== null) {
                if (sentPoses.tracks !== tracks || sentPoses.frame !== frame || sentPoses.scanFrame !== scanFrame) {
                    sentPoses = { tracks, frame, scanFrame, revision: 0 }
                }
                const since = tracks.posesSince(frame, scanFrame, sentPoses.revision, displayMs)
                poses = since.poses
                sentPoses.revision = since.revision
            }
            worker.postMessage({ type: 'view', displayMs, frame, scanFrame, floorZ, mapStamp: mapStampMs, poses })
        },
        settings(changed) {
            const news = Object.entries(changed).filter(([name, value]) => settings[name] !== value)
            if (news.length === 0) return
            Object.assign(settings, changed)
            worker?.postMessage({ type: 'settings', ...Object.fromEntries(news) })
        },
        picture(picture) {
            worker?.postMessage({ type: 'frame', ...picture }, [picture.pixels.buffer])
        },
        clearRoom() {
            worker?.postMessage({ type: 'clearRoom' })
        },
        saveRoom() {
            worker?.postMessage({ type: 'hidden' })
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
