// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import StampBuffer from './StampBuffer.js'
import { NO_CLASS } from './navCodec.js'
import { MARK_BYTES, canInflate, decodePackedAsync, isPacked, readPackedHeader } from './packedCloud.js'
import { HOLD_MS, findPeople, publishedPeople } from './peopleLabels.js'
import { personSurface } from './personSurface.js'
import { PICTURE_REACH_MS } from './pictureReader.js'
import { parsePointCloud2, readField } from './pointcloud2.js'
import { CARRY_MS, applyPose, createPoseTrack, isFixedFrame } from './poseTrack.js'
import createReconnectingSocket from './reconnectingSocket.js'
import { createRoomCache } from './roomCache.js'
import { createRoomMap, createRoomWatch } from './roomMap.js'
import { createScanTiming, withTiming } from './scanTiming.js'
import { plainScanUrl } from './scanTopic.js'
import { DISCONTINUITY_MS, readHeader, readStamp, stampToMs } from './stamp.js'

// Web Worker that receives whole LiDAR scans, over its own connection or as messages from the page, and answers
// each display time with the scan to show. No DOM or three.js dependency.

const SCANS_KEPT = 32
const MOST_PEOPLE = 255
/** How far past the radius of a person the room is left empty, metres. */
const BESIDE_PERSON_M = 0.15
/** The heights above the floor between which it is, metres. */
const PERSON_FROM_M = 0.05
const PERSON_TO_M = 2.2
const PICTURES_KEPT = 16
const SOCKET_OPEN = 1

/** The value of a field at a point of a cloud from parsePointCloud2, null when the cloud has no such field. */
function plainReader(cloud) {
    return (name) => {
        const field = cloud.fieldMap[name]
        return field ? (i) => readField(cloud, i, field) : null
    }
}

/** The same for a cloud from decodePackedAsync. */
function packedReader({ count, positions, fields }) {
    return (name) => {
        const axis = ['x', 'y', 'z'].indexOf(name)
        if (axis >= 0) return (i) => positions[i * 3 + axis]
        if (!Object.hasOwn(fields, name)) return null
        const values = fields[name]
        const width = values.length / count
        return (i) => values[i * width]
    }
}

