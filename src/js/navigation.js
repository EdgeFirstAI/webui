// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { createTopicSource } from './topicSource.js'
import { createMockTransport, SPEEDS } from './mockTransport.js'
import { createLiveTransport } from './liveTransport.js'
import { readHeaderStampMs, stampToMs } from './stamp.js'
import { BASE_FRAME, createNavState, STATE_KEYS } from './navState.js'
import {
    LAYOUTS, OBSTACLE_POINTS_KEY, curveGainParam, drawnLayers, footprintWidthParam, layerToggles, loadNavSettings, obstaclePointsKey,
    saveNavSettings,
} from './navSettings.js'
import { drawMap } from './mapView.js'
import { bannerText, drawPath } from './pathView.js'
import { controllerLines, reasonLines } from './navReasons.js'
import { DRIVE_MODE_HINTS, modeCommands } from './driveMode.js'
import { CONTROLLER_REPLY_MS, STOP_HELD_HINT, stopControls } from './operatorStop.js'
import { createRouteOverlay } from './routeOverlay.js'
import { createStatusWatch } from './statusWatch.js'
import { createLiveBackdrop, createMockBackdrop } from './navBackdrop.js'
import { canvasPoint, createGoalRequests, isClick, refusalText } from './navGoal.js'
import { createFiguresPanel, createFrameRate, createObstacleList } from './navPanels.js'
import { createDemoBar } from './navDemoBar.js'
import { sceneNames, sceneTitle } from './navScenes.js'
import { createNav3d } from './nav3d.js'
import { createQuality, qualityParam } from './navQuality.js'
import { loadRobotModel } from './robotModel.js'
import { createSceneClock } from './sceneClock.js'
import { createScanFeed } from './scanFeed.js'
import { createScanTopicWatch } from './scanTopic.js'
import { moduleAt } from './scenePose.js'
import { createViewGestures } from './viewGestures.js'

const COLOR_PROPERTIES = {
    free: '--color-nav-free',
    remembered: '--color-nav-remembered',
    occupied: '--color-nav-occupied',
    unknown: '--color-nav-unknown',
    plan: '--color-nav-plan',
    corridor: '--color-nav-corridor',
    goal: '--color-nav-goal',
    wedge: '--color-nav-wedge',
    person: '--color-nav-person',
    other: '--color-nav-other',
    sky: '--color-nav-sky',
    ground: '--color-nav-ground',
    floorLine: '--color-nav-floor-line',
    letterbox: '--color-nav-letterbox',
    edge: '--color-nav-edge',
    overlayText: '--color-nav-banner-text',
    text: '--color-text-primary',
    sceneBackground: '--color-nav-3d-background',
    sceneFree: '--color-nav-3d-free',
    sceneOccupied: '--color-nav-3d-occupied',
    sceneScan: '--color-nav-3d-scan',
    scenePulse: '--color-nav-3d-pulse',
    scenePlan: '--color-nav-3d-plan',
    sceneGoal: '--color-nav-3d-goal',
    sceneTrail: '--color-nav-3d-trail',
    sceneRobot: '--color-nav-3d-robot',
    sceneEdge: '--color-nav-3d-edge',
    sceneText: '--color-nav-3d-text',
}

const PANEL_INTERVAL_MS = 250
const TOPIC_STATUS_TIMEOUT_MS = 5000
const ROBOT_MODEL_URL = '/models/robot.json'

const params = new URLSearchParams(window.location.search)
const footprintWidthM = footprintWidthParam(params.get('footprint')) ?? undefined

function createCameraVideo() {
    let video = null
    let texture = null
    import('./SyncedVideo.js').then(({ default: createSyncedVideo }) => {
        video = createSyncedVideo({
            onTexture(next) {
                texture = next
            },
        })
    }).catch((error) => console.error('Navigation: camera video failed to start:', error))
    return {
        displayStampMs: () => (video ? video.tick() : null),
        frame: () => (video && texture && video.displayedStampMs !== null ? texture.image : null),
        observe(stream, stampMs) {
            if (video) video.clock.observe(stream, stampMs, performance.now())
        },
        forget(stream) {
            if (video) video.clock.remove(stream)
        },
    }
}

