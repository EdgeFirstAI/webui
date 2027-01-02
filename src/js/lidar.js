// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'
import { OrbitControls } from './OrbitControls.js'
import ModelInfo from './modelInfo.js'
import { mask_colors } from './utils.js'
import { distanceColor, clusterColor, getFixedColor, neutralGrey, resolveIsDark, getBgColorFromCSS } from './pointColors.js'
import { ENRICHED_COLOR_MODES, colorPoints, fieldForMode } from './lidarColors.js'
import { cappedPixelRatio, createPointLayer } from './pointLayer.js'
import { atLeast, extractFieldArray, extractPositions, parsePointCloud2 } from './pointcloud2.js'
import { loadMirror, mirrorScale, saveMirror } from './viewMirror.js'
import { startStreamTiming } from './streamTiming.js'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
// LiDAR clouds barely compress and deflating them on the device cannot keep up with 10 Hz
const RAW_TOPIC = '/api/rt/lidar/points/?compress=false'
const CLUSTER_TOPIC = '/api/rt/lidar/clusters/?compress=false'
const FUSION_TOPIC = '/api/rt/fusion/lidar/?compress=false'
const UNAVAILABLE_TIMEOUT_MS = 1000
const FUSION_WARNING_DURATION_MS = 5000
const RECONNECT_DELAY_MS = 3000
const MIRROR_KEY = 'lidar.mirror'
const INITIAL_CAPACITY = 65536
const POINT_METRES = 0.04
const MIN_PIXELS = { dark: 2, light: 3 }

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let currentColorMode = 'distance'
let scanCount = 0
let scanPositions = new Float32Array(0)  // x, y, z of each point in the sensor frame
let scanIds = new Int32Array(0)          // class/id of each point for the colour mode
let scanColors = new Float32Array(0)
let scanVisible = new Uint8Array(0)
let socket = null
let socketUrlRaw = RAW_TOPIC
let socketUrlCluster = CLUSTER_TOPIC
let socketUrlFusion = FUSION_TOPIC
let fusionWarningTimer = null
let cachedIsDark = true   // cached theme state — updated on themechange
let showNoise = true
let showGround = true
let drawBackground = false
const streamTiming = startStreamTiming({ page: 'lidar' })  // null unless the page has ?timing=true

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------
const viewport = document.getElementById('lidar-viewport')
const colorModeSelect = document.getElementById('color-mode')
const fusionWarning = document.getElementById('fusion-warning')
const lidarUnavailable = document.getElementById('lidar-unavailable')
const clusterFilters = document.getElementById('cluster-filters')
const showNoiseCheckbox = document.getElementById('show-noise')
const showGroundCheckbox = document.getElementById('show-ground')
const bgFilter = document.getElementById('bg-filter')
const showBgCheckbox = document.getElementById('show-background')
const mirrorSelect = document.getElementById('mirror-mode')
let unavailableTimer = null

// ---------------------------------------------------------------------------
// Part A: Scene Setup & Render Loop
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true })
viewport.insertBefore(renderer.domElement, viewport.firstChild)

const camera = new THREE.PerspectiveCamera(60, viewport.clientWidth / viewport.clientHeight, 0.1, 1000)
camera.position.set(0, 5, 10)
camera.lookAt(0, 0, 0)

const scene = new THREE.Scene()
scene.background = getBgColorFromCSS(cachedIsDark)

const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.05
controls.screenSpacePanning = true
controls.maxDistance = 100
controls.maxPolarAngle = Math.PI

// The point cloud is drawn inside this group so the view can be mirrored
// without touching point data. In world space x is sensor -y (left/right)
// and y is sensor z (up/down).
const mirrorGroup = new THREE.Group()
scene.add(mirrorGroup)

function applyMirror(mode) {
    const { x, y } = mirrorScale(mode)
    mirrorGroup.scale.set(x, y, 1)
}

const pointLayer = createPointLayer({ capacity: INITIAL_CAPACITY })
// Sensor x forward, y left, z up to world -z, -x, y
pointLayer.object.matrixAutoUpdate = false
pointLayer.object.matrix.set(
    0, -1, 0, 0,
    0, 0, 1, 0,
    -1, 0, 0, 0,
    0, 0, 0, 1,
)
mirrorGroup.add(pointLayer.object)

function applyPointSize() {
    pointLayer.setSize({ metres: POINT_METRES, minPixels: cachedIsDark ? MIN_PIXELS.dark : MIN_PIXELS.light })
}

function handleResize() {
    const w = viewport.clientWidth
    const h = viewport.clientHeight
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(cappedPixelRatio(window.devicePixelRatio))
    renderer.setSize(w, h)
}
window.addEventListener('resize', handleResize)
handleResize()

