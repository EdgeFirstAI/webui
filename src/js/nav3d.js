// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// The robot, the live scan, the people in it, the room, the floor map, the goal and the planned path in 3D, on a WebGL canvas.

import * as THREE from './three.js'
import { createFloorLayer } from './floorLayer.js'
import { createGlowPass } from './glowPass.js'
import { createPeopleLayer } from './peopleLayer.js'
import { createPointLayer } from './pointLayer.js'
import { createPoseTrail } from './poseTrail.js'
import { isFixedFrame } from './poseTrack.js'
import { createRobotLayer } from './robotLayer.js'
import { createRoomLayer } from './roomLayer.js'
import { createRouteLayer } from './routeLayer.js'
import { createCameraStrip } from './routeOverlay.js'
import { createScanPulse } from './scanPulse.js'
import { createViewpoint } from './viewpoint.js'

const FIELD_OF_VIEW_DEG = 48
const NEAR_PLANE_M = 0.05
const FAR_PLANE_M = 200
const ROUTE_ABOVE_FLOOR_M = 0.02
const GOAL_ABOVE_FLOOR_M = 0.025
const TRAIL_ABOVE_FLOOR_M = 0.015
const GOAL_RADIUS_M = 0.3
const GOAL_SHEET_M = 0.4
const SCAN_CAPACITY = 30000
const SCAN_SIZE = { metres: 0.014, minPixels: 2.2 }
const SMALLEST_SCAN_PIXELS = 1
/** Height of the canvas from which scan points have their full size and light, CSS pixels. */
const FULL_HEIGHT_PX = 600
const LEAST_SCAN_GAIN = 0.3
const TRAIL_SIZE = { metres: 0.024, minPixels: 2 }
const SCAN_HOLD_MS = 500
const DEFAULT_MODULE_HEIGHT_M = 0.5
const NO_PULSE_M = -1e6

const SCAN_LIGHT = `
    uniform vec3 centre;
    uniform vec3 pulseFrom;
    uniform vec3 pulseColor;
    uniform float pulseReached;
    uniform float gain;

    vec3 lit(vec3 color, vec3 place) {
        float behind = pulseReached - distance(place, pulseFrom);
        float ahead = behind / 0.35;
        float front = exp(-ahead * ahead);
        float after = step(0.0, behind) * exp(-max(behind, 0.0) / 1.6);
        float near = clamp(1.25 - distance(place, centre) / 14.0, 0.0, 1.0);
        return (color * (0.5 + 0.8 * after) + pulseColor * 2.6 * front) * near * gain;
    }
`

const GOAL_VERTEX_SHADER = `
    out vec2 fromCentre;

    void main() {
        fromCentre = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`

const GOAL_FRAGMENT_SHADER = `
    uniform vec3 color;
    uniform float seconds;
    uniform float moving;
    in vec2 fromCentre;
    out vec4 pc_fragColor;

    const float RADIUS = ${GOAL_RADIUS_M.toFixed(2)};

    float line(float offset, float width) {
        float share = offset / width;
        return exp(-share * share);
    }

    void main() {
        float d = length(fromCentre);
        float blur = fwidth(d);
        float ring = line(d - RADIUS, max(0.012, blur)) + 0.25 * line(d - RADIUS, 0.045);
        float share = fract(seconds * 0.5);
        float wave = moving * (1.0 - share) * line(d - RADIUS * share, max(0.015, blur));
        float light = (1.5 * ring + 0.7 * wave) * (1.0 - smoothstep(0.36, ${GOAL_SHEET_M.toFixed(2)}, d));
        pc_fragColor = linearToOutputTexel(vec4(color * light, 1.0));
    }
`

/**
 * The strip of the 3D view for a view model's plan: the plan point for point, on the floor.
 * @returns {function(object): {points: object[], strip: object, remembered: boolean[]}} As createCameraStrip's,
 *   without a curve gain.
 */
export function createSceneStrip() {
    const stripOf = createCameraStrip()
    return (viewModel) => stripOf(viewModel, 1)
}

/**
 * Where on a level floor a place on the canvas looks.
 * @param {THREE.PerspectiveCamera} eye With its matrices up to date.
 * @param {{widthPx: number, heightPx: number}} size
 * @param {number} floorZ Height of the floor, metres.
 * @param {number} x In the units of size, from the left.
 * @param {number} y In the units of size, from the top.
 * @returns {{x: number, y: number}|null} Metres; null when the place looks above the horizon.
 */
