// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'
import { surfaceNormals } from './personSurface.js'
import { createPointLayer } from './pointLayer.js'

const RING_ABOVE_FLOOR_M = 0.02
const RING_WIDTH_M = 0.014
const RING_MARGIN_M = 0.12
const RING_GAIN = 1.2
/** How far behind its points a surface is drawn, metres. */
const BEHIND_POINTS_M = 0.012
const POINT_CAPACITY = 1024
const POINT_SIZE = { metres: 0.014, minPixels: 2.6 }
const POINT_GAIN = 1.7
const SEE_THROUGH = 0.6

const BODY_VERTEX_SHADER = `
    in vec3 slope;
    out vec3 seenAt;
    out vec3 vNormal;

    void main() {
        vec4 at = modelViewMatrix * vec4(position, 1.0);
        at.xyz *= 1.0 + ${BEHIND_POINTS_M.toFixed(3)} / length(at.xyz);
        seenAt = at.xyz;
        vNormal = normalMatrix * slope;
        gl_Position = projectionMatrix * at;
    }
`

const BODY_FRAGMENT_SHADER = `
    uniform vec3 color;
    uniform float opacity;
    in vec3 seenAt;
    in vec3 vNormal;
    out vec4 pc_fragColor;

    void main() {
        vec3 toEye = normalize(-seenAt);
        float size = length(vNormal);
        vec3 normal = size > 0.0 ? vNormal / size : toEye;
        if (dot(normal, toEye) < 0.0) normal = -normal;
        float facing = dot(normal, toEye);
        vec3 toLight = normalize((viewMatrix * vec4(0.25, 0.35, 0.9, 0.0)).xyz);
        float lit = 0.22 + 0.45 * facing + 0.33 * max(dot(normal, toLight), 0.0);
        float edge = pow(1.0 - facing, 3.0);
        vec3 light = color * (lit + 0.3 * edge);
        pc_fragColor = vec4(linearToOutputTexel(vec4(light, 1.0)).rgb * opacity, opacity);
    }
`

const RING_VERTEX_SHADER = `
    uniform float reach;
    out vec2 fromCentre;

    void main() {
        fromCentre = position.xy * reach;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(fromCentre, 0.0, 1.0);
    }
`

const RING_FRAGMENT_SHADER = `
    uniform vec3 color;
    uniform float radius;
    uniform float gain;
    in vec2 fromCentre;
    out vec4 pc_fragColor;

    float line(float offset, float width) { return exp(-pow(offset / width, 2.0)); }

    void main() {
        float offset = length(fromCentre) - radius;
        float share = line(offset, max(${RING_WIDTH_M.toFixed(3)}, fwidth(offset))) + 0.15 * line(offset, 0.045);
        if (share < 0.004) discard;
        vec3 light = linearToOutputTexel(vec4(color * gain, 1.0)).rgb;
        pc_fragColor = vec4(light, 1.0) * min(share, 1.0);
    }
`

const PREMULTIPLIED = {
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
}

/** The points of a scan by person: x, y and z of each point. */
function pointsByPerson({ positions, labels, count }, people) {
    const counts = new Array(people).fill(0)
    for (let i = 0; i < count; i++) if (labels[i] > 0 && labels[i] <= people) counts[labels[i] - 1]++
    const out = counts.map((n) => new Float32Array(n * 3))
    const filled = new Array(people).fill(0)
    for (let i = 0; i < count; i++) {
        const k = labels[i] - 1
        if (k < 0 || k >= people) continue
        out[k].set(positions.subarray(i * 3, i * 3 + 3), filled[k])
        filled[k] += 3
    }
    return out
}

/**
 * The people of a scan: a surface through each one's points, the points, and a ring on the floor at their radius.
 * Surfaces and points hide what is drawn after them and is farther away.
 * @param {object} options
 * @param {{surface: number, points: number, ring: number}} options.order Render order of each part; that of the ring is
 *   the order of a group.
 * @param {boolean} [options.overImage] Draw for a transparent canvas over an image, with see-through surfaces.
 * @returns {object}
 *   `object` is the THREE.Object3D to add to a scene, in the frame of the scan.
 *   `show(scan, found)` takes the `scan` {positions, labels, count} and the `{people, surfaces}` of scanWorker.js.
 *   `move(moved, {floorZ, rings})` places the people `{x, y}` metres from their place in the scan, on a floor at a
 *   height, with or without their rings.
 *   `setPointScale(scale)` is the size of a pixel of minimum point size, in the renderer's size units.
 *   `setColor(color)` takes a CSS colour. `clear()` removes everyone. `count` is the number of people.
 */
