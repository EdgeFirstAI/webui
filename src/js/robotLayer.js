// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'
import { createPointLayer } from './pointLayer.js'

const PLATE_M = 0.04
const MAST_M = 0.03
const MODULE_M = [0.1, 0.16, 0.12]
const HEIGHT_STEP_M = 0.04
const EDGE_STEP_M = 0.006
const EDGE_SIZE = { metres: 0.006, minPixels: 1.6 }
const MODEL_EDGE_SIZE = { metres: 0.0024, minPixels: 1.5 }
const VERTEX_FLOATS = 4
/** Tones of a part: the body, the sensor module and dark parts. */
const BODY = 0
const MODULE = 1

const VERTEX_SHADER = `
    in float tone;
    out vec3 seenAt;
    flat out float vTone;

    void main() {
        vec4 at = modelViewMatrix * vec4(position, 1.0);
        seenAt = at.xyz;
        vTone = tone;
        gl_Position = projectionMatrix * at;
    }
`

const FRAGMENT_SHADER = `
    uniform vec3 body;
    uniform vec3 module_;
    uniform vec3 edge;
    in vec3 seenAt;
    flat in float vTone;
    out vec4 pc_fragColor;

    void main() {
        vec3 toEye = normalize(-seenAt);
        vec3 normal = normalize(cross(dFdx(seenAt), dFdy(seenAt)));
        float facing = abs(dot(normal, toEye));
        vec3 up = normalize((viewMatrix * vec4(-0.3, 0.4, 0.85, 0.0)).xyz);
        float lit = 0.35 + 0.65 * abs(dot(normal, up));
        vec3 tint = vTone > 1.5 ? body * 0.15 : vTone > 0.5 ? module_ * 0.15 : body * 0.55;
        pc_fragColor = linearToOutputTexel(vec4(tint * lit + edge * 1.5 * pow(1.0 - facing, 2.6), 1.0));
    }
`

/** The corners of a box and the pairs of them its edges join. */
function boxEdges(box) {
    const corners = []
    for (let i = 0; i < 8; i++) {
        corners.push([i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z])
    }
    const pairs = []
    for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) pairs.push([corners[i], corners[i | bit]])
    return pairs
}

function dotsAlong(pairs, tone) {
    const out = []
    for (const [a, b] of pairs) {
        const steps = Math.max(1, Math.round(Math.hypot(...a.map((v, i) => b[i] - v)) / EDGE_STEP_M))
        for (let s = 0; s <= steps; s++) out.push(...a.map((v, i) => v + ((b[i] - v) * s) / steps), tone)
    }
    return out
}

/**
 * The parts of a plain marker, laid out as readRobotModel's: a plate as large as the footprint with an arrow
 * toward the front, and the module on a mast.
 * @param {{widthM: number, heightM: number}} size The footprint's width and the module's height above the floor.
 * @returns {{vertices: Float32Array, indices: Uint32Array, edges: Float32Array}[]} Metres from the floor under the
 *   module, x forward.
 */
export function markerParts({ widthM, heightM }) {
    const half = widthM / 2
    const [mx, my, mz] = MODULE_M
    const top = Math.max(heightM, PLATE_M + mz)
    const boxes = [
        [BODY, new THREE.Box3(new THREE.Vector3(-half, -half, 0), new THREE.Vector3(half, half, PLATE_M))],
        [MODULE, new THREE.Box3(new THREE.Vector3(-mx / 2, -my / 2, top - mz / 2), new THREE.Vector3(mx / 2, my / 2, top + mz / 2))],
        [BODY, new THREE.Box3(new THREE.Vector3(-MAST_M / 2, -MAST_M / 2, PLATE_M), new THREE.Vector3(MAST_M / 2, MAST_M / 2, top - mz / 2))],
    ]
    const parts = boxes.map(([tone, box]) => {
        const size = box.getSize(new THREE.Vector3())
        const centre = box.getCenter(new THREE.Vector3())
        const geometry = new THREE.BoxGeometry(size.x, size.y, size.z).translate(centre.x, centre.y, centre.z)
        const { array, count } = geometry.attributes.position
        const vertices = new Float32Array(count * VERTEX_FLOATS)
        for (let i = 0; i < count; i++) vertices.set([array[i * 3], array[i * 3 + 1], array[i * 3 + 2], tone], i * VERTEX_FLOATS)
        const part = { vertices, indices: new Uint32Array(geometry.index.array), edges: new Float32Array(dotsAlong(boxEdges(box), tone)) }
        geometry.dispose()
        return part
    })
    const z = PLATE_M + 0.002
    const [tip, left, notch, right] = [[half * 0.85, 0, z], [half * 0.1, half * 0.55, z], [half * 0.32, 0, z], [half * 0.1, -half * 0.55, z]]
    const arrow = [[tip, left], [left, notch], [notch, right], [right, tip]]
    parts.push({
        vertices: new Float32Array([tip, left, notch, right].flatMap((p) => [...p, MODULE])),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        edges: new Float32Array(dotsAlong(arrow, MODULE)),
    })
    return parts
}

