// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { CdrReader } from './Cdr.js'
import StampBuffer from './StampBuffer.js'
import { parsePointCloud2, readField } from './pointcloud2.js'
import { CARRY_MS, applyPose, createPoseTrack, isFixedFrame } from './poseTrack.js'
import createReconnectingSocket from './reconnectingSocket.js'
import { stampToMs } from './stamp.js'

// Web Worker that receives whole LiDAR scans, over its own connection or as messages from the page, and answers
// each display time with the scan to show. No DOM or three.js dependency.

const SCANS_KEPT = 32

function readHeader(buffer) {
    const reader = new CdrReader(new DataView(buffer))
    const stampMs = stampToMs(reader.uint32(), reader.uint32())
    return { stampMs, frameId: reader.string() }
}

/** The points of a cloud that have a position, in the cloud's own frame. */
function decodePoints(cloud) {
    const { x, y, z } = cloud.fieldMap
    if (!x || !y || !z) throw new RangeError('point position')
    const positions = new Float32Array(cloud.totalPoints * 3)
    let count = 0
    for (let i = 0; i < cloud.totalPoints; i++) {
        const px = readField(cloud, i, x)
        const py = readField(cloud, i, y)
        const pz = readField(cloud, i, z)
        if (!Number.isFinite(px + py + pz) || (px === 0 && py === 0 && pz === 0)) continue
        positions[count * 3] = px
        positions[count * 3 + 1] = py
        positions[count * 3 + 2] = pz
        count++
    }
    return { positions, count }
}

function placed({ positions, count }, pose) {
    const origin = applyPose(pose, 0, 0, 0)
    const [ax, ay, az] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => applyPose(pose, ...axis).map((v, i) => v - origin[i]))
    const out = new Float32Array(count * 3)
    for (let i = 0; i < count * 3; i += 3) {
        const x = positions[i]
        const y = positions[i + 1]
        const z = positions[i + 2]
        out[i] = origin[0] + ax[0] * x + ay[0] * y + az[0] * z
        out[i + 1] = origin[1] + ax[1] * x + ay[1] * y + az[1] * z
        out[i + 2] = origin[2] + ax[2] * x + ay[2] * y + az[2] * z
    }
    return out
}

/**
 * The worker's handling of messages, without the worker.
 * @param {function(object, ArrayBuffer[]=): void} post Sends a message to the page, with the buffers to transfer.
 * @param {{openSocket?: function(object): {stop: function(): void}}} [options] Opens a connection from the
 *   options of createReconnectingSocket.
 * @returns {function(object): void} Takes a message from the page, a plain object with a `type`; an unknown type is
 *   ignored. Times are header stamps in ms, lengths metres.
 *   `open` {url} connects to a point cloud topic in place of any connection before it.
 *   `message` {buffer} is one point cloud message, as from the connection.
 *   `view` {displayMs, frame, scanFrame, poses} asks for the scan at a time in the grid's frame, of those in scanFrame;
 *   poses are new samples `{stampMs, p, q}` of scanFrame in the grid's frame, and every one after either frame changed.
 *   `settings` keeps the fields it carries.
 *   `close` ends the connection and drops the scans.
 *   The page is sent `arrived` {stampMs, frameId} for each scan received, `scan` {stampMs, frame, positions, count}
 *   when the scan to show changes, x, y and z of each point in the grid's frame `frame`, and `state` {connected, packed,
 *   topicHasReflect} on each change of the connection. The scan to show is the newest at or before the display
 *   time that has a pose no more than CARRY_MS from a sample; in a frame that moves with the robot any pose will
 *   do.
 */
export function createScanWorker(post, { openSocket = createReconnectingSocket } = {}) {
    const scans = new StampBuffer({ capacity: SCANS_KEPT })
    const poses = createPoseTrack()
    const settings = {}
    let state = { connected: false, packed: false, topicHasReflect: false }
    let stateSent = false
    let warned = false
    let socket = null
    let frame = null
    let scanFrame = null
    let shown = null

    function setState(change) {
        const next = { ...state, ...change }
        if (stateSent && Object.keys(next).every((name) => next[name] === state[name])) return
        state = next
        stateSent = true
        post({ type: 'state', ...state })
    }

    function receive(buffer) {
        try {
            const { stampMs, frameId } = readHeader(buffer)
            post({ type: 'arrived', stampMs, frameId })
            const cloud = parsePointCloud2(buffer)
            scans.push(stampMs, { ...decodePoints(cloud), frameId })
            setState({ topicHasReflect: 'reflect' in cloud.fieldMap })
            warned = false
        } catch (error) {
            if (!warned) console.warn('LiDAR scan not decoded:', error.message)
            warned = true
        }
    }

    function disconnect() {
        socket?.stop()
        socket = null
        scans.clear()
        shown = null
    }

    function poseOf(stampMs) {
        const pose = poses.at(stampMs)
        if (isFixedFrame(frame)) return pose && pose.pastMs <= CARRY_MS ? pose : null
        return pose ?? poses.entries[0]?.value ?? null
    }

    function show(displayMs) {
        const { entries } = scans
        for (let i = entries.length - 1; i >= 0; i--) {
            const { stampMs, value } = entries[i]
            if (stampMs > displayMs || value.frameId !== scanFrame) continue
            if (stampMs === shown) return
            const pose = poseOf(stampMs)
            if (!pose) continue
            const positions = placed(value, pose)
            shown = stampMs
            scans.dropBefore(stampMs)
            post({ type: 'scan', stampMs, frame, positions, count: value.count }, [positions.buffer])
            return
        }
    }

    const handlers = {
        open({ url }) {
            disconnect()
            socket = openSocket({
                url,
                label: 'LiDAR scan',
                onmessage: ({ data }) => {
                    if (data instanceof ArrayBuffer) receive(data)
                },
                onopen: () => setState({ connected: true, packed: false }),
                onclose: () => setState({ connected: false }),
            })
            setState({ connected: false, packed: false, topicHasReflect: false })
        },
        message({ buffer }) {
            receive(buffer)
        },
        view(view) {
            if (view.frame !== frame || view.scanFrame !== scanFrame) {
                frame = view.frame
                scanFrame = view.scanFrame
                poses.clear()
                shown = null
            }
            for (const { stampMs, p, q } of view.poses) poses.push(stampMs, { p, q })
            show(view.displayMs)
        },
        settings(changed) {
            Object.assign(settings, changed)
        },
        close() {
            disconnect()
            setState({ connected: false, packed: false })
        },
    }

    return (message) => {
        if (Object.hasOwn(handlers, message.type)) handlers[message.type](message)
    }
}

const { WorkerGlobalScope } = globalThis
if (WorkerGlobalScope && globalThis instanceof WorkerGlobalScope) {
    const handle = createScanWorker((message, transfer = []) => globalThis.postMessage(message, transfer))
    globalThis.onmessage = ({ data }) => handle(data)
}