function createTransport() {
    const kind = params.get('source')
    if (kind !== 'mock') {
        const video = createCameraVideo()
        return { transport: createLiveTransport(), backdrop: createLiveBackdrop(video), video }
    }
    const seed = Number.parseInt(params.get('seed') ?? '', 10)
    const mock = createMockTransport({
        scene: params.get('scene') ?? undefined,
        seed: Number.isFinite(seed) ? seed : undefined,
        footprintWidthM,
    })
    return { transport: mock, backdrop: createMockBackdrop(mock) }
}

const { transport, backdrop, video = null } = createTransport()
const source = createTopicSource(transport)
let state = createNavState({ now: source.now })
const settings = loadNavSettings()
const goalRequests = createGoalRequests(source)
let closePoints = null

function openPoints() {
    closePoints?.()
    closePoints = source.subscribe(obstaclePointsKey(transport.kind, settings.layers), (bytes) => state.ingest(OBSTACLE_POINTS_KEY, bytes))
}

for (const key of STATE_KEYS) {
    if (key !== OBSTACLE_POINTS_KEY) source.subscribe(key, (bytes) => state.ingest(key, bytes))
}
openPoints()
if (video) {
    for (const key of ['costmap/costmap', 'costmap/pose']) {
        source.subscribe(key, (bytes) => video.observe(key, readHeaderStampMs(bytes)))
    }
}

const toggles = layerToggles(params.get('layers'))
const curveGain = curveGainParam(params.get('curve')) ?? undefined
const viewSettings = () => ({
    ...settings,
    layers: drawnLayers(settings.layers, toggles),
    footprintWidthM: footprintWidthM ?? settings.footprintWidthM,
    curveGain,
})
let layout = LAYOUTS.includes(params.get('layout')) ? params.get('layout') : settings.layout
let mainView = 'scene'

const root = document.getElementById('navigation-root')
const figuresPanel = document.getElementById('navigation-panel-figures')
const mapCanvas = document.getElementById('navigation-canvas-map')
const pathCanvas = document.getElementById('navigation-canvas-path')
const mapSurface = { canvas: mapCanvas, ctx: mapCanvas.getContext('2d'), widthPx: 0, heightPx: 0, dpr: 1 }
const pathSurface = { canvas: pathCanvas, ctx: pathCanvas.getContext('2d'), widthPx: 0, heightPx: 0, dpr: 1 }
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const routeOverlay = createRouteOverlay(document.getElementById('navigation-canvas-route'), { still: () => reducedMotion.matches })
const stateBanners = document.querySelectorAll('[data-banner="state"]')
const obstructedBanners = document.querySelectorAll('[data-banner="obstructed"]')
const advisoryNotes = document.querySelectorAll('[data-banner="advisory"]')
const controllerNotes = document.querySelectorAll('[data-banner="controller"]')
const drivesHint = document.getElementById('navigation-hint-drives')
const modeSwitch = document.getElementById('navigation-switch-mode')
const modeButtons = document.querySelectorAll('button[data-drive-mode]')
const stopButton = document.getElementById('navigation-button-stop')
const releaseButton = document.getElementById('navigation-button-release-stop')
const controllerWatch = createStatusWatch(() => {
    const { controllerState, controllerStatus } = state.controller()
    return controllerLines(controllerState, controllerStatus)
})
const modeHint = document.getElementById('navigation-hint-mode')
const pinholeNote = document.getElementById('navigation-note-pinhole')
const framesNotes = document.querySelectorAll('[data-note="frames"]')
const mapNotes = document.querySelectorAll('[data-note="map"]')
const scanNote = document.getElementById('navigation-note-scan')
const cameraNote = document.getElementById('navigation-note-camera')
const layoutNote = document.getElementById('navigation-note-3d')
const trailNote = document.getElementById('navigation-note-trail')
const trailToggle = document.querySelector('input[data-layer="trail"]')
const viewpointButtons = document.querySelectorAll('button[data-viewpoint]')
const sceneCanvas = document.getElementById('navigation-canvas-3d')
const pathPanel = document.querySelector('.nav-path')
const scenePanel = document.querySelector('.nav-scene')
const layoutSelect = document.getElementById('navigation-select-layout')
const tabButtons = document.querySelectorAll('button[data-tab]')
const updateObstacles = createObstacleList(document.getElementById('navigation-list-obstacles'))
const updateFigures = createFiguresPanel(figuresPanel)