function animate(frameMs) {
    requestAnimationFrame(animate)
    if (frameMs !== undefined) streamTiming?.frame(frameMs)
    controls.update()
    renderer.render(scene, camera)
}
animate()

// ---------------------------------------------------------------------------
// Dynamic Colour Mode Detection
// ---------------------------------------------------------------------------

/**
 * Update the colour-mode dropdown to show only modes whose fields exist in
 * the current PointCloud2 data. fixed/distance are always present.
 */
function updateAvailableColorModes(fieldMap) {
    for (const mode of ENRICHED_COLOR_MODES) {
        if (!fieldMap[mode.field]) continue
        let option = colorModeSelect.querySelector(`option[value="${mode.value}"]`)
        if (!option) {
            option = document.createElement('option')
            option.value = mode.value
            option.textContent = mode.label
            colorModeSelect.appendChild(option)
        }
    }
}

/**
 * Remove all enriched colour-mode options (called on topic switch so that
 * newly detected fields from the new topic populate the dropdown fresh).
 */
function resetEnrichedColorModes() {
    for (const mode of ENRICHED_COLOR_MODES) {
        const option = colorModeSelect.querySelector(`option[value="${mode.value}"]`)
        if (option) option.remove()
    }
}

// ---------------------------------------------------------------------------
// Part B: Colour Mode Logic
// ---------------------------------------------------------------------------

// Initialise the cache now that DOM is ready
cachedIsDark = resolveIsDark()
applyPointSize()

function currentPalette() {
    const isDark = cachedIsDark
    const grey = neutralGrey(isDark)
    const neutral = { r: grey, g: grey, b: grey }
    const fixed = getFixedColor(isDark)
    return {
        fixed,
        distance: (t) => distanceColor(t, isDark),
        id: (id) => clusterColor(id, isDark),
        unassigned: neutral,
        visionClass: (cls) => mask_colors[cls] ?? fixed,
        isBackground: (cls) => !drawBackground && ModelInfo.isBackground(cls),
        background: neutral,
    }
}

/**
 * Colour the current scan for the colour mode, theme and filters, and hand it
 * to the point layer.
 */
function drawScan() {
    if (fieldForMode(currentColorMode) && scanIds.length === 0) showFusionWarning()

    scanColors = atLeast(scanColors, scanCount * 3)
    scanVisible = atLeast(scanVisible, scanCount)
    colorPoints({
        mode: currentColorMode,
        positions: scanPositions,
        ids: scanIds,
        count: scanCount,
        palette: currentPalette(),
        showNoise,
        showGround,
        colors: scanColors,
        visible: scanVisible,
    })
    pointLayer.update({ positions: scanPositions, colors: scanColors, visible: scanVisible, count: scanCount })
}

/**
 * Show the fusion warning banner for 5 seconds.
 */
function showFusionWarning() {
    if (fusionWarningTimer) clearTimeout(fusionWarningTimer)
    fusionWarning.style.display = 'block'
    fusionWarningTimer = setTimeout(() => {
        fusionWarning.style.display = 'none'
        fusionWarningTimer = null
    }, FUSION_WARNING_DURATION_MS)
}

// Colour mode selector
colorModeSelect.addEventListener('change', () => {
    currentColorMode = colorModeSelect.value
    updateClusterFiltersVisibility()
    updateBgFilterVisibility()
    switchTopic()

    // When switching to a mode that needs a different topic, wait for the first
    // frame from that topic rather than recolouring stale data.
    const needsNewTopic = ['vision_class', 'cluster', 'track_id', 'instance_id'].includes(currentColorMode)
    if (!needsNewTopic && scanCount > 0) drawScan()
})

function updateClusterFiltersVisibility() {
    clusterFilters.style.display = currentColorMode === 'cluster' ? 'flex' : 'none'
}

showNoiseCheckbox.addEventListener('change', () => {
    showNoise = showNoiseCheckbox.checked
    if (scanCount > 0) drawScan()
})

showGroundCheckbox.addEventListener('change', () => {
    showGround = showGroundCheckbox.checked
    if (scanCount > 0) drawScan()
})

showBgCheckbox.addEventListener('change', () => {
    drawBackground = showBgCheckbox.checked
    if (scanCount > 0) drawScan()
})

function updateBgFilterVisibility() {
    bgFilter.style.display = (currentColorMode === 'vision_class' && ModelInfo.hasBackground)
        ? 'flex' : 'none'
}

mirrorSelect.addEventListener('change', () => {
    applyMirror(mirrorSelect.value)
    saveMirror(MIRROR_KEY, mirrorSelect.value)
})

