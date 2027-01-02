// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as THREE from './three.js'

const LEVELS = 6
const GLOW_GAIN = 0.085
const EXPOSURE = 0.9
const VIGNETTE = 0.8
const BRIGHTEST = 12
const SAMPLES = 4

const VERTEX_SHADER = `
    out vec2 place;

    void main() {
        place = position.xy * 0.5 + 0.5;
        gl_Position = vec4(position.xy, 0.0, 1.0);
    }
`

const SHRINK_SHADER = `
    uniform sampler2D source;
    uniform vec2 texel;
    in vec2 place;
    out vec4 pc_fragColor;

    vec3 at(float x, float y) {
        return min(texture(source, place + vec2(x, y) * texel).rgb, vec3(${BRIGHTEST.toFixed(1)}));
    }

    void main() {
        pc_fragColor = vec4((at(-0.75, -0.75) + at(0.75, -0.75) + at(-0.75, 0.75) + at(0.75, 0.75)) * 0.25, 1.0);
    }
`

const SPREAD_SHADER = `
    uniform sampler2D source;
    uniform vec2 texel;
    in vec2 place;
    out vec4 pc_fragColor;

    void main() {
        vec3 sum = vec3(0.0);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                float weight = float((2 - abs(x)) * (2 - abs(y))) / 16.0;
                sum += weight * texture(source, place + vec2(x, y) * texel).rgb;
            }
        }
        pc_fragColor = vec4(sum, 1.0);
    }
`

const FINISH_SHADER = `
    uniform sampler2D source;
    uniform sampler2D glow;
    uniform float glowGain;
    in vec2 place;
    out vec4 pc_fragColor;

    // Film-like response: a soft toe and a shoulder that ends at white
    vec3 film(vec3 x) {
        return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    void main() {
        vec3 light = texture(source, place).rgb + glowGain * texture(glow, place).rgb;
        vec2 out_ = place - 0.5;
        light *= ${EXPOSURE.toFixed(2)} * (1.0 - ${VIGNETTE.toFixed(2)} * dot(out_, out_));
        pc_fragColor = sRGBTransferOETF(vec4(film(light), 1.0));
    }
`

function createStage(fragmentShader, uniforms, extra = {}) {
    return new THREE.ShaderMaterial({
        uniforms: Object.fromEntries(Object.entries(uniforms).map(([name, value]) => [name, { value }])),
        vertexShader: VERTEX_SHADER,
        fragmentShader,
        glslVersion: THREE.GLSL3,
        depthTest: false,
        depthWrite: false,
        ...extra,
    })
}

/**
 * Draws a scene in linear light, adds a glow around its bright parts and finishes it for the screen.
 * @param {THREE.WebGLRenderer} renderer Draws to its canvas, at its drawing buffer's size.
 * @returns {{render: function(THREE.Scene, THREE.Camera, {glow: boolean}): void, dispose: function(): void}}
 */
export function createGlowPass(renderer) {
    const deep = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')
    const type = deep ? THREE.HalfFloatType : THREE.UnsignedByteType
    const drawn = new THREE.WebGLRenderTarget(1, 1, { type, samples: SAMPLES })
    const levels = Array.from({ length: LEVELS }, () => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false }))
    const shrink = createStage(SHRINK_SHADER, { source: null, texel: new THREE.Vector2() })
    const spread = createStage(SPREAD_SHADER, { source: null, texel: new THREE.Vector2() }, {
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
    })
    const finish = createStage(FINISH_SHADER, { source: drawn.texture, glow: levels[0].texture, glowGain: 0 })
    const triangle = new THREE.BufferGeometry()
    triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const sheet = new THREE.Mesh(triangle, finish)
    sheet.frustumCulled = false
    const stage = new THREE.Scene()
    stage.add(sheet)
    const eye = new THREE.Camera()
    const size = new THREE.Vector2()

    function fit() {
        renderer.getDrawingBufferSize(size)
        if (drawn.width === size.x && drawn.height === size.y) return
        drawn.setSize(size.x, size.y)
        levels.forEach((level, i) => level.setSize(Math.max(1, size.x >> (i + 1)), Math.max(1, size.y >> (i + 1))))
    }

    function run(material, target) {
        sheet.material = material
        renderer.setRenderTarget(target)
        renderer.render(stage, eye)
    }

    function pass(material, from, to) {
        material.uniforms.source.value = from.texture
        material.uniforms.texel.value.set(1 / from.width, 1 / from.height)
        run(material, to)
    }

    return {
        render(scene, camera, { glow }) {
            fit()
            renderer.autoClear = true
            renderer.setRenderTarget(drawn)
            renderer.render(scene, camera)
            if (glow) {
                levels.forEach((level, i) => pass(shrink, levels[i - 1] ?? drawn, level))
                renderer.autoClear = false
                for (let i = LEVELS - 1; i > 0; i--) pass(spread, levels[i], levels[i - 1])
                renderer.autoClear = true
            }
            finish.uniforms.glowGain.value = glow ? GLOW_GAIN : 0
            run(finish, null)
        },
        dispose() {
            for (const item of [drawn, ...levels, shrink, spread, finish, triangle]) item.dispose()
        },
    }
}