let colors = readColors()
let viewModel = null
let mapView = null
let pathView = null
let pathAspect = null
let panelsAtMs = -Infinity
const frameRate = createFrameRate()
const quality = createQuality({ screenDensity: () => window.devicePixelRatio, pinned: qualityParam(params.get('quality')) })
const sceneClock = createSceneClock()
let nav3d = null
let sceneView = null

async function fetchStatus(url) {
    try {
        const reply = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TOPIC_STATUS_TIMEOUT_MS) })
        return { status: reply.status, contentType: reply.headers.get('content-type'), body: await reply.text() }
    } catch {
        return null
    }
}

const scanFeed = createScanFeed({
    createWorker: () => new Worker(new URL('./scanWorker.js', import.meta.url), { type: 'module' }),
    topicWatch: transport.kind === 'mock' ? null : (onTopic) => createScanTopicWatch({
        fetchStatus,
        serviceStatuses: () => window.serviceCache?.serviceStatuses ?? null,
        onTopic,
    }),
    subscribe: source.subscribe,
    location: window.location,
    onScan: showScan,
    onArrived: (topic, stampMs) => video?.observe(topic, stampMs),
})

function showScan(scan) {
    const frameId = viewModel?.grid?.header.frameId
    const sensor = frameId ? state.tracks.poseAt(frameId, scanFeed.frameId, scan.stampMs) : null
    nav3d.showScan(scan, sensor?.p ?? null)
}

function startScene() {
    nav3d = createNav3d(sceneCanvas, { quality, still: () => reducedMotion.matches, onWorking: applyLayout })
    loadRobotModel(new URL(ROBOT_MODEL_URL, window.location.href).href).then(nav3d.setModel)
    listenToScene()
}

function readColors() {
    const style = getComputedStyle(document.documentElement)
    const out = {}
    for (const [name, property] of Object.entries(COLOR_PROPERTIES)) out[name] = style.getPropertyValue(property).trim()
    return out
}

function writeUrl(name, value) {
    const url = new URL(window.location.href)
    url.searchParams.set(name, value)
    history.replaceState(history.state, '', url)
}

function shownLayout() {
    return layout === '3d' && !nav3d?.working ? 'split' : layout
}

function followScans() {
    if (shownLayout() === '3d' && !document.hidden) {
        scanFeed.show()
        return
    }
    if (!scanFeed.shown) return
    scanFeed.hide()
    video?.forget(scanFeed.topic)
    sceneClock.reset()
    quality.pause()
}

function applyLayout() {
    if (layout === '3d' && !nav3d) startScene()
    const shown = shownLayout()
    root.dataset.layout = shown
    root.dataset.main = mainView
    layoutNote.hidden = shown === layout
    const mainPanel = shown === '3d' && mainView === 'scene' ? scenePanel : pathPanel
    if (figuresPanel.parentElement !== mainPanel) mainPanel.append(figuresPanel)
    followScans()
    root.dataset.tab = settings.tab
    layoutSelect.value = layout
    for (const button of tabButtons) button.setAttribute('aria-selected', String(button.dataset.tab === settings.tab))
    figuresPanel.hidden = !settings.layers.figures
}