export function floorUnder(eye, { widthPx, heightPx }, floorZ, x, y) {
    const from = new THREE.Vector3().setFromMatrixPosition(eye.matrixWorld)
    const toward = new THREE.Vector3((x / widthPx) * 2 - 1, 1 - (y / heightPx) * 2, 0.5).unproject(eye).sub(from)
    const share = (floorZ - from.z) / toward.z
    if (!(share > 0) || !Number.isFinite(share)) return null
    return { x: from.x + toward.x * share, y: from.y + toward.y * share }
}

function createGoalRing() {
    const uniforms = { color: { value: new THREE.Color() }, seconds: { value: 0 }, moving: { value: 1 } }
    const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: GOAL_VERTEX_SHADER,
        fragmentShader: GOAL_FRAGMENT_SHADER,
        glslVersion: THREE.GLSL3,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
    })
    const object = new THREE.Mesh(new THREE.PlaneGeometry(GOAL_SHEET_M * 2, GOAL_SHEET_M * 2), material)
    object.frustumCulled = false
    return { object, uniforms }
}

function createRenderer(canvas) {
    const attributes = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }
    const context = canvas.getContext('webgl2', attributes)
    if (!context) return null
    try {
        return new THREE.WebGLRenderer({ ...attributes, canvas, context })
    } catch (error) {
        console.error('Navigation: the 3D view failed to start:', error)
        return null
    }
}

/**
 * The 3D view.
 * @param {HTMLCanvasElement} canvas
 * @param {object} options
 * @param {{settings: {density: number, glow: boolean, roomShare: number}}} options.quality A createQuality.
 * @param {function(): boolean} [options.still] Whether to draw without motion of its own, asked at each draw.
 * @param {function(): void} [options.onWorking] Called when `working` changes.
 * @returns {object}
 *   `working` is false without WebGL 2, while the context is lost and after a shader fails; draw then does nothing.
 *   `viewpoint` is the createViewpoint it is seen from, and `trail` the createPoseTrail it draws.
 *   `resize(widthPx, heightPx)` sets the size of the canvas in CSS pixels.
 *   `showScan({stampMs, positions, count, labels}, from, shown)` replaces the scan: x, y and z of each point, the
 *   sensor's position `[x, y, z]`, metres in the grid's frame, and the people createPeopleLayer shows. A point with a
 *   label is drawn with its person only.
 *   `draw(viewModel, place, settings, colors, seconds)` draws a view model of navState. place is `{module, heightM,
 *   displayMs, scanLive, moved}`: the module's place, metres and radians in the grid's frame or null, its height above
 *   the floor or null, the display time, ms, whether scans are arriving, and how far each person of the scan has moved,
 *   metres; a scan is not drawn when none are arriving, nor more than SCAN_HOLD_MS from the display time. settings are the
 *   page's view settings, colors CSS colours by name, and seconds an animation clock that never goes back. Returns
 *   `{floorAt(x, y), module}`, the floor point under a place on the canvas in CSS pixels or null and the module's
 *   place, or null when nothing was drawn.
 *   `updateRoom(points)` and `clearRoom()` are the `update` and `clear` of createRoomLayer, and `roomCount` the points it
 *   holds. The room is drawn in a frame fixed to the floor.
 *   `setModel(model)` takes a robot model from readRobotModel.
 *   `scanShown` is whether the last draw had a scan.
 *   `forgetScan()` removes the scan and its people. `reset()` forgets the scan, the trail and the routes. `dispose()`
 *   gives up the canvas's WebGL context for good.
 */