/** The points of a cloud that have a position, in the cloud's own frame, and their labels. */
function decodePoints(total, reader) {
    const [x, y, z, visionClass, instance, track, reflect] = [
        'x', 'y', 'z', 'vision_class', 'instance_id', 'track_id', 'reflect',
    ].map(reader)
    if (!x || !y || !z) throw new RangeError('point position')
    const positions = new Float32Array(total * 3)
    const ranges = new Float32Array(total)
    const classes = new Uint16Array(total).fill(NO_CLASS)
    const instances = new Uint32Array(total)
    const tracks = new Uint32Array(total)
    const reflects = reflect ? new Uint8ClampedArray(total) : null
    let count = 0
    for (let i = 0; i < total; i++) {
        const px = x(i)
        const py = y(i)
        const pz = z(i)
        if (!Number.isFinite(px + py + pz) || (px === 0 && py === 0 && pz === 0)) continue
        positions[count * 3] = px
        positions[count * 3 + 1] = py
        positions[count * 3 + 2] = pz
        ranges[count] = Math.hypot(px, py, pz)
        if (visionClass) classes[count] = visionClass(i)
        if (instance) instances[count] = instance(i)
        if (track) tracks[count] = track(i)
        if (reflect) reflects[count] = reflect(i)
        count++
    }
    return { positions, ranges, classes, instances, tracks, reflect: reflects, count }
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
 * @param {{openSocket?: function(object): {socket: (WebSocket|null), reopen: function(): void, stop: function(): void},
 *   openTiming?: function(object): object, decode?: function(ArrayBuffer): Promise<object>,
 *   cache?: object}} [options] Opens a connection from the options of
 *   createReconnectingSocket; times it from those of createScanTiming; decodes packed scans as decodePackedAsync; and
 *   a createRoomCache.
 * @returns {function(object): void} Takes a message from the page, a plain object with a `type`; an unknown type is
 *   ignored. Times are header stamps in ms, lengths metres.
 *   `open` {url, device, timing} connects to a point cloud topic of a device in place of any connection before it. With
 *   timing true the address asks for timing, and the page is sent the `timing` of createScanTiming.
 *   An address of scanUrl asks for packed scans. When the first scan of such a connection is plain, that scan is left out
 *   and the address is opened at once without packed scans, until that connection is lost. Without canInflate packed
 *   scans are not asked for.
 *   `message` {buffer, device} is one point cloud message, as from the connection: a PointCloud2, or a packed one.
 *   Each packed scan is confirmed on its connection once it is decoded or rejected. One whose stamp cannot be read
 *   closes the connection, which opens again.
 *   `view` {displayMs, frame, scanFrame, floorZ, mapStamp, poses} asks for the scan at a time in the grid's frame, of
 *   those in scanFrame; floorZ is the height of the floor there and mapStamp the stamp the map began at, null when
 *   unknown, and poses are new samples `{stampMs, p, q}` of scanFrame in the grid's frame, and every one after either
 *   frame changed.
 *   `settings` keeps the fields it carries: `radius` of people, null for none; `personClass`, the `vision_class` of
 *   people, null for none; and `labelsAsPublished`, true to take the labels as they are. After a change of these the
 *   scan to show is sent again. `room` false stops adding to the room of createRoomMap.
 *   `frame` {stampMs, width, height, pixels, calibration} is a picture of the camera, as createCameraView takes it, for
 *   the scans at most PICTURE_REACH_MS from its stamp; it comes before the `view` that reaches them.
 *   `clearRoom` empties the room and deletes the saved one.
 *   `hidden` saves the room.
 *   `close` ends the connection and drops the scans. The room stays.
 *   The page is sent `arrived` {stampMs, frameId} for each scan received, `scan` {stampMs, frame, positions, count,
 *   labels} when the scan to show changes, x, y and z of each point in the grid's frame `frame` and its person's place
 *   in `people` plus 1, or 0; `people` {stampMs, frame, people, surfaces} before the scan it belongs to, and for the
 *   scan after the shown one once its pose is known; and `state` {connected, packed, topicHasReflect} on each change of
 *   the connection; packed is true once a packed scan has come over it.
 *   people are `{id, x, y, radius, held}`: the centre in the grid's frame, and whether the person is kept without
 *   labels. radius is null when the labels are as published: when asked for, without a radius, without a floor height
 *   or when finding the people fails. surfaces are `{id, positions, indices}` from personSurface. A scan without
 *   people is sent no `people` when the newest sent at or before its stamp had none, except the first after a change of
 *   either frame. `closed` answers each `close`: what comes after it is from after the close.
 *   Each scan the display time has passed is added to the room, without the points of people as findPeople gives them
 *   and those from PERSON_FROM_M to PERSON_TO_M above the floor within the radius and BESIDE_PERSON_M of their centre,
 *   or any point with a class while `personClass` is null, while the frame is fixed to the floor and the floor's height
 *   is known. After the scan the page is sent `room` {frame, mapStamp, first, count, positions, colors, total} for each
 *   run of takeRuns, frame and mapStamp being the last ones of a view and total the slots of the room the page has
 *   after that message. It is sent `roomCleared` {reason} when the room was emptied: `button` for `clearRoom`, a reason
 *   of createRoomWatch, after which scans from before its fromMs are not added, or `saved` when the saved room of the
 *   cache takes its place, which follows in `room` messages. The room is saved while scans are added to it, as often as
 *   the cache does.
 *   The scan to show is the newest at or before the display time that has a pose no more than CARRY_MS from a
 *   sample; in a frame that moves with the robot any pose will do.
 */
export function createScanWorker(post, {
    openSocket = createReconnectingSocket, openTiming = createScanTiming, decode = decodePackedAsync, cache = createRoomCache(),
} = {}) {
    const scans = new StampBuffer({ capacity: SCANS_KEPT })
    const poses = createPoseTrack()
    const pictures = new StampBuffer({ capacity: PICTURES_KEPT })
    const watchRoom = createRoomWatch()
    const settings = { radius: null, personClass: null, labelsAsPublished: false, room: true }
    let room = null
    let roomFailed = false
    let roomFromMs = -Infinity
    /** Whether scans were added to the room since it was saved. */
    let unsaved = false
    let device = null
    let state = { connected: false, packed: false, topicHasReflect: false }
    let stateSent = false
    let warned = false
    let peopleFailed = false
    let socket = null
    let timing = null
    /** Changes with each stream received. */
    let stream = 0
    /** Steps of decoding that are not done, and a promise of the last of them. */
    let decoding = 0
    let decoded = Promise.resolve()
    let frame = null
    let floorZ = null
    let scanFrame = null
    let shown = null
    let followed = { stampMs: -Infinity, known: [] }
    /** Stamp of the newest scan added to the room. */
    let roomedMs = -Infinity
    /** Stamp of the last scan received, null before one. */
    let receivedMs = null
    /** Whether the stamps of the scans went back and the display time has not followed yet. */
    let clockWentBack = false
    /** The last map stamp of a view that had one. */
    let mapStamp = null
    /** Points of the room the page has. */
    let roomSent = 0
    /** How many people the page was sent for each scan. */
    const peopleSent = new StampBuffer({ capacity: SCANS_KEPT })
    /** Whether the page may have people of scans that are not in peopleSent. */
    let peopleUnknown = false
    let lowestId = 0

    function setState(change) {
        const next = { ...state, ...change }
        if (stateSent && Object.keys(next).every((name) => next[name] === state[name])) return
        state = next
        stateSent = true
        post({ type: 'state', ...state })
    }

    function warn(error) {
        if (!warned) console.warn('LiDAR scan not decoded:', error.message)
        warned = true
    }

    function confirm(stamp, ws) {
        if (ws?.readyState === SOCKET_OPEN) ws.send(JSON.stringify({ ack: stamp }))
    }

    /**
     * Run a step of decoding once those before it are done, at once when they are. It is given a function that says
     * whether the stream it came from is still the one received; it is not run once that is not so.
     */
    function inOrder(step) {
        const from = stream
        const isCurrent = () => from === stream
        const run = () => (isCurrent() ? step(isCurrent) : null)
        const running = decoding === 0 ? run() : decoded.then(run)
        if (!running) return
        decoding++
        decoded = running.catch(warn).finally(() => { decoding-- })
    }

    /** Keep a scan. When the clock went back, the scans and the room's limits from before it do not count. */
    function keep({ stampMs, frameId }, total, reader) {
        if ((receivedMs ?? roomFromMs) - stampMs > DISCONTINUITY_MS) {
            roomFromMs = -Infinity
            roomedMs = -Infinity
            clockWentBack = receivedMs !== null
        }
        receivedMs = stampMs
        scans.push(stampMs, { ...decodePoints(total, reader), frameId })
        setState({ topicHasReflect: reader('reflect') !== null })
        warned = false
    }

    function receivePlain(buffer) {
        const times = timing
        try {
            const { stampMs, frameId } = readHeader(buffer)
            const timed = times?.arrived(readStamp(buffer), buffer.byteLength, false)
            post({ type: 'arrived', stampMs, frameId })
            inOrder(() => {
                try {
                    const cloud = parsePointCloud2(buffer)
                    keep({ stampMs, frameId }, cloud.totalPoints, plainReader(cloud))
                    times?.decoded(timed)
                } catch (error) {
                    warn(error)
                    times?.failed(timed)
                }
            })
        } catch (error) {
            warn(error)
        }
    }

    function receivePacked(buffer, { stamp, frameId }, ws) {
        const times = timing
        const stampMs = stampToMs(stamp.sec, stamp.nanosec)
        const timed = times?.arrived(stamp, buffer.byteLength, true)
        post({ type: 'arrived', stampMs, frameId })
        setState({ packed: true })
        inOrder(async (isCurrent) => {
            try {
                const cloud = await decode(buffer)
                if (!isCurrent()) return
                keep({ stampMs, frameId }, cloud.count, packedReader(cloud))
                times?.decoded(timed)
            } catch (error) {
                warn(error)
                times?.failed(timed)
            }
            confirm(stamp, ws)
        })
    }

    /** Pass over a packed message with a damaged header; without a stamp to confirm, the connection starts again. */
    function rejectPacked(buffer, error, ws) {
        warn(error)
        if (!error.stamp) {
            ws?.close()
            return
        }
        timing?.failed(timing.arrived(error.stamp, buffer.byteLength, true))
        inOrder(() => confirm(error.stamp, ws))
    }

    /** Take a point cloud message, with the WebSocket it came over, null for one from the page. */
    function receive(buffer, ws = null) {
        let header
        try {
            header = readPackedHeader(buffer)
        } catch (error) {
            rejectPacked(buffer, error, ws)
            return
        }
        if (header) receivePacked(buffer, header, ws)
        else receivePlain(buffer)
    }

    function forget() {
        shown = null
        followed = { stampMs: -Infinity, known: [] }
        roomedMs = -Infinity
        for (const { value } of scans.entries) value.placed = null
    }

    function disconnect() {
        socket?.stop()
        socket = null
        timing?.stop()
        timing = null
        stream++
        scans.clear()
        pictures.clear()
        forget()
    }

    function poseOf(stampMs) {
        const pose = poses.at(stampMs)
        if (isFixedFrame(frame)) return pose && pose.pastMs <= CARRY_MS ? pose : null
        return pose ?? poses.entries[0]?.value ?? null
    }

    const roomOpen = () => settings.room && !roomFailed && isFixedFrame(frame) && floorZ !== null

    function cleanedPeople(scan) {
        const before = followed.stampMs < scan.stampMs ? followed.known : []
        const { people, known } = findPeople(scan, { radius: settings.radius, floorZ, known: before, newId: () => --lowestId })
        followed = { stampMs: scan.stampMs, known }
        return people
    }

    function surfacesOf(people, points, pose) {
        const surfaces = []
        for (const { id, indices } of people.slice(0, MOST_PEOPLE)) {
            const surface = personSurface(points.positions, indices, pose)
            if (surface) surfaces.push({ id, ...surface })
        }
        return surfaces
    }

    /**
     * The people of a scan as the page shows them, with their surfaces; radius is null for the labels as published.
     * `cleaned` are those the room leaves out, null when finding them failed.
     */
    function peopleOf(scan, points, pose) {
        const { labelsAsPublished, radius } = settings
        const published = () => ({ people: publishedPeople(scan), surfaces: [], radius: null })
        if (radius === null || floorZ === null) {
            const shownAs = published()
            return { ...shownAs, cleaned: shownAs.people }
        }
        if (labelsAsPublished && !roomOpen()) return { ...published(), cleaned: null }
        try {
            const people = cleanedPeople(scan)
            if (labelsAsPublished) return { ...published(), cleaned: people }
            return { people, surfaces: surfacesOf(people, points, pose), radius, cleaned: people }
        } catch (error) {
            if (!peopleFailed) console.error('LiDAR people not found, labels shown as published:', error)
            peopleFailed = true
            return { ...published(), cleaned: null }
        }
    }

    /**
     * 1 for each point the room leaves out: those of the people and what stands around them, and each point with a class
     * while the class of people is not known.
     */
    function pointsLeftOut(people, positions, { classes, count }) {
        const marks = new Uint8Array(count)
        for (const { indices } of people) for (const i of indices) marks[i] = 1
        if (people.length > 0 && settings.radius !== null && floorZ !== null) {
            const reach = settings.radius + BESIDE_PERSON_M
            for (let i = 0; i < count; i++) {
                const height = positions[i * 3 + 2] - floorZ
                if (height < PERSON_FROM_M || height > PERSON_TO_M) continue
                if (people.some(({ x, y }) => Math.hypot(positions[i * 3] - x, positions[i * 3 + 1] - y) <= reach)) marks[i] = 1
            }
        }
        if (settings.personClass === null) for (let i = 0; i < count; i++) if (classes[i] !== NO_CLASS) marks[i] = 1
        return marks
    }

    function sendPeople(stampMs, { people, surfaces, radius }) {
        const before = peopleSent.atOrBefore(stampMs, Infinity)
        if (people.length === 0 && (before ? before.value === 0 : !peopleUnknown)) return
        peopleSent.push(stampMs, people.length)
        peopleUnknown = false
        post({
            type: 'people',
            stampMs,
            frame,
            people: people.map(({ id, x, y, held }) => ({ id, x, y, radius, held })),
            surfaces,
        }, surfaces.flatMap(({ positions, indices }) => [positions.buffer, indices.buffer]))
    }

    /** Place a scan in the grid's frame and find and send its people, once. */
    function place({ stampMs, value }, pose) {
        if (value.placed) return value.placed
        const positions = placed(value, pose)
        const result = peopleOf({ ...value, stampMs, positions, personClass: settings.personClass }, value, pose)
        result.people = result.people.slice(0, MOST_PEOPLE)
        const labels = new Uint8Array(value.count)
        result.people.forEach(({ indices }, k) => {
            for (const i of indices) labels[i] = k + 1
        })
        sendPeople(stampMs, result)
        value.placed = { positions, labels, cleaned: result.cleaned }
        return value.placed
    }

    function clearRoom(reason, fromMs) {
        roomFromMs = clockWentBack && fromMs - receivedMs > DISCONTINUITY_MS ? -Infinity : fromMs
        unsaved = false
        if (!room || room.empty) return
        room.clear()
        roomSent = 0
        post({ type: 'roomCleared', reason })
    }

    function takeSaved(saved) {
        room = saved
        if (roomSent === 0) return
        roomSent = 0
        post({ type: 'roomCleared', reason: 'saved' })
    }

    function saveRoom(options) {
        if (unsaved && cache.save(room, options)) unsaved = false
    }

    function pictureFor(stampMs) {
        const picture = pictures.nearest(stampMs, PICTURE_REACH_MS)
        return picture && picture.stampMs >= roomFromMs ? picture.value : null
    }

    function makeRoom() {
        try {
            room = createRoomMap()
        } catch (error) {
            console.error('No memory for the room:', error)
            roomFailed = true
        }
    }

    /** Add the scans the display time has passed to the room, each once and in order. */
    function addToRoom(displayMs) {
        if (!room && roomOpen()) makeRoom()
        if (!roomOpen()) return
        for (const entry of scans.entries) {
            const { stampMs, value } = entry
            if (stampMs > displayMs) return
            if (value.frameId !== scanFrame || value.inRoom || stampMs < roomFromMs || stampMs < roomedMs) continue
            const pose = poseOf(stampMs)
            if (!pose) continue
            const { positions, cleaned } = place(entry, pose)
            value.inRoom = true
            roomedMs = stampMs
            if (!cleaned) continue
            const { count, ranges, reflect } = value
            const people = pointsLeftOut(cleaned, positions, value)
            const scan = { count, positions, ranges, reflect, people, floorZ, sensor: pose.p }
            const saved = cache.compare(scan)
            if (saved) takeSaved(saved)
            room.add(scan, pictureFor(stampMs))
            unsaved = true
        }
    }

    /** Send the changed points of the room, lowest slots first. */
    function sendRoom() {
        if (!room) return
        for (const run of room.takeRuns()) {
            roomSent = Math.max(roomSent, run.first + run.count)
            const buffers = [run.positions, run.colors].flatMap((values) => values?.buffer ?? [])
            post({ type: 'room', frame, mapStamp, ...run, total: roomSent }, buffers)
        }
    }

    /** Follow the people through the scans up to one that were not placed yet, as far back as they are remembered. */
    function followUpTo(stampMs) {
        for (const entry of scans.entries) {
            if (entry.stampMs >= stampMs) return
            if (entry.value.frameId !== scanFrame || entry.value.placed || entry.stampMs <= followed.stampMs || stampMs - entry.stampMs > HOLD_MS) continue
            const pose = poseOf(entry.stampMs)
            if (pose) place(entry, pose)
        }
    }

    function show(displayMs) {
        const { entries } = scans
        for (let i = entries.length - 1; i >= 0; i--) {
            const { stampMs, value } = entries[i]
            if (stampMs > displayMs || value.frameId !== scanFrame) continue
            if (stampMs === shown) return
            const pose = poseOf(stampMs)
            if (!pose) continue
            followUpTo(stampMs)
            const { positions, labels } = place(entries[i], pose)
            value.inRoom = true
            shown = stampMs
            scans.dropBefore(stampMs)
            post({ type: 'scan', stampMs, frame, positions, count: value.count, labels }, [positions.buffer, labels.buffer])
            return
        }
    }

    function prepareNext() {
        const next = scans.entries.find(({ stampMs, value }) => stampMs > shown && value.frameId === scanFrame)
        if (shown === null || !next || next.value.placed) return
        const pose = poseOf(next.stampMs)
        if (pose && !(isFixedFrame(frame) && pose.pastMs > 0)) place(next, pose)
    }

    const handlers = {
        open({ url, device: from, timing: timed = false }) {
            disconnect()
            device = from
            const plainUrl = plainScanUrl(url)
            const canPack = plainUrl !== null && canInflate()
            let asksPacked = canPack
            let formKnown = false
            const opened = openSocket({
                url: () => {
                    formKnown = false
                    const address = asksPacked ? url : plainUrl ?? url
                    return timed ? withTiming(address) : address
                },
                label: 'LiDAR scan',
                onmessage: ({ data }) => {
                    if (typeof data === 'string') timing?.text(data)
                    if (!(data instanceof ArrayBuffer)) return
                    if (asksPacked && data.byteLength < MARK_BYTES) {
                        warn(new RangeError(`scan of ${data.byteLength} bytes`))
                        opened.socket.close()
                        return
                    }
                    if (asksPacked && !formKnown && !isPacked(data)) {
                        asksPacked = false
                        setState({ connected: false })
                        opened.reopen()
                        return
                    }
                    formKnown = true
                    receive(data, opened.socket)
                },
                onopen: () => setState({ connected: true, packed: false }),
                onclose: () => {
                    asksPacked = canPack
                    setState({ connected: false })
                },
            })
            socket = opened
            if (timed) timing = openTiming({ post, connection: () => opened.socket })
            setState({ connected: false, packed: false, topicHasReflect: false })
        },
        message({ buffer, device: from }) {
            device = from ?? device
            receive(buffer)
        },
        view(view) {
            const cleared = watchRoom(view)
            if (cleared) {
                clearRoom(cleared.reason, cleared.fromMs)
                cache.moved()
            }
            if (view.displayMs - receivedMs <= DISCONTINUITY_MS) clockWentBack = false
            if (view.frame !== frame || view.scanFrame !== scanFrame) {
                frame = view.frame
                scanFrame = view.scanFrame
                poses.clear()
                pictures.clear()
                peopleUnknown ||= peopleSent.size > 0
                peopleSent.clear()
                forget()
            }
            if ((view.floorZ === null) !== (floorZ === null)) forget()
            floorZ = view.floorZ
            mapStamp = view.mapStamp ?? mapStamp
            for (const { stampMs, p, q } of view.poses) poses.push(stampMs, { p, q })
            if (roomOpen()) cache.follow({ device, frame, mapStamp: view.mapStamp })
            addToRoom(view.displayMs)
            show(view.displayMs)
            prepareNext()
            sendRoom()
            saveRoom()
        },
        frame({ stampMs, ...picture }) {
            pictures.push(stampMs, picture)
        },
        clearRoom() {
            clearRoom('button', roomFromMs)
            cache.follow({ device, frame: null, mapStamp: null })
            cache.clear()
        },
        hidden() {
            saveRoom({ now: true })
        },
        settings(changed) {
            const now = { ...settings, ...changed }
            if (['radius', 'personClass', 'labelsAsPublished'].some((name) => now[name] !== settings[name])) forget()
            Object.assign(settings, now)
        },
        close() {
            disconnect()
            setState({ connected: false, packed: false })
            post({ type: 'closed' })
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