export function createPeopleLayer({ order, overImage = false }) {
    const object = new THREE.Object3D()
    const color = { value: new THREE.Color() }
    const pointColor = new THREE.Color()
    const slots = []
    let shown = []
    let pointScale = 1

    const bodyMaterial = new THREE.ShaderMaterial({
        uniforms: { color, opacity: { value: overImage ? SEE_THROUGH : 1 } },
        vertexShader: BODY_VERTEX_SHADER,
        fragmentShader: BODY_FRAGMENT_SHADER,
        glslVersion: THREE.GLSL3,
        side: THREE.DoubleSide,
        ...PREMULTIPLIED,
    })
    const ringSheet = new THREE.PlaneGeometry(2, 2)

    function createRing() {
        return new THREE.Mesh(ringSheet, new THREE.ShaderMaterial({
            uniforms: { color, radius: { value: 0 }, reach: { value: 0 }, gain: { value: overImage ? 1 : RING_GAIN } },
            vertexShader: RING_VERTEX_SHADER,
            fragmentShader: RING_FRAGMENT_SHADER,
            glslVersion: THREE.GLSL3,
            side: THREE.DoubleSide,
            depthWrite: false,
            ...PREMULTIPLIED,
        }))
    }

    function createSlot() {
        const surface = new THREE.Mesh(new THREE.BufferGeometry(), bodyMaterial)
        const points = createPointLayer({ capacity: POINT_CAPACITY, laid: true })
        const ring = createRing()
        const parts = new THREE.Object3D()
        for (const [name, part] of Object.entries({ surface, points: points.object })) {
            part.renderOrder = order[name]
            parts.add(part)
        }
        const ringGroup = new THREE.Group()
        ringGroup.renderOrder = order.ring
        ringGroup.add(ring)
        parts.add(ringGroup)
        for (const part of [surface, points.object, ring]) part.frustumCulled = false
        points.setSize({ ...POINT_SIZE, minPixels: POINT_SIZE.minPixels * pointScale })
        object.add(parts)
        return { parts, surface, points, ring, colors: new Float32Array(0), placed: null }
    }

    function setSurface({ surface }, found) {
        surface.visible = found !== undefined
        surface.geometry.dispose()
        surface.geometry = new THREE.BufferGeometry()
        if (!found) return
        surface.geometry.setAttribute('position', new THREE.BufferAttribute(found.positions, 3))
        surface.geometry.setAttribute('slope', new THREE.BufferAttribute(surfaceNormals(found), 3))
        surface.geometry.setIndex(new THREE.BufferAttribute(found.indices, 1))
    }

    function setPoints(slot, positions) {
        slot.placed = positions
        const count = positions.length / 3
        if (slot.colors.length < positions.length) {
            slot.colors = new Float32Array(positions.length)
            for (let i = 0; i < slot.colors.length; i += 3) pointColor.toArray(slot.colors, i)
        }
        slot.points.update({ positions, colors: slot.colors, count })
    }

    return {
        object,
        get count() {
            return shown.length
        },
        show(scan, { people, surfaces }) {
            shown = people
            while (slots.length < people.length) slots.push(createSlot())
            const points = pointsByPerson(scan, people.length)
            slots.forEach((slot, k) => {
                slot.parts.visible = k < people.length
                if (!slot.parts.visible) return
                setSurface(slot, surfaces.find(({ id }) => id === people[k].id))
                setPoints(slot, points[k])
            })
        },
        move(moved, { floorZ, rings }) {
            shown.forEach(({ x, y, radius }, k) => {
                const { parts, ring } = slots[k]
                parts.position.set(moved[k].x, moved[k].y, 0)
                ring.visible = rings && radius !== null
                if (!ring.visible) return
                ring.position.set(x, y, floorZ + RING_ABOVE_FLOOR_M)
                ring.material.uniforms.radius.value = radius
                ring.material.uniforms.reach.value = radius + RING_MARGIN_M
            })
        },
        setPointScale(scale) {
            if (scale === pointScale) return
            pointScale = scale
            for (const { points } of slots) points.setSize({ ...POINT_SIZE, minPixels: POINT_SIZE.minPixels * scale })
        },
        setColor(next) {
            color.value.set(next)
            pointColor.copy(color.value).multiplyScalar(overImage ? 1 : POINT_GAIN)
            for (const slot of slots) {
                slot.colors = new Float32Array(0)
                if (slot.placed) setPoints(slot, slot.placed)
            }
        },
        clear() {
            shown = []
            for (const { parts } of slots) parts.visible = false
        },
    }
}