function bindControls() {
    for (const input of document.querySelectorAll('input[data-layer]')) {
        const name = input.dataset.layer
        input.closest('label').hidden = !toggles.includes(name)
        input.checked = Boolean(settings.layers[name])
        input.addEventListener('change', () => {
            settings.layers[name] = input.checked
            saveNavSettings(settings)
            if (name === 'points') openPoints()
            applyLayout()
        })
    }
    layoutSelect.addEventListener('change', () => {
        layout = layoutSelect.value
        settings.layout = layout
        saveNavSettings(settings)
        writeUrl('layout', layout)
        applyLayout()
    })
    document.getElementById('navigation-button-swap').addEventListener('click', () => {
        mainView = mainView === 'scene' ? 'path' : 'scene'
        applyLayout()
    })
    for (const button of tabButtons) {
        button.addEventListener('click', () => {
            settings.tab = button.dataset.tab
            saveNavSettings(settings)
            applyLayout()
        })
    }
    const modes = modeCommands(source, (mode) =>
        controllerWatch.holdsAfter((controller) => controller.driveMode === mode, CONTROLLER_REPLY_MS),
    )
    for (const button of modeButtons) {
        button.addEventListener('click', async () => {
            const mode = button.dataset.driveMode
            const shown = button.getAttribute('aria-pressed') === 'true'
            if (modes.wanted === null ? shown : modes.wanted === mode) return
            const result = await modes.set(mode)
            if (result === 'failed') window.showToast('Mode not changed', 'error')
            if (result === 'unconfirmed') window.showToast('The controller did not change mode', 'error')
        })
    }
    const stops = stopControls(source, {
        heldAfterWait: () => controllerWatch.holdsAfter((controller) => controller.stopHeld, CONTROLLER_REPLY_MS),
        warn: (text) => window.showToast(text, 'error'),
    })
    stopButton.addEventListener('click', stops.stop)
    releaseButton.addEventListener('click', stops.release)
    document.getElementById('navigation-button-clear-goal').addEventListener('click', async () => {
        if (!(await goalRequests.clear())) window.showToast('Goal not cleared', 'error')
    })
}

async function setGoal(click) {
    const result = await goalRequests.send(click, { viewModel, settings })
    if (!result.ok) window.showToast(refusalText(result.reason), result.reason === 'not_sent' ? 'error' : 'warning')
}

function listenForGoal(surface, view, drawn) {
    const { canvas } = surface
    let down = null
    const release = () => {
        down = null
    }
    canvas.addEventListener('pointerdown', (event) => {
        down = event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null
        if (down) canvas.setPointerCapture(event.pointerId)
    })
    canvas.addEventListener('pointerup', (event) => {
        const start = down
        down = null
        if (!start || start.id !== event.pointerId || !isClick(start, { x: event.clientX, y: event.clientY })) return
        const { px, py } = canvasPoint(event.clientX, event.clientY, canvas.getBoundingClientRect(), canvas.width, canvas.height)
        setGoal({ view, x: px / surface.dpr, y: py / surface.dpr, drawn: drawn() })
    })
    canvas.addEventListener('pointercancel', release)
    canvas.addEventListener('lostpointercapture', release)
}

