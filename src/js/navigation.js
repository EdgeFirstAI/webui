// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { createTopicSource } from './topicSource.js'
import { createMockTransport, SPEEDS } from './mockTransport.js'
import { createLiveTransport } from './liveTransport.js'
import { readHeaderStampMs } from './stamp.js'
import { createNavState, STATE_KEYS } from './navState.js'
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
}

const PANEL_INTERVAL_MS = 250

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
const framesNote = document.getElementById('navigation-note-frames')
const mapNote = document.getElementById('navigation-note-map')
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

function applyLayout() {
    root.dataset.layout = layout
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
    if (mapNote.hidden === vm.mapStale) mapNote.hidden = !vm.mapStale
    const missing = vm.missingFrames.map(([a, b]) => `${b} to ${a}`).join(', ')
    setText(framesNote, missing && `No transform from ${missing}`)
    const aspect = vm.camera ? vm.camera.width / vm.camera.height : null
    if (aspect && aspect !== pathAspect) {
        pathAspect = aspect
        root.style.setProperty('--nav-path-aspect', String(aspect))
    }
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
    }
})
observer.observe(mapCanvas)
observer.observe(pathCanvas)

document.addEventListener('themechange', () => {
    colors = readColors()
})

function frame(timeMs) {
    requestAnimationFrame(frame)
    const fps = frameRate(timeMs)
    viewModel = state.view(backdrop.displayStampMs())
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
}