/**
 * The robot, as a plain marker or a model.
 *
 * `object` is the THREE.Object3D to add to a scene in the grid's frame.
 */
export function createRobotLayer() {
    const object = new THREE.Group()
    object.visible = false
    const uniforms = { body: { value: new THREE.Color() }, module_: { value: new THREE.Color() }, edge: { value: new THREE.Color() } }
    const material = new THREE.ShaderMaterial({
        uniforms, vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER, glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
    })
    let model = null
    let built = null
    let drawn = []

    function clear() {
        for (const { item, dispose } of drawn) {
            object.remove(item)
            dispose()
        }
        drawn = []
    }

    function add(item, dispose, place) {
        item.position.set(...place.offset)
        item.rotation.z = place.yaw
        item.frustumCulled = false
        object.add(item)
        drawn.push({ item, dispose })
    }

    function addPart({ vertices, indices, edges }, place, edgeSize) {
        const geometry = new THREE.BufferGeometry()
        const packed = new THREE.InterleavedBuffer(vertices, VERTEX_FLOATS)
        geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(packed, 3, 0))
        geometry.setAttribute('tone', new THREE.InterleavedBufferAttribute(packed, 1, 3))
        geometry.setIndex(new THREE.BufferAttribute(indices, 1))
        add(new THREE.Mesh(geometry, material), () => geometry.dispose(), place)

        const count = edges.length / VERTEX_FLOATS
        if (count === 0) return
        const positions = new Float32Array(count * 3)
        const colors = new Float32Array(count * 3)
        for (let i = 0; i < count; i++) {
            const [x, y, z, tone] = edges.subarray(i * VERTEX_FLOATS)
            positions.set([x, y, z], i * 3)
            const color = tone === MODULE ? uniforms.module_.value : uniforms.edge.value
            color.toArray(colors, i * 3)
        }
        const layer = createPointLayer({ capacity: count, added: true })
        layer.setSize(edgeSize)
        layer.update({ positions, colors, count })
        add(layer.object, layer.dispose, place)
    }

    function build(size) {
        clear()
        const place = model ?? { offset: [0, 0, 0], yaw: 0 }
        for (const part of model?.parts ?? markerParts(size)) addPart(part, place, model ? MODEL_EDGE_SIZE : EDGE_SIZE)
    }

    return {
        object,
        /**
         * Place the robot.
         * @param {{x: number, y: number, yaw: number}|null} module Metres and radians in the grid's frame; null
         *   hides the robot.
         * @param {{floorZ: number, widthM: number, heightM: number}} size Height of the floor in the grid's frame,
         *   the footprint's width and the module's height above the floor, metres.
         */
        update(module, { floorZ, widthM, heightM }) {
            object.visible = module !== null
            if (!module) return
            const fits = built && (model || (built.widthM === widthM && Math.abs(built.heightM - heightM) < HEIGHT_STEP_M))
            if (!fits) {
                build({ widthM, heightM })
                built = { widthM, heightM }
            }
            object.position.set(module.x, module.y, floorZ)
            object.rotation.z = module.yaw
        },
        /** Draw a model from readRobotModel in place of the marker; null goes back to the marker. */
        setModel(next) {
            model = next
            built = null
        },
        /** Set the CSS colours of the body, the sensor module and the edges. */
        setColors({ body, module, edge }) {
            uniforms.body.value.set(body)
            uniforms.module_.value.set(module)
            uniforms.edge.value.set(edge)
            built = null
        },
        dispose() {
            clear()
            material.dispose()
        },
    }
}
