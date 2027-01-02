// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'
import { advanceAlong, isNewRoute, samePoints, solidLength } from './routeStrip.js'

/** Speed of the pulses toward the goal, metres per second. */
export const PULSE_SPEED_MPS = 1.6
/** Distance between pulses, metres. */
export const PULSE_SPACING_M = 1.2
/** Time a new route takes to sweep out from its start, seconds. */
export const SWEEP_S = 0.9
/** Time a replaced route takes to fade, seconds. */
export const FADE_S = 1.3

const INITIAL_POINTS = 256
/** Width of the drawn strip, glow included, as a multiple of the path's width. */
const GLOW_SPAN = 2.6
const REPLACED_COLOR = '#8fa3d4'
const REPLACED_GAIN = 0.6
const RECOLOR_S = 0.3
const EVERYWHERE_M = 1e6
/** Lengths over which a path fades in at its start and out at its end, metres, and the most of its length each takes. */
const FADE_IN_M = 0.45
const FADE_OUT_M = 0.3
const END_FADE_SHARE = 0.25

const VERTEX_SHADER = `
    in float side;
    in float along;
    in float remembered;

    out float vSide;
    out float vAlong;
    out float vRemembered;

    void main() {
        vSide = side;
        vAlong = along;
        vRemembered = remembered;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`

const FRAGMENT_SHADER = `
    uniform vec3 color;
    uniform vec3 dashColor;
    uniform float gain;
    uniform float routeLength;
    uniform float shown;
    uniform float solid;
    uniform float pulses;
    uniform float pulseAt;
    uniform float dashAt;
    uniform float fadeInM;
    uniform float fadeOutM;

    in float vSide;
    in float vAlong;
    in float vRemembered;

    out vec4 pc_fragColor;

    const float SPAN = ${GLOW_SPAN.toFixed(3)};
    const float SPACING = ${PULSE_SPACING_M.toFixed(3)};
    const float DASH = SPACING / 3.0;

    float bell(float x) { return exp(-x * x); }

    void main() {
        if (vAlong > shown) discard;

        // Half widths from the centre line: 1 at the path's edge
        float d = abs(vSide) * SPAN;
        float blur = fwidth(d);
        float inside = 1.0 - smoothstep(1.0 - blur, 1.0 + blur, d);
        float edge = bell((d - 1.0) / max(0.10, blur));
        float halo = exp(-max(d - 1.0, 0.0) * 2.6) * (1.0 - smoothstep(1.8, SPAN, d)) * (1.0 - inside);

        float offset = fract((vAlong + d * 0.115 - pulseAt) / SPACING + 0.5) - 0.5;
        float pulse = pulses * bell(offset / 0.15);
        float front = bell((shown - vAlong) / 0.22) * step(shown, routeLength);

        // Dashes blend into an even line where they are too small to see
        float place = abs(fract((vAlong - dashAt) / DASH) - 0.5) * 2.0;
        float dashBlur = fwidth(vAlong) / DASH * 2.0;
        float dash = mix(smoothstep(0.4 - dashBlur, 0.4 + dashBlur, place), 0.6, smoothstep(0.7, 2.0, dashBlur));
        float onRemembered = step(0.5, vRemembered);
        edge *= mix(1.0, dash, onRemembered);

        float light = inside * (0.20 + 0.75 * pulse)
            + edge * (1.0 + pulse)
            + halo * (0.24 + 0.34 * pulse)
            + (inside + halo) * front * 1.6;
        float ends = clamp(vAlong / fadeInM, 0.0, 1.0) * clamp((routeLength - vAlong) / fadeOutM, 0.0, 1.0);
        float faded = mix(1.0, 0.4, smoothstep(solid - 0.05, solid + 0.05, vAlong));
        float alpha = clamp(light, 0.0, 1.0) * ends * faded * gain;

        vec3 tint = mix(color, dashColor, onRemembered * edge);
        tint = min(tint * (1.0 + 0.7 * clamp(light - 1.0, 0.0, 1.0)), 1.0);
        pc_fragColor = vec4(linearToOutputTexel(vec4(tint, 1.0)).rgb * alpha, alpha);
    }
`

function createMaterial(dashColor) {
    const uniforms = { color: { value: new THREE.Color() }, dashColor: { value: dashColor } }
    for (const name of ['gain', 'routeLength', 'shown', 'solid', 'pulses', 'pulseAt', 'dashAt', 'fadeInM', 'fadeOutM']) uniforms[name] = { value: 0 }
    return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        glslVersion: THREE.GLSL3,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        // The shader's colour is multiplied by its alpha
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
    })
}