function listenToScene() {
    const gestures = createViewGestures({
        onOrbit: nav3d.viewpoint.orbit,
        onZoom: nav3d.viewpoint.zoom,
        onClick(clientX, clientY) {
            const box = sceneCanvas.getBoundingClientRect()
            setGoal({ view: 'scene', x: clientX - box.left, y: clientY - box.top, drawn: sceneView })
        },
    })
    sceneCanvas.addEventListener('pointerdown', (event) => {
        if (gestures.down(event)) sceneCanvas.setPointerCapture(event.pointerId)
    })
    sceneCanvas.addEventListener('pointermove', gestures.move)
    sceneCanvas.addEventListener('pointerup', gestures.up)
    for (const name of ['pointercancel', 'lostpointercapture']) sceneCanvas.addEventListener(name, gestures.cancel)
    sceneCanvas.addEventListener('wheel', (event) => {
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

function prepare(surface) {
    surface.ctx.setTransform(surface.dpr, 0, 0, surface.dpr, 0, 0)
}

function resize(surface) {
    const dpr = window.devicePixelRatio || 1
    const widthPx = surface.canvas.clientWidth
    const heightPx = surface.canvas.clientHeight
    surface.canvas.width = Math.max(1, Math.round(widthPx * dpr))
    surface.canvas.height = Math.max(1, Math.round(heightPx * dpr))
    Object.assign(surface, { widthPx, heightPx, dpr })
}

function setText(element, text) {
    const value = text || ''
    if (element.textContent === value) return
    element.textContent = value
    element.hidden = value === ''
}

function updateNotes(vm) {
    const stateText = bannerText(vm)
    for (const banner of stateBanners) setText(banner, stateText)
    const advisory = reasonLines(vm.plannerState, vm.status).advisory
    for (const note of advisoryNotes) setText(note, advisory)
    const controller = controllerLines(vm.controllerState, vm.controllerStatus)
    const controllerText = [controller.mode, controller.text].filter(Boolean).join(' · ')
    for (const note of controllerNotes) setText(note, controllerText)
    if (drivesHint.hidden === controller.drives) drivesHint.hidden = !controller.drives
    const { driveMode, stopHeld } = controller
    if (modeSwitch.hidden !== (driveMode === null)) modeSwitch.hidden = driveMode === null
    for (const button of modeButtons) {
        const pressed = String(button.dataset.driveMode === driveMode)
        if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed)
    }
    if (releaseButton.hidden === stopHeld) releaseButton.hidden = !stopHeld
    setText(modeHint, stopHeld ? STOP_HELD_HINT : DRIVE_MODE_HINTS[driveMode])
    for (const banner of obstructedBanners) {
        if (banner.hidden === vm.sensorObstructed) banner.hidden = !vm.sensorObstructed
    }
    const pinholeHidden = !vm.camera?.distorted
    if (pinholeNote.hidden !== pinholeHidden) pinholeNote.hidden = pinholeHidden
    for (const note of mapNotes) if (note.hidden === vm.mapStale) note.hidden = !vm.mapStale
    const missing = vm.missingFrames.map(([a, b]) => `${b} to ${a}`).join(', ')
    for (const note of framesNotes) setText(note, missing && `No transform from ${missing}`)
    const aspect = vm.camera ? vm.camera.width / vm.camera.height : null
    if (aspect && aspect !== pathAspect) {
        pathAspect = aspect
        root.style.setProperty('--nav-path-aspect', String(aspect))
    }
}

function updateSceneNotes(vm) {
    scanNote.hidden = nav3d.scanShown
    cameraNote.hidden = vm.camera !== null
    const needsOdometry = vm.grid !== null && !nav3d.trail.available
    if (trailToggle.disabled === needsOdometry) return
    trailToggle.disabled = needsOdometry
    trailNote.hidden = !needsOdometry
    trailToggle.closest('label').classList.toggle('nav-toggle-off', needsOdometry)
}

function updatePanels(timeMs, fps) {
    if (timeMs - panelsAtMs < PANEL_INTERVAL_MS) return
    panelsAtMs = timeMs
    updateObstacles(viewModel.obstacles)
    if (!settings.layers.figures) return
    const rates = { grid: source.rate('costmap/costmap'), plan: source.rate('planner/plan') }
    updateFigures({ viewModel, rates, fps, dropped: state.dropped })
}

const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
        if (entry.target === mapCanvas) resize(mapSurface)
        if (entry.target === pathCanvas) resize(pathSurface)
        if (entry.target === sceneCanvas) nav3d?.resize(sceneCanvas.clientWidth, sceneCanvas.clientHeight)
    }
})
observer.observe(mapCanvas)
observer.observe(pathCanvas)
observer.observe(sceneCanvas)

document.addEventListener('visibilitychange', () => {
    if (document.hidden) scanFeed.pageHidden()
    followScans()
})

