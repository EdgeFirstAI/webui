// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { castScan } from './mockCloud.js'
import { createNav3d } from './nav3d.js'
import { BASE_FRAME, STALE_MS } from './navState.js'
import { createQuality, qualityParam } from './navQuality.js'
import { createPeopleLayer } from './peopleLayer.js'
import { DEFAULT_RADIUS_M, PERSON_LABEL, parseClassRadius } from './peopleLabels.js'
import { createPeopleTrack } from './peopleTrack.js'
import { createPictureReader, PICTURE_SIZE } from './pictureReader.js'
import { CARRY_MS, headingOf, isFixedFrame } from './poseTrack.js'
import { invertRigidTransform, tfToMatrix } from './projection.js'
import { loadRobotModel } from './robotModel.js'
import { createScanFeed } from './scanFeed.js'
import { createScanTopicWatch } from './scanTopic.js'
import { createSceneClock } from './sceneClock.js'
import { moduleAt } from './scenePose.js'
import { DISCONTINUITY_MS, readHeader } from './stamp.js'
import { createTfTracks } from './tfTracks.js'
import { createViewGestures } from './viewGestures.js'

const TOPIC_STATUS_TIMEOUT_MS = 5000
const ROBOT_MODEL_URL = '/models/robot.json'
const FUSION_SETTINGS_PATH = '/api/config/fusion'
/** Time between two drawn places of the module past which the poses received between them join the trail, ms. */
const TRAIL_GAP_MS = 250
/** Most poses kept for the trail until the display reaches them. */
const MOST_WAITING = 1024

function pictureContext() {
    const { width, height } = PICTURE_SIZE
    const canvas = globalThis.OffscreenCanvas ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height })
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'medium'
    return context
}

async function fetchStatus(url) {
    try {
        const reply = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TOPIC_STATUS_TIMEOUT_MS) })
        return { status: reply.status, contentType: reply.headers.get('content-type'), body: await reply.text() }
    } catch {
        return null
    }
}

/** The text of a setting that may be a list of its words. */
function settingText(value) {
    return Array.isArray(value) && value.every((part) => typeof part === 'string') ? value.join(' ') : value
}

/**
 * The part of the Navigation page that only its 3D layout uses.
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas
 * @param {Iterable<HTMLButtonElement>} options.viewpointButtons Buttons with a VIEWPOINTS name in `data-viewpoint`.
 * @param {object} options.transport A live or simulated transport. A simulated one is made to publish scans.
 * @param {{subscribe: function(string, function(ArrayBuffer): void): function(): void,
 *   now: function(): number}} options.source
 * @param {{observe: function(string, number): void, forget: function(string): void,
 *   displayStampMs: function(): (number|null)}|null} options.video The camera's video, null without one.
 * @param {{stampMs: function(): (number|null), draw: function(object, object, object): void}} options.picture The
 *   `picture` of a createLiveBackdrop or createMockBackdrop.
 * @param {object} options.state A createNavState that already receives the messages of `source`.
 * @param {string|null} options.quality Text of the `quality` page parameter.
 * @param {function(): boolean} options.still Whether to draw without motion of its own.
 * @param {function(): void} options.onWorking Called when `working` changes.
 * @param {function(Error): void} options.onFailed Called when the layout cannot go on.
 * @param {function({view: string, x: number, y: number, drawn: (object|null)}): void} options.onGoal Takes a click
 *   as goalFromClick does.
 * @returns {object}
 *   `working` is createNav3d's. `show()` opens the scan stream and `hide()` closes it; both may be repeated.
 *   `displayStampMs(timeMs)` is the stamp to draw at a page time: the video's, or without one the scene clock's.
 *   `draw(viewModel, displayMs, timeMs, settings, colors)` draws a frame. `resize(widthPx, heightPx)` sets the
 *   canvas's size in CSS pixels. `reset(state)` starts again with another createNavState. `scanShown` is whether
 *   the last frame had a scan and `trailAvailable` whether the grid's frame allows a trail. The trail goes on while
 *   the layout is hidden. `clearRoom()` empties the room, which is kept while the layout is hidden, and deletes the
 *   saved one. `saveRoom()` saves the room now. `overImage` is `{object, count}` with the people of the last
 *   frame, for createRouteOverlay's draw, null without a scan. `readRadius()` reads the radius of people from fusion's
 *   settings again. `dispose()` ends the layout for good. `nav3d`, `quality`, `scanFeed`, `pictureReader` and
 *   `view`, what nav3d's last draw returned, are the parts.
 */
