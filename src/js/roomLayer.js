// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'
import { ROOM_CAPACITY } from './roomMap.js'

const POINT_M = 0.017
const LEAST_PIXELS = 1.3
/** People whose surroundings are left empty. */
const MOST_PEOPLE = 255
/** Changed points at most this far apart are uploaded together. */
const UPLOAD_GAP = 4096
const MOST_UPLOADS = 64

const VERTEX_SHADER = `
    uniform float viewportHeight;
    uniform float floorZ;
    uniform vec3 unseen;
    /** x, y and radius of each person. */
    uniform highp sampler2D people;
    uniform int peopleCount;
    in vec4 tint;
    out vec3 vColor;

    const vec4 OUTSIDE = vec4(0.0, 0.0, 2.0, 1.0);

    bool besidePerson() {
        for (int i = 0; i < peopleCount; i++) {
            vec3 circle = texelFetch(people, ivec2(i, 0), 0).xyz;
            if (distance(position.xy, circle.xy) < circle.z) return true;
        }
        return false;
    }

    void main() {
        float metres = distance(position, cameraPosition);
        float height = position.z - floorZ;
        float near = smoothstep(1.0, 3.4, metres);
        float far = pow(clamp(1.0 - metres / 17.0, 0.0, 1.0), 0.7);
        gl_Position = OUTSIDE;
        gl_PointSize = 1.0;
        if (far <= 0.0 || near < 0.08 || (height > 0.1 && besidePerson())) return;

        // Drawn farther along the line of sight than it is, behind the scan and the marks on the floor
        float behind = height > 0.1 ? 0.03 : 0.2;
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        vec4 sunk = projectionMatrix * vec4(seen.xyz * (1.0 + behind / metres), 1.0);
        gl_Position = projectionMatrix * seen;
        gl_Position.z = sunk.z / sunk.w * gl_Position.w;
        float pixels = POINT_M * projectionMatrix[1][1] * viewportHeight * 0.5 / gl_Position.w;
        gl_PointSize = max(1.2, max(pixels, ${LEAST_PIXELS.toFixed(1)}) * near);

        float bright = 0.35 + 0.65 * clamp(tint.a * 255.0 / 90.0, 0.0, 1.0);
        float above = mix(0.45, 1.0, smoothstep(0.02, 0.10, height));
        vec3 light = pow(tint.rgb, vec3(2.2)) * vec3(1.155, 0.9975, 1.113) + unseen * 0.22;
        vColor = light * bright * far * above * (0.35 + 0.65 * near);
    }
`.replace('POINT_M', POINT_M.toFixed(3))

const FRAGMENT_SHADER = `
    in vec3 vColor;
    out vec4 pc_fragColor;

    void main() {
        if (length(gl_PointCoord - 0.5) > 0.5) discard;
        pc_fragColor = linearToOutputTexel(vec4(vColor, 1.0));
    }
`

/**
 * The room as opaque points, dimmer when not reflective, near the eye, far from it and on the floor.
 * @param {{capacity?: number}} [options] Points it can hold.
 * @returns {object}
 *   `object` is the THREE.Points to add to a scene in the grid's frame.
 *   `update({first, count, positions, colors, total})` takes the worker's `room` message: the points of the first `total`
 *   slots are drawn, but none at NOWHERE_M. The points stay where they are when positions is null. `clear()` removes
 *   every point. `count` is the number of slots held.
 *   `place({floorZ, share, people})` sets the height of the floor, metres; the share of the points to draw, 1 or 0.5;
 *   and the circles `{x, y, radius}` in which nothing above the floor is drawn, metres, of which the first MOST_PEOPLE
 *   are taken. `setColor(color)` takes the CSS colour of points the camera has not seen.
 */
export function createRoomLayer({ capacity = ROOM_CAPACITY } = {}) {
    const geometry = new THREE.BufferGeometry()
    const circles = new THREE.DataTexture(new Float32Array(MOST_PEOPLE * 4), MOST_PEOPLE, 1, THREE.RGBAFormat, THREE.FloatType)
    const uniforms = {
        viewportHeight: { value: 1 },
        floorZ: { value: 0 },
        unseen: { value: new THREE.Color() },
        people: { value: circles },
        peopleCount: { value: 0 },
    }
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER, glslVersion: THREE.GLSL3 })
    const object = new THREE.Points(geometry, material)
    const viewport = new THREE.Vector4()
    object.frustumCulled = false
    object.visible = false
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1)
    let total = 0
    let share = 1
    let evenSlots = null
    /** Slots changed in each attribute and not uploaded yet, as ranges `[first, end]`. */
    const changed = { position: [], tint: [] }

    function forgetChanged() {
        changed.position = []
        changed.tint = []
    }

    object.onBeforeRender = (renderer) => {
        // The attributes are uploaded by now
        forgetChanged()
        renderer.getCurrentViewport(viewport)
        uniforms.viewportHeight.value = viewport.w
        material.uniformsNeedUpdate = true
    }

    function allocate() {
        for (const [name, array, itemSize, normalized] of [
            ['position', new Float32Array(capacity * 3), 3, false],
            ['tint', new Uint8Array(capacity * 4), 4, true],
        ]) {
            geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize, normalized).setUsage(THREE.DynamicDrawUsage))
        }
    }

    function fitRange() {
        if (share < 1 && !evenSlots) {
            evenSlots = new THREE.BufferAttribute(Uint32Array.from({ length: Math.ceil(capacity / 2) }, (_, i) => i * 2), 1)
        }
        geometry.setIndex(share < 1 ? evenSlots : null)
        geometry.setDrawRange(0, share < 1 ? Math.ceil(total / 2) : total)
    }

    /** Ranges of slots as at most MOST_UPLOADS, in order. */
    function mergeRanges(ranges) {
        const merged = []
        for (const [first, end] of ranges.sort((a, b) => a[0] - b[0])) {
            const last = merged.at(-1)
            if (last && first - last[1] <= UPLOAD_GAP) last[1] = Math.max(last[1], end)
            else merged.push([first, end])
        }
        return merged.length <= MOST_UPLOADS ? merged : [[merged[0][0], merged.at(-1)[1]]]
    }

    function upload() {
        for (const name of ['position', 'tint']) {
            if (changed[name].length === 0) continue
            const attribute = geometry.attributes[name]
            changed[name] = mergeRanges(changed[name])
            attribute.clearUpdateRanges()
            for (const [first, end] of changed[name]) attribute.addUpdateRange(first * attribute.itemSize, (end - first) * attribute.itemSize)
            attribute.needsUpdate = true
        }
    }

    return {
        object,
        get count() {
            return total
        },
        update({ first, count, positions, colors, total: next }) {
            if (!geometry.attributes.position) allocate()
            const { position, tint } = geometry.attributes
            if (positions) {
                position.array.set(positions, first * 3)
                changed.position.push([first, first + count])
            }
            tint.array.set(colors, first * 4)
            changed.tint.push([first, first + count])
            total = next
        },
        clear() {
            total = 0
            forgetChanged()
        },
        place({ floorZ, share: nextShare, people }) {
            share = nextShare
            uniforms.floorZ.value = floorZ
            const shown = people.slice(0, MOST_PEOPLE)
            shown.forEach(({ x, y, radius }, k) => circles.image.data.set([x, y, radius], k * 4))
            circles.needsUpdate = shown.length > 0
            uniforms.peopleCount.value = shown.length
            fitRange()
            upload()
        },
        setColor(color) {
            uniforms.unseen.value.set(color)
        },
    }
}
