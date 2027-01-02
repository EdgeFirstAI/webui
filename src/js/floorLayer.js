// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'

const REACH_M = 9
const STALE_GAIN = 0.4
/** Radius of a dot, in cells. */
const DOT_RADIUS = 0.2

const VERTEX_SHADER = `
    uniform vec2 cellCount;
    out vec2 cell;
    out vec2 place;

    void main() {
        cell = uv * cellCount;
        vec4 at = modelMatrix * vec4(position, 1.0);
        place = at.xy;
        gl_Position = projectionMatrix * viewMatrix * at;
    }
`

const FRAGMENT_SHADER = `
    uniform highp usampler2D costs;
    uniform vec2 centre;
    uniform vec3 free;
    uniform vec3 occupied;
    uniform float gain;
    in vec2 cell;
    in vec2 place;
    out vec4 pc_fragColor;

    const float RADIUS = ${DOT_RADIUS.toFixed(2)};
    const float EVEN = 3.14159 * RADIUS * RADIUS;

    void main() {
        // A cost of -1 reads as 255
        uint cost = texelFetch(costs, min(ivec2(cell), textureSize(costs, 0) - 1), 0).r;
        if (cost > 127u) discard;
        float blur = 0.5 * (fwidth(cell.x) + fwidth(cell.y));
        float dot_ = 1.0 - smoothstep(RADIUS - blur, RADIUS + blur, length(fract(cell) - 0.5));
        // Dots blend into an even tint where they are too small to see
        dot_ = mix(dot_, EVEN, smoothstep(0.18, 0.45, blur));
        float near = clamp(1.0 - distance(place, centre) / ${REACH_M.toFixed(1)}, 0.0, 1.0);
        vec3 tint = cost >= 99u ? occupied * 0.7 : free * 1.25 * (1.0 - 0.5 * float(cost) / 99.0);
        pc_fragColor = linearToOutputTexel(vec4(tint * dot_ * near * gain, 1.0));
    }
`

/**
 * The floor of an occupancy grid: a dot on each free cell, dimmer with cost and with distance, and on each
 * occupied cell a dot of another colour. Unknown cells are left empty.
 *
 * `object` is the THREE.Mesh to add to a scene in the grid's frame.
 */
export function createFloorLayer() {
    const uniforms = {
        costs: { value: null },
        cellCount: { value: new THREE.Vector2() },
        centre: { value: new THREE.Vector2() },
        free: { value: new THREE.Color() },
        occupied: { value: new THREE.Color() },
        gain: { value: 1 },
    }
    const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        glslVersion: THREE.GLSL3,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
    })
    const geometry = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0)
    const object = new THREE.Mesh(geometry, material)
    object.frustumCulled = false
    object.visible = false
    let texture = null
    let shown = null

    function fill({ data, info: { width, height, resolution, origin: { position: p, orientation: q } } }) {
        if (texture?.image.width !== width || texture.image.height !== height) {
            texture?.dispose()
            texture = new THREE.DataTexture(new Uint8Array(width * height), width, height, THREE.RedIntegerFormat, THREE.UnsignedByteType)
            texture.internalFormat = 'R8UI'
            uniforms.costs.value = texture
            uniforms.cellCount.value.set(width, height)
        }
        texture.image.data.set(data)
        texture.needsUpdate = true
        object.position.set(p.x, p.y, p.z)
        object.quaternion.set(q.x, q.y, q.z, q.w)
        object.scale.set(width * resolution, height * resolution, 1)
    }

    return {
        object,
        /**
         * Show a grid.
         * @param {object|null} grid A decoded OccupancyGrid; the same object means the same content. null hides the floor.
         * @param {{centre: {x: number, y: number}, stale: boolean}} options The place the dots fade from, metres in
         *   the grid's frame, and whether the grid is out of date.
         */
        update(grid, { centre, stale }) {
            object.visible = grid !== null
            if (grid && grid !== shown) fill(grid)
            shown = grid
            uniforms.centre.value.set(centre.x, centre.y)
            uniforms.gain.value = stale ? STALE_GAIN : 1
        },
        /** Set the CSS colours of free and occupied cells. */
        setColors({ free, occupied }) {
            uniforms.free.value.set(free)
            uniforms.occupied.value.set(occupied)
        },
        dispose() {
            texture?.dispose()
            geometry.dispose()
            material.dispose()
        },
    }
}
