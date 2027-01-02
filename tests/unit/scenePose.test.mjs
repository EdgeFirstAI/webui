// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moduleAt } from '../../src/js/scenePose.js'
import { createTfTracks } from '../../src/js/tfTracks.js'

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const turn = (yaw) => ({ x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) })

function tracks(frame = 'odom') {
    const out = createTfTracks()
    out.push(frame, 'base_link', 1000, { x: 1, y: 0, z: 1.5 }, turn(0))
    out.push(frame, 'base_link', 1100, { x: 1.2, y: 0, z: 1.5 }, turn(0.2))
    return out
}

const view = (module, { frameId = 'odom', modulePoseMs = 1000 } = {}) => ({ grid: { header: { frameId } }, module, modulePoseMs })

test('the module moves on from its place at the grid as the transforms do', () => {
    const at = moduleAt(view({ x: 1, y: 0, yaw: 0 }), 1050, tracks(), 'base_link')
    near(at.x, 1.1)
    near(at.yaw, 0.1)
})

test('at the stamp of the grid it is the published pose', () => {
    const at = moduleAt(view({ x: 1.05, y: 0.02, yaw: 0.01 }), 1000, tracks(), 'base_link')
    near(at.x, 1.05)
    near(at.y, 0.02)
    near(at.yaw, 0.01)
})

test('without a published pose it is where the transforms have it', () => {
    const at = moduleAt(view({ x: 1, y: 0, yaw: 0 }, { modulePoseMs: null }), 1050, tracks(), 'base_link')
    near(at.x, 1.1)
    near(at.y, 0)
    near(at.yaw, 0.1)
})

test('in a frame that moves with the robot, or without transforms, it stays as published', () => {
    const module = { x: 0, y: 0, yaw: 0 }
    assert.equal(moduleAt(view(module, { frameId: 'base_footprint' }), 1050, tracks('base_footprint'), 'base_link'), module)
    assert.equal(moduleAt(view(module), 1050, createTfTracks(), 'base_link'), module)
    assert.equal(moduleAt(view(null), 1050, tracks(), 'base_link'), null)
    assert.equal(moduleAt({ grid: null, module: null, modulePoseMs: null }, 1050, tracks(), 'base_link'), null)
})