export function createNav3d(canvas, { quality, still = () => false, onWorking = () => {} }) {
    const renderer = createRenderer(canvas)
    let working = renderer !== null
    const viewpoint = createViewpoint()
    const trail = createPoseTrail()
    const pulse = createScanPulse()
    const stripOf = createSceneStrip()
    const scene = new THREE.Scene()
    scene.background = new THREE.Color()
    const eye = new THREE.PerspectiveCamera(FIELD_OF_VIEW_DEG, 1, NEAR_PLANE_M, FAR_PLANE_M)
    eye.up.set(0, 0, 1)

    const floor = createFloorLayer()
    const robot = createRobotLayer()
    const route = createRouteLayer()
    const goal = createGoalRing()
    const room = createRoomLayer()
    const light = {
        centre: { value: new THREE.Vector3() },
        pulseFrom: { value: new THREE.Vector3() },
        pulseColor: { value: new THREE.Color() },
        pulseReached: { value: NO_PULSE_M },
        gain: { value: 1 },
    }
    const scanPoints = createPointLayer({ capacity: SCAN_CAPACITY, added: true, light: { glsl: SCAN_LIGHT, uniforms: light } })
    const trailPoints = createPointLayer({ capacity: 1024, added: true })
    trailPoints.setSize(TRAIL_SIZE)
    trailPoints.object.position.z = TRAIL_ABOVE_FLOOR_M
    route.object.position.z = ROUTE_ABOVE_FLOOR_M
    const people = createPeopleLayer({ order: { surface: 1, points: 2, ring: 9 } })
    scene.add(people.object)
    const orders = [[robot, 0], [room, 0.5], [floor, 3], [scanPoints, 5], [trailPoints, 6], [goal, 7], [route, 8]]
    for (const [{ object }, order] of orders) {
        object.renderOrder = order
        scene.add(object)
    }

    const glow = working ? createGlowPass(renderer) : null
    const size = { widthPx: 0, heightPx: 0, density: 0 }
    const scanColor = new THREE.Color()
    const trailColor = new THREE.Color()
    let scan = null
    let found = []
    let scanShown = false
    let scanColors = new Float32Array(0)
    let trailVersion = null
    let trailColors = new Float32Array(0)
    let colorsSet = null
    let frameId = null
    let lastSeconds = null

    function setWorking(value) {
        if (working === value) return
        working = value
        onWorking()
    }

    if (renderer) {
        renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
            console.error('Navigation: a shader of the 3D view failed:', gl.getShaderInfoLog(vertexShader), gl.getShaderInfoLog(fragmentShader))
            setWorking(false)
        }
        canvas.addEventListener('webglcontextlost', () => setWorking(false))
        canvas.addEventListener('webglcontextrestored', () => setWorking(true))
    }

    function filled(array, count, color) {
        const colors = array.length >= count * 3 ? array : new Float32Array(count * 3)
        for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i)
        return colors
    }

    function uploadScan() {
        if (scanColors.length < scan.count * 3) scanColors = filled(scanColors, scan.count, scanColor)
        const visible = scan.labels.map((label) => (label === 0 ? 1 : 0))
        scanPoints.update({ positions: scan.positions, colors: scanColors, visible, count: scan.count })
    }

    function setColors(colors) {
        colorsSet = colors
        scene.background.set(colors.sceneBackground)
        floor.setColors({ free: colors.sceneFree, occupied: colors.sceneOccupied })
        robot.setColors({ body: colors.sceneRobot, module: colors.sceneScan, edge: colors.sceneEdge })
        route.setColors({ plan: colors.scenePlan, text: colors.sceneText })
        goal.uniforms.color.value.set(colors.sceneGoal)
        light.pulseColor.value.set(colors.scenePulse)
        scanColor.set(colors.sceneScan)
        people.setColor(colors.scenePerson)
        room.setColor(colors.sceneRoom)
        trailColor.set(colors.sceneTrail)
        scanColors = new Float32Array(0)
        trailVersion = null
        trailColors = new Float32Array(0)
        if (scan) uploadScan()
    }

    function forgetScan() {
        scan = null
        found = []
        people.clear()
        pulse.reset()
    }

    function reset() {
        forgetScan()
        trail.clear()
        route.reset()
        viewpoint.snap()
    }

    function updateScan(place, settings, seconds) {
        scanShown = scan !== null && place.scanLive && place.displayMs !== null && Math.abs(place.displayMs - scan.stampMs) <= SCAN_HOLD_MS
        scanPoints.object.visible = scanShown
        people.object.visible = scanShown
        const wave = settings.layers.pulse && !still() ? pulse.at(seconds) : null
        light.pulseReached.value = wave?.reachedM ?? NO_PULSE_M
        if (wave) light.pulseFrom.value.set(...wave.from)
    }

    function updatePeople({ moved }, { floorZ }, settings) {
        if (scanShown) people.move(moved, { floorZ, rings: settings.layers.rings })
    }

    function updateRoom({ moved }, { floorZ }, settings) {
        room.object.visible = settings.layers.room && isFixedFrame(frameId) && room.count > 0
        if (!room.object.visible) return
        const circles = scanShown ? found.map(({ x, y, radius }, k) => ({ x: x + moved[k].x, y: y + moved[k].y, radius })).filter(({ radius }) => radius > 0) : []
        room.place({ floorZ, share: quality.settings.roomShare, people: circles })
    }

    function showTrail(settings) {
        trailPoints.object.visible = settings.layers.trail && trail.count > 0
        if (trailVersion === trail.version || !trailPoints.object.visible) return
        trailVersion = trail.version
        if (trailColors.length < trail.count * 3) trailColors = filled(trailColors, trail.positions.length / 3, trailColor)
        trailPoints.update({ positions: trail.positions, colors: trailColors, count: trail.count })
    }

    function updateRoute(viewModel, settings, seconds) {
        const { plannerState, planIncomplete, clearLength } = viewModel
        route.object.visible = settings.layers.plan
        route.update({ ...stripOf(viewModel), plannerState, planIncomplete, clearLength, still: still() }, seconds)
    }

    function updateGoal({ goal: at, floorZ }, settings, seconds) {
        goal.object.visible = at !== null && settings.layers.goal
        if (at) goal.object.position.set(at.x, at.y, floorZ + GOAL_ABOVE_FLOOR_M)
        goal.uniforms.seconds.value = seconds
        goal.uniforms.moving.value = still() ? 0 : 1
    }

    function aim(module, floorZ, seconds) {
        const passed = lastSeconds === null ? 0 : Math.max(0, seconds - lastSeconds)
        lastSeconds = seconds
        viewpoint.follow({ ...module, floorZ }, passed)
        eye.position.set(...viewpoint.eye)
        eye.lookAt(...viewpoint.target)
        eye.aspect = size.widthPx / size.heightPx
        eye.updateProjectionMatrix()
        eye.updateMatrixWorld()
    }

    function fit({ density }) {
        if (size.density === density) return
        size.density = density
        renderer.setPixelRatio(density)
        renderer.setSize(size.widthPx, size.heightPx, false)
    }

    function draw(viewModel, place, settings, colors, seconds) {
        if (!working || size.widthPx === 0 || size.heightPx === 0) return null
        const { grid, floorZ, mapStale } = viewModel
        const { density, glow: glowing } = quality.settings
        if (colorsSet !== colors) setColors(colors)
        const nextFrame = grid?.header.frameId ?? null
        if (nextFrame !== frameId) {
            route.reset()
            forgetScan()
            viewpoint.snap()
        }
        frameId = nextFrame

        const centre = place.module ?? { x: 0, y: 0, yaw: 0 }
        light.centre.value.set(centre.x, centre.y, floorZ)
        floor.update(grid, { centre, stale: mapStale })
        robot.update(settings.layers.footprint ? place.module : null, {
            floorZ, widthM: settings.footprintWidthM, heightM: place.heightM ?? DEFAULT_MODULE_HEIGHT_M,
        })
        updateScan(place, settings, seconds)
        updatePeople(place, viewModel, settings)
        updateRoom(place, viewModel, settings)
        showTrail(settings)
        updateRoute(viewModel, settings, seconds)
        updateGoal(viewModel, settings, seconds)
        fit({ density })
        aim(centre, floorZ, seconds)
        glow.render(scene, eye, { glow: glowing })
        if (!grid) return null
        return { floorAt: (x, y) => floorUnder(eye, size, floorZ, x, y), module: place.module }
    }

    return {
        get working() {
            return working
        },
        get scanShown() {
            return scanShown
        },
        viewpoint,
        trail,
        resize(widthPx, heightPx) {
            Object.assign(size, { widthPx, heightPx, density: 0 })
            const share = Math.min(1, heightPx / FULL_HEIGHT_PX)
            light.gain.value = Math.max(LEAST_SCAN_GAIN, share)
            scanPoints.setSize({ ...SCAN_SIZE, minPixels: Math.max(SMALLEST_SCAN_PIXELS, SCAN_SIZE.minPixels * share) })
        },
        updateRoom: room.update,
        clearRoom: room.clear,
        get roomCount() {
            return room.count
        },
        showScan(next, from, shown) {
            scan = next
            found = shown.people
            people.show(next, shown)
            if (colorsSet) uploadScan()
            if (lastSeconds !== null && from) pulse.scanShown(from, lastSeconds)
        },
        draw,
        setModel: (model) => robot.setModel(model),
        forgetScan,
        reset,
        dispose() {
            working = false
            renderer?.dispose()
            renderer?.forceContextLoss()
        },
    }
}
