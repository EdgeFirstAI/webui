// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'

const MAX_PIXEL_RATIO = 2

/** The pixel ratio to render at: the screen's, at most 2. */
export function cappedPixelRatio(ratio) {
    return Math.min(ratio || 1, MAX_PIXEL_RATIO)
}

/** The capacity that holds `count` points: unchanged when it fits, else at least doubled. */
export function grownCapacity(capacity, count) {
    return count <= capacity ? capacity : Math.max(count, capacity * 2)
}

const VERTEX_SHADER = `
    uniform float metres;
    uniform float minPixels;
    uniform float pixelRatio;
    uniform float viewportHeight;
    uniform float maxDiameter;

    in vec3 color;
    in float shown;

    out vec3 vColor;
    out float vDiameter;

    void main() {
        if (shown < 0.5) {
            // Outside the clip volume
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            gl_PointSize = 1.0;
            return;
        }
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        float pixelsPerMetre = abs(projectionMatrix[1][1]) * viewportHeight * 0.5 / gl_Position.w;
        vDiameter = min(max(metres * pixelsPerMetre, minPixels * pixelRatio), maxDiameter);
        // One extra pixel for the smoothed edge
        gl_PointSize = vDiameter + 1.0;
    }
`

const FRAGMENT_SHADER = `
    in vec3 vColor;
    in float vDiameter;

    out vec4 pc_fragColor;

    void main() {
        float radius = length(gl_PointCoord - 0.5) * (vDiameter + 1.0);
        float coverage = clamp(vDiameter * 0.5 - radius + 0.5, 0.0, 1.0);
        if (coverage <= 0.0) discard;
        pc_fragColor = linearToOutputTexel(vec4(vColor, coverage));
    }
`

function createMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: {
            metres: { value: 0.05 },
            minPixels: { value: 2 },
            pixelRatio: { value: 1 },
            viewportHeight: { value: 1 },
            maxDiameter: { value: 0 },
        },
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        glslVersion: THREE.GLSL3,
        // The coverage in alpha selects samples; the canvas keeps its own alpha.
        alphaToCoverage: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.ZeroFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
    })
}

/**
 * Round points sized by distance, in buffers that are allocated once and
 * updated in place.
 *
 * `object` is the THREE.Points to add to a scene. It is not frustum culled.
 *
 * @param {object} options
 * @param {number} options.capacity points the buffers hold before they grow
 */
export function createPointLayer({ capacity }) {
    const geometry = new THREE.BufferGeometry()
    const material = createMaterial()
    const object = new THREE.Points(geometry, material)
    const viewport = new THREE.Vector4()
    object.frustumCulled = false

    function allocate(size) {
        capacity = size
        const add = (name, array, itemSize) => {
            const attribute = new THREE.BufferAttribute(array, itemSize)
            attribute.setUsage(THREE.DynamicDrawUsage)
            geometry.setAttribute(name, attribute)
        }
        add('position', new Float32Array(size * 3), 3)
        add('color', new Float32Array(size * 3), 3)
        add('shown', new Uint8Array(size), 1)
    }

    allocate(capacity)
    geometry.setDrawRange(0, 0)
    // Fixed bounds, read only when the renderer sorts objects
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1)

    function readLimits(gl) {
        material.uniforms.maxDiameter.value = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] - 1
        if (gl.getParameter(gl.SAMPLES) === 0) {
            // Without samples the coverage in alpha weighs the colour
            material.alphaToCoverage = false
            material.blendSrc = THREE.SrcAlphaFactor
            material.blendDst = THREE.OneMinusSrcAlphaFactor
        }
    }

    object.onBeforeRender = (renderer) => {
        if (!material.uniforms.maxDiameter.value) readLimits(renderer.getContext())
        renderer.getCurrentViewport(viewport)
        material.uniforms.viewportHeight.value = viewport.w
        material.uniforms.pixelRatio.value = renderer.getPixelRatio()
        material.uniformsNeedUpdate = true
    }

    function upload(attribute, count) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, count * attribute.itemSize)
        attribute.needsUpdate = true
    }

    /**
     * Replace the points. The arrays are copied and may be longer than
     * `count` needs. A point with a non-finite position is not drawn.
     * @param {object} points
     * @param {Float32Array} points.positions x, y, z of each point, metres
     * @param {Float32Array} points.colors r, g, b of each point in [0, 1], linear light
     * @param {Uint8Array} [points.visible] 0 hides a point; every point is visible without it
     * @param {number} points.count
     */
    function update({ positions, colors, visible, count }) {
        if (count > capacity) {
            geometry.dispose()
            allocate(grownCapacity(capacity, count))
        }
        geometry.setDrawRange(0, count)
        if (count === 0) return

        const { position, color, shown } = geometry.attributes
        position.array.set(positions.subarray(0, count * 3))
        color.array.set(colors.subarray(0, count * 3))
        for (let i = 0; i < count; i++) {
            const finite = Number.isFinite(positions[i * 3])
                && Number.isFinite(positions[i * 3 + 1])
                && Number.isFinite(positions[i * 3 + 2])
            shown.array[i] = finite && (!visible || visible[i]) ? 1 : 0
        }
        for (const attribute of [position, color, shown]) upload(attribute, count)
    }

    /**
     * Set the diameter of the points.
     * @param {object} size
     * @param {number} size.metres diameter in the scene
     * @param {number} size.minPixels smallest diameter on screen, in the renderer's size units
     */
    function setSize({ metres, minPixels }) {
        material.uniforms.metres.value = metres
        material.uniforms.minPixels.value = minPixels
    }

    /** Free the buffers and the shader. */
    function dispose() {
        geometry.dispose()
        material.dispose()
    }

    return { object, update, setSize, dispose }
}