export function createLayout3d({
    canvas, viewpointButtons, transport, source, video, picture, state, quality: qualityText, still, onWorking, onFailed, onGoal,
}) {
    const quality = createQuality({ screenDensity: () => window.devicePixelRatio, pinned: qualityParam(qualityText) })
    const clock = createSceneClock()
    const nav3d = createNav3d(canvas, { quality, still, onWorking })
    let tracks = null
    let floor = { frameId: null, mapStampMs: null, floorZ: 0 }
    let view = null
    let hiddenFrame = null
    let poses = { revision: 0, waiting: [] }
    let trailMs = -Infinity
    let shownPeople = []
    let radius = DEFAULT_RADIUS_M
    let radiusReads = 0
    let colorsSet = null
    const people = createPeopleTrack()
    const overImage = createPeopleLayer({ order: { surface: -3, points: -2, ring: 1 }, overImage: true })
    let scanArrivedMs = -Infinity

    transport.castScans?.(castScan)

    const scanFeed = createScanFeed({
        createWorker: () => new Worker(new URL('./scanWorker.js', import.meta.url), { type: 'module' }),
        topicWatch: transport.kind === 'mock' ? null : (onTopic) => createScanTopicWatch({
            fetchStatus,
            serviceStatuses: () => window.serviceCache?.serviceStatuses ?? null,
            onTopic,
        }),
        subscribe: source.subscribe,
        location: window.location,
        onScan(scan) {
            const sensor = floor.frameId ? tracks.poseAt(floor.frameId, scanFeed.frameId, scan.stampMs) : null
            const found = people.of(scan.stampMs)
            shownPeople = found.people
            nav3d.showScan(scan, sensor?.p ?? null, found)
            overImage.show(scan, found)
        },
        onPeople: people.push,
        onRoom: nav3d.updateRoom,
        onRoomCleared: nav3d.clearRoom,
        onArrived(topic, stampMs) {
            scanArrivedMs = source.now()
            video?.observe(topic, stampMs)
            pictureReader.arrived(stampMs)
        },
        onFailed,
    })
    const pictureReader = createPictureReader({ createContext: pictureContext })

    function follow(next) {
        state = next
        tracks = createTfTracks()
        state.followTransforms(tracks)
        poses = { revision: 0, waiting: [] }
        trailMs = -Infinity
    }

    function forgetScan() {
        people.clear()
        overImage.clear()
        nav3d.forgetScan()
        shownPeople = []
    }

    async function readRadius() {
        const read = ++radiusReads
        const { status, body } = await transport.request('GET', FUSION_SETTINGS_PATH)
        if (read === radiusReads) radius = parseClassRadius(status === 200 ? settingText(body?.CLASS_RADIUS) : null, PERSON_LABEL)
    }

    function takePoses() {
        if (floor.frameId === null) return
        const news = tracks.posesSince(floor.frameId, BASE_FRAME, poses.revision)
        poses.revision = news.revision
        poses.waiting = [...poses.waiting, ...news.poses].slice(-MOST_WAITING)
    }

    function extendTrail(module, stampMs) {
        nav3d.trail.update({ ...floor, module })
        trailMs = stampMs
    }

    function passPoses(untilMs, extend) {
        while (poses.waiting.length > 0 && poses.waiting[0].stampMs <= untilMs) {
            const { stampMs, p, q } = poses.waiting.shift()
            if (extend && stampMs > trailMs) extendTrail({ x: p[0], y: p[1], yaw: headingOf(q) }, stampMs)
        }
    }

    function updateTrail(viewModel, module, displayMs) {
        const frameId = viewModel.grid?.header.frameId ?? null
        if (frameId !== floor.frameId) forgetScan()
        if (frameId !== floor.frameId || trailMs - displayMs > DISCONTINUITY_MS) {
            poses = { revision: 0, waiting: [] }
            trailMs = -Infinity
        }
        floor = { frameId, mapStampMs: viewModel.mapStampMs, floorZ: viewModel.floorZ }
        if (displayMs === null) return
        takePoses()
        passPoses(displayMs, displayMs - trailMs > TRAIL_GAP_MS && trailMs !== -Infinity)
        if (displayMs >= trailMs) extendTrail(module, displayMs)
    }

    /** Tell the worker where the sensor is while no scan is asked for, in a frame that can have a room or has just changed. */
    function followHidden(frame) {
        if (frame === null || state.newestGridMs === null || (frame === floor.frameId && !isFixedFrame(frame))) return
        const mapStampMs = state.newestMapStampMs ?? floor.mapStampMs
        scanFeed.view({ ...floor, displayMs: state.newestGridMs, frame, mapStampMs }, tracks)
    }

    const stopTransforms = source.subscribe('tf', () => {
        if (scanFeed.shown) return
        takePoses()
        passPoses(Infinity, true)
        followHidden(hiddenFrame ?? floor.frameId)
    })

    const stopGrids = source.subscribe('costmap/costmap', (bytes) => {
        if (scanFeed.shown) return
        hiddenFrame = readHeader(bytes).frameId
        followHidden(hiddenFrame)
    })

    /** Send the worker the camera's picture when it is the one for a scan and the camera's place at its stamp is known. */
    function sendPicture({ camera, labels }, frameId, colors) {
        const stampMs = picture.stampMs()
        if (stampMs === null || camera === null) return
        const taken = pictureReader.read(stampMs, (context, size) => {
            const pose = tracks.poseAt(frameId, camera.frameId, stampMs)
            if (!pose || pose.pastMs > CARRY_MS) return null
            const [[x, y, z], [qx, qy, qz, qw]] = [pose.p, pose.q]
            const cameraFromFloor = invertRigidTransform(tfToMatrix({ x, y, z }, { x: qx, y: qy, z: qz, w: qw }))
            picture.draw(context, size, { camera, cameraFromFloor, labels, colors })
            const across = size.width / camera.width
            const down = size.height / camera.height
            const { fx, fy, cx, cy } = camera.k
            return { k: { fx: fx * across, fy: fy * down, cx: cx * across, cy: cy * down }, pose: { p: pose.p, q: pose.q } }
        })
        if (taken) scanFeed.picture(taken)
    }

    function listen() {
        const gestures = createViewGestures({
            onOrbit: nav3d.viewpoint.orbit,
            onZoom: nav3d.viewpoint.zoom,
            onClick(clientX, clientY) {
                const box = canvas.getBoundingClientRect()
                onGoal({ view: 'scene', x: clientX - box.left, y: clientY - box.top, drawn: view })
            },
        })
        canvas.addEventListener('pointerdown', (event) => {
            if (gestures.down(event)) canvas.setPointerCapture(event.pointerId)
        })
        canvas.addEventListener('pointermove', gestures.move)
        canvas.addEventListener('pointerup', gestures.up)
        for (const name of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(name, gestures.cancel)
        canvas.addEventListener('wheel', (event) => {
            event.preventDefault()
            gestures.wheel(event)
        }, { passive: false })
        for (const button of viewpointButtons) {
            button.addEventListener('click', () => {
                nav3d.viewpoint.choose(button.dataset.viewpoint)
                for (const other of viewpointButtons) other.setAttribute('aria-pressed', String(other === button))
            })
        }
    }

    follow(state)
    listen()
    readRadius()
    window.addEventListener('focus', readRadius)
    loadRobotModel(new URL(ROBOT_MODEL_URL, window.location.href).href).then(nav3d.setModel)

    function hide() {
        if (!scanFeed.shown) return
        scanFeed.hide()
        hiddenFrame = null
        pictureReader.clear()
        forgetScan()
        video?.forget(scanFeed.topic)
        clock.reset()
        quality.pause()
    }

    return {
        get working() {
            return nav3d.working
        },
        get scanShown() {
            return nav3d.scanShown
        },
        get trailAvailable() {
            return nav3d.trail.available
        },
        get view() {
            return view
        },
        get overImage() {
            return nav3d.scanShown ? overImage : null
        },
        readRadius,
        nav3d,
        quality,
        scanFeed,
        pictureReader,
        clearRoom: scanFeed.clearRoom,
        saveRoom: scanFeed.saveRoom,
        show: scanFeed.show,
        hide,
        displayStampMs(timeMs) {
            const videoMs = video?.displayStampMs() ?? null
            if (videoMs === null) return clock.at(timeMs, { gridMs: state.newestGridMs, scanMs: scanFeed.newestMs })
            clock.reset()
            return videoMs
        },
        draw(viewModel, displayMs, timeMs, settings, colors) {
            const { floorZ, mapStampMs } = viewModel
            const frameId = viewModel.grid?.header.frameId ?? null
            const known = frameId !== null && displayMs !== null
            const base = known ? tracks.poseAt(frameId, BASE_FRAME, displayMs) : null
            const place = {
                module: moduleAt(viewModel, displayMs, tracks, BASE_FRAME),
                heightM: base ? base.p[2] - floorZ : null,
                displayMs,
                scanLive: source.now() - scanArrivedMs <= STALE_MS,
            }
            updateTrail(viewModel, place.module, displayMs)
            const drawing = !known || quality.frame(timeMs)
            if (known) {
                const roomOpen = settings.layers.room && isFixedFrame(frameId)
                const personClass = viewModel.labels.findIndex((label) => label.toLowerCase() === PERSON_LABEL)
                scanFeed.settings({
                    quality: quality.level,
                    radius,
                    personClass: personClass < 0 ? null : personClass,
                    labelsAsPublished: settings.layers.published,
                    room: roomOpen,
                })
                if (roomOpen) sendPicture(viewModel, frameId, colors)
                scanFeed.view({ displayMs, frame: frameId, floorZ, mapStampMs }, tracks)
            }
            if (colorsSet !== colors) overImage.setColor(colors.scenePerson)
            colorsSet = colors
            overImage.setPointScale(window.devicePixelRatio || 1)
            const moved = people.movedBy(shownPeople, displayMs ?? 0)
            overImage.move(moved, { floorZ, rings: settings.layers.rings })
            if (drawing) view = nav3d.draw(viewModel, { ...place, moved }, settings, colors, timeMs / 1000)
        },
        resize: nav3d.resize,
        reset(next) {
            follow(next)
            clock.reset()
            nav3d.reset()
            pictureReader.clear()
            scanFeed.clearRoom()
            forgetScan()
            if (!scanFeed.shown) return
            scanFeed.hide()
            scanFeed.show()
        },
        dispose() {
            stopTransforms()
            stopGrids()
            window.removeEventListener('focus', readRadius)
            transport.castScans?.(null)
            hide()
            scanFeed.dispose()
            nav3d.dispose()
        },
    }
}