document.addEventListener('themechange', () => {
    colors = readColors()
})

/** The display stamp while the 3D view shows: the video's, or without one the scene clock's. */
function sceneStampMs(timeMs) {
    const videoMs = video ? backdrop.displayStampMs() : null
    if (videoMs === null) return sceneClock.at(timeMs, { gridMs: state.newestGridMs, scanMs: scanFeed.newestMs })
    sceneClock.reset()
    return videoMs
}

function drawScene(displayMs, timeMs) {
    const { grid, floorZ, mapStampMs } = viewModel
    const frameId = grid?.header.frameId ?? null
    if (frameId !== null && displayMs !== null) {
        quality.frame(timeMs)
        scanFeed.settings({ quality: quality.level })
        scanFeed.view({ displayMs, frame: frameId, floorZ, mapStampMs }, state.tracks)
    }
    const gridMs = grid ? stampToMs(grid.header.stamp.sec, grid.header.stamp.nanosec) : null
    const base = frameId === null || displayMs === null ? null : state.tracks.poseAt(frameId, BASE_FRAME, displayMs)
    const place = {
        module: moduleAt(viewModel, gridMs, displayMs, state.tracks, BASE_FRAME),
        heightM: base ? base.p[2] - floorZ : null,
        displayMs,
    }
    sceneView = nav3d.draw(viewModel, place, viewSettings(), colors, timeMs / 1000)
    updateSceneNotes(viewModel)
}

function frame(timeMs) {
    requestAnimationFrame(frame)
    const fps = frameRate(timeMs)
    const inScene = shownLayout() === '3d'
    const displayMs = inScene ? sceneStampMs(timeMs) : backdrop.displayStampMs()
    viewModel = state.view(displayMs)
    if (inScene) drawScene(displayMs, timeMs)
    const tabbed = layout === 'tabs'
    if ((!tabbed || settings.tab === 'map') && mapSurface.widthPx > 0 && mapSurface.heightPx > 0) {
        prepare(mapSurface)
        mapView = drawMap(mapSurface.ctx, mapSurface, viewModel, viewSettings(), colors)
    }
    if ((!tabbed || settings.tab === 'path') && pathSurface.widthPx > 0 && pathSurface.heightPx > 0) {
        prepare(pathSurface)
        const pictured = backdrop.paint(pathSurface.ctx, pathSurface, viewModel, colors)
        const drawn = { ...viewSettings(), ribbon: !routeOverlay.working }
        pathView = pictured ? drawPath(pathSurface.ctx, pathSurface, viewModel, drawn, colors) : null
        if (pathView) routeOverlay.draw({ widthPx: pathCanvas.width, heightPx: pathCanvas.height }, viewModel, drawn, colors, timeMs / 1000)
        else routeOverlay.clear()
    }
    updateNotes(viewModel)
    updatePanels(timeMs, fps)
}

if (transport.controls) {
    createDemoBar(document.getElementById('navigation-bar-demo'), {
        controls: transport.controls,
        scenes: sceneNames().map((name) => ({ name, title: sceneTitle(name) })),
        speeds: SPEEDS,
        onSceneChange(name) {
            writeUrl('scene', name)
        },
    })
    transport.controls.onRestart(() => {
        state = createNavState({ now: source.now })
        routeOverlay.reset()
        sceneClock.reset()
        nav3d?.reset()
        if (scanFeed.shown) {
            scanFeed.hide()
            scanFeed.show()
        }
    })
}

listenForGoal(mapSurface, 'map', () => mapView)
listenForGoal(pathSurface, 'path', () => pathView)
applyLayout()
bindControls()
requestAnimationFrame(frame)

window.navDebug = {
    source,
    transport,
    get state() {
        return state
    },
    get mapView() {
        return mapView
    },
    get pathView() {
        return pathView
    },
    get nav3d() {
        return nav3d
    },
    get sceneView() {
        return sceneView
    },
    scanFeed,
    quality,
}