const wrapped = (metres) => ((metres % PULSE_SPACING_M) + PULSE_SPACING_M) % PULSE_SPACING_M

function createSlot(dashColor) {
    const geometry = new THREE.BufferGeometry()
    const mesh = new THREE.Mesh(geometry, createMaterial(dashColor))
    mesh.frustumCulled = false
    mesh.visible = false
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1)
    let capacity = 0

    function allocate(points) {
        geometry.dispose()
        capacity = points
        const add = (name, itemSize) => geometry.setAttribute(
            name,
            new THREE.BufferAttribute(new Float32Array(points * 3 * itemSize), itemSize).setUsage(THREE.DynamicDrawUsage),
        )
        add('position', 3)
        add('side', 1)
        add('along', 1)
        add('remembered', 1)
        const index = []
        for (let q = 0; q < (points - 1) * 3; q += 3) {
            index.push(q, q + 3, q + 1, q + 1, q + 3, q + 4, q + 1, q + 4, q + 2, q + 2, q + 4, q + 5)
        }
        geometry.setIndex(index)
    }
    allocate(INITIAL_POINTS)

    return {
        mesh,
        uniforms: mesh.material.uniforms,
        points: [],
        strip: null,
        lengthM: 0,
        /** When the route was replaced or removed, null while it is the current one. */
        replacedS: -Infinity,
        /** Metres of floor passed since the pulses' pattern began, modulo PULSE_SPACING_M. */
        passedM: 0,
        fill({ positions, along, point }, remembered) {
            const count = along.length / 2
            if (count > capacity) allocate(Math.max(count, capacity * 2))
            const to = geometry.attributes
            for (let i = 0; i < count; i++) {
                for (let axis = 0; axis < 3; axis++) {
                    const left = positions[i * 6 + axis]
                    const right = positions[i * 6 + 3 + axis]
                    const centre = (left + right) / 2
                    to.position.array[i * 9 + axis] = centre + (left - centre) * GLOW_SPAN
                    to.position.array[i * 9 + 3 + axis] = centre
                    to.position.array[i * 9 + 6 + axis] = centre + (right - centre) * GLOW_SPAN
                }
                to.side.array.set([1, 0, -1], i * 3)
                to.along.array.fill(along[i * 2], i * 3, i * 3 + 3)
                to.remembered.array.fill(remembered?.[point[i]] ? 1 : 0, i * 3, i * 3 + 3)
            }
            for (const attribute of Object.values(to)) attribute.needsUpdate = true
            geometry.setDrawRange(0, (count - 1) * 12)
            this.lengthM = along[count * 2 - 1]
        },
        dispose() {
            geometry.dispose()
            mesh.material.dispose()
        },
    }
}

/**
 * A planned path drawn as a glowing strip, in the space of the strip's points.
 *
 * `object` is the THREE.Object3D to add to a scene. `drawing` is whether the last update left anything to draw.
 */
