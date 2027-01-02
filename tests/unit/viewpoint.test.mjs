// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VIEWPOINTS, createViewpoint } from '../../src/js/viewpoint.js'

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const ROBOT = { x: 2, y: 1, yaw: Math.PI / 2, floorZ: -0.5 }

function placed(name, robot = ROBOT) {
    const viewpoint = createViewpoint()
    viewpoint.choose(name)
    viewpoint.follow(robot, 0.016)
    return viewpoint
}

test('chase looks at the floor ahead from behind and above the robot', () => {
    const { eye, target } = placed('chase')
    assert.ok(target[1] > 1 && eye[1] < 1)
    assert.ok(eye[2] > 1)
    near(target[0], 2)
})

test('above looks nearly straight down', () => {
    const { eye, target } = placed('above')
    assert.ok(eye[2] - target[2] > 3 * Math.hypot(eye[0] - target[0], eye[1] - target[1]))
})

test('close-up is the nearest', () => {
    const distance = ({ eye, target }) => Math.hypot(...eye.map((v, i) => v - target[i]))
    assert.ok(distance(placed('close')) < distance(placed('chase')))
    assert.deepEqual(Object.keys(VIEWPOINTS), ['chase', 'above', 'close'])
})

test('it follows the robot smoothly after the first placing', () => {
    const viewpoint = placed('chase')
    const before = viewpoint.target[0]
    viewpoint.follow({ ...ROBOT, x: 3 }, 0.1)
    assert.ok(viewpoint.target[0] > before && viewpoint.target[0] < before + 0.5)
    for (let i = 0; i < 100; i++) viewpoint.follow({ ...ROBOT, x: 3 }, 0.1)
    near(viewpoint.target[0], before + 1, 1e-3)
})

test('it turns the short way round with the robot', () => {
    const viewpoint = placed('chase', { ...ROBOT, yaw: Math.PI - 0.1 })
    const { eye } = viewpoint
    viewpoint.follow({ ...ROBOT, yaw: -Math.PI + 0.1 }, 0.05)
    assert.ok(Math.hypot(...viewpoint.eye.map((v, i) => v - eye[i])) < 0.5)
})

test('orbiting turns it, stays above the floor, and choosing a viewpoint resets it', () => {
    const viewpoint = placed('chase')
    const { eye } = viewpoint
    const settle = () => { for (let i = 0; i < 200; i++) viewpoint.follow(ROBOT, 0.1) }
    viewpoint.orbit(200, -5000)
    viewpoint.zoom(100)
    settle()
    assert.ok(viewpoint.eye[2] > viewpoint.target[2])
    assert.ok(Math.hypot(...viewpoint.eye.map((v, i) => v - eye[i])) > 5)
    viewpoint.choose('chase')
    settle()
    viewpoint.eye.forEach((v, i) => near(v, eye[i], 1e-3))
})

test('zooming stays within its limits', () => {
    const viewpoint = placed('chase')
    const distance = () => Math.hypot(...viewpoint.eye.map((v, i) => v - viewpoint.target[i]))
    viewpoint.zoom(1e-6)
    for (let i = 0; i < 200; i++) viewpoint.follow(ROBOT, 0.1)
    assert.ok(distance() >= 1)
    viewpoint.zoom(1e6)
    for (let i = 0; i < 200; i++) viewpoint.follow(ROBOT, 0.1)
    assert.ok(distance() <= 40)
})

test('snap places it at once', () => {
    const viewpoint = placed('chase')
    viewpoint.snap()
    viewpoint.follow({ ...ROBOT, x: 50 }, 0.016)
    near(viewpoint.target[0], 50)
})