// ---------------------------------------------------------------------------
// Part C: WebSocket & Point Cloud Rendering
// ---------------------------------------------------------------------------

/**
 * Return the active WebSocket topic based on current colour mode.
 */
function getActiveTopic() {
    if (['vision_class', 'track_id', 'instance_id'].includes(currentColorMode)) return socketUrlFusion
    if (currentColorMode === 'cluster') return socketUrlCluster
    return socketUrlRaw
}

/**
 * Open (or re-open) the WebSocket connection for the active topic.
 */
function connectSocket() {
    // Close existing socket cleanly — null handlers to prevent late messages/reconnect
    if (socket) {
        socket.onmessage = null
        socket.onclose = null
        socket.close()
        socket = null
    }

    const topic = getActiveTopic()
    socket = new WebSocket(streamTiming ? streamTiming.connectionUrl(topic) : topic)
    socket.binaryType = 'arraybuffer'
    streamTiming?.connected(socket)

    clearTimeout(unavailableTimer)
    unavailableTimer = setTimeout(() => {
        lidarUnavailable.style.display = 'flex'
    }, UNAVAILABLE_TIMEOUT_MS)

    socket.onmessage = (event) => {
        if (typeof event.data === 'string') {
            streamTiming?.text(event.data)
            return
        }
        const scan = streamTiming?.scanArrived(event.data)
        lidarUnavailable.style.display = 'none'
        clearTimeout(unavailableTimer)
        unavailableTimer = setTimeout(() => {
            lidarUnavailable.style.display = 'flex'
        }, UNAVAILABLE_TIMEOUT_MS)
        updatePointCloud(event.data, scan)
    }

    socket.onerror = (error) => {
        console.error('LiDAR WebSocket error:', error)
        if (['vision_class', 'cluster', 'track_id', 'instance_id'].includes(currentColorMode)) {
            showFusionWarning()
        }
    }

    socket.onclose = () => {
        console.log('LiDAR WebSocket connection closed — reconnecting in 3 s')
        setTimeout(connectSocket, RECONNECT_DELAY_MS)
    }
}

/**
 * Open a temporary WebSocket to discover which PointCloud2 fields a topic
 * provides, then close the socket. Populates the colour-mode dropdown.
 */
function probeTopicFields(url) {
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    const probeTimeout = setTimeout(() => ws.close(), 5000)
    ws.onmessage = (event) => {
        clearTimeout(probeTimeout)
        try {
            const parsed = parsePointCloud2(event.data)
            updateAvailableColorModes(parsed.fieldMap)
        } catch (_) { /* topic may not be available */ }
        ws.close()
    }
    ws.onerror = () => {
        clearTimeout(probeTimeout)
        ws.onmessage = null
        ws.onerror = null
        ws.close()
    }
}

/**
 * Switch to the appropriate topic (called when colour mode changes).
 */
function switchTopic() {
    connectSocket()
}

/**
 * Read a PointCloud2 message and draw it in place of the previous scan.
 * `scan` is the scan's timing entry, when the page measures timing.
 */
function updatePointCloud(arrayBuffer, scan) {
    try {
        const parsed = parsePointCloud2(arrayBuffer)
        updateAvailableColorModes(parsed.fieldMap)

        const field = fieldForMode(currentColorMode)
        if (field) scanIds = extractFieldArray(parsed, field)

        const positions = extractPositions(parsed, scanPositions)
        scanCount = positions ? parsed.totalPoints : 0
        if (positions) scanPositions = positions
        streamTiming?.scanDecoded(scan)

        drawScan()
    } catch (error) {
        console.error('Error updating point cloud:', error)
    }
}

// ---------------------------------------------------------------------------
// Theme Integration
// ---------------------------------------------------------------------------
document.addEventListener('themechange', (e) => {
    cachedIsDark = resolveIsDark()
    scene.background = getBgColorFromCSS(cachedIsDark)

    applyPointSize()
    if (scanCount > 0) drawScan()
})

// ---------------------------------------------------------------------------
// ModelInfo — show/hide "Draw Background" toggle when background is detected
// ---------------------------------------------------------------------------
ModelInfo.onChange(() => {
    updateBgFilterVisibility()
    if (scanCount > 0 && currentColorMode === 'vision_class') drawScan()
})
ModelInfo.connect('/api/rt/model/info/')

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------
mirrorSelect.value = loadMirror(MIRROR_KEY)
applyMirror(mirrorSelect.value)
connectSocket()
probeTopicFields(socketUrlCluster)
probeTopicFields(socketUrlFusion)