export function createRouteLayer() {
    const object = new THREE.Group()
    const slots = []
    const planColor = new THREE.Color()
    const dashColor = new THREE.Color()
    const replacedColor = new THREE.Color(REPLACED_COLOR)
    let live = null
    let newestS = -Infinity
    let sweep = { fromM: 0, startS: 0, endS: 0 }
    let shownM = 0

    function freeSlot(seconds) {
        let slot = slots.find((s) => s !== live && seconds - s.replacedS >= FADE_S)
        if (!slot) {
            slot = createSlot(dashColor)
            slots.push(slot)
            object.add(slot.mesh)
        }
        return slot
    }

    /** Make a new current route, whose sweep carries on the last one's when that route is less than SWEEP_S old. */
    function startRoute(seconds) {
        const carriesOn = seconds - newestS < SWEEP_S
        sweep = { fromM: carriesOn ? shownM : 0, startS: seconds, endS: carriesOn ? sweep.endS : seconds + SWEEP_S }
        newestS = seconds
        const slot = freeSlot(seconds)
        if (live) live.replacedS = seconds
        slot.replacedS = null
        live = slot
    }

    function sweptLength(lengthM, seconds) {
        const { fromM, startS, endS } = sweep
        if (seconds >= endS || fromM >= lengthM) return lengthM
        const left = 1 - (seconds - startS) / (endS - startS)
        return fromM + (lengthM - fromM) * (1 - left ** 3)
    }

    function accept({ points, strip, remembered }, seconds) {
        if (!live || !samePoints(live.points, points)) {
            const passedM = live ? wrapped(live.passedM + advanceAlong(live.points, points)) : 0
            if (isNewRoute(live?.points ?? null, points)) startRoute(seconds)
            Object.assign(live, { points, passedM })
        }
        live.strip = strip
        live.fill(strip, remembered)
    }

    function showLive({ still, plannerState }, solidM, seconds) {
        const { uniforms: u, mesh, lengthM } = live
        shownM = still ? lengthM : sweptLength(lengthM, seconds)
        mesh.visible = true
        mesh.renderOrder = 1
        u.color.value.copy(planColor)
        u.gain.value = 1
        u.routeLength.value = lengthM
        u.shown.value = shownM < lengthM ? shownM : EVERYWHERE_M
        u.fadeInM.value = Math.min(FADE_IN_M, lengthM * END_FADE_SHARE)
        u.fadeOutM.value = Math.min(FADE_OUT_M, lengthM * END_FADE_SHARE)
        u.solid.value = Math.min(solidM, EVERYWHERE_M)
        u.pulses.value = plannerState === 'following' && !still ? 1 : 0
        u.pulseAt.value = wrapped(seconds * PULSE_SPEED_MPS - live.passedM)
        u.dashAt.value = -live.passedM
    }

    function showReplaced(slot, still, seconds) {
        const { uniforms: u, mesh } = slot
        const age = seconds - slot.replacedS
        mesh.visible = !still && age < FADE_S
        mesh.renderOrder = 0
        if (!mesh.visible) return
        const recolored = Math.min(1, age / RECOLOR_S)
        u.color.value.lerpColors(planColor, replacedColor, recolored)
        u.gain.value = (1 - age / FADE_S) ** 2 * (1 - (1 - REPLACED_GAIN) * recolored)
        u.pulses.value = 0
    }

    function removeAll() {
        live = null
        for (const slot of slots) {
            slot.replacedS = -Infinity
            slot.mesh.visible = false
        }
    }

    /** Remove every route. The next plan sweeps out from its start. */
    function reset() {
        removeAll()
        newestS = -Infinity
    }

    /**
     * Draw a plan as it is at a time. Call it for each frame.
     *
     * A plan that isNewRoute from the one before it sweeps out from its start in SWEEP_S while the other fades; any
     * other replaces it in place. A new route less than SWEEP_S after another starts at the length already shown,
     * and is whole when the sweep of the first would have ended. Every route is removed at once when solidLength is
     * null or the strip is empty.
     * @param {object} route
     * @param {{x: number, y: number}[]} route.points The plan, metres, in a frame fixed to the floor. Changes of
     *   route and the places of the pulses are taken from it.
     * @param {{positions: Float32Array, along: Float32Array, point: Uint32Array}} route.strip From buildStrip,
     *   `along` measured on `points`. The same object means the same plan and `remembered`.
     * @param {ArrayLike<boolean>} [route.remembered] For each point buildStrip was given, whether its floor is
     *   remembered and not seen; seen everywhere when absent.
     * @param {string} route.plannerState With planIncomplete and clearLength, as solidLength takes them. Pulses
     *   run while it is 'following'.
     * @param {boolean} [route.planIncomplete]
     * @param {number} route.clearLength Metres.
     * @param {boolean} [route.still] Draw without pulses, sweep or fade.
     * @param {number} seconds Animation clock, never going back.
     */
    function update(route, seconds) {
        const solidM = route.strip.along.length > 0 ? solidLength(route) : null
        if (solidM === null) {
            removeAll()
            return
        }
        if (live?.strip !== route.strip) accept(route, seconds)
        for (const slot of slots) {
            if (slot === live) showLive(route, solidM, seconds)
            else showReplaced(slot, route.still, seconds)
        }
    }

    /**
     * Set the colours.
     * @param {{plan: string, text: string}} colors CSS colours of the path and of the dashes on remembered floor.
     */
    function setColors({ plan, text }) {
        planColor.set(plan)
        dashColor.set(text)
    }

    /** Free the buffers and the shaders. */
    function dispose() {
        for (const slot of slots) slot.dispose()
    }

    return {
        object,
        update,
        reset,
        setColors,
        dispose,
        get drawing() {
            return slots.some((slot) => slot.mesh.visible)
        },
    }
}
