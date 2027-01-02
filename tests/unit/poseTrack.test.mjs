// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyPose, composePoses, createPoseTrack, headingOf, invertPose, isFixedFrame } from '../../src/js/poseTrack.js'

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const turned = (yaw) => [0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)]
const pose = (x, y = 0, yaw = 0) => ({ p: [x, y, 0], q: turned(yaw) })

test('no pose before the first sample or without one', () => {
    const track = createPoseTrack()
    assert.equal(track.at(1000), null)
    track.push(1000, pose(1))
    assert.equal(track.at(999), null)
    assert.deepEqual(track.at(1000), { ...pose(1), pastMs: 0 })
})

test('position and heading are interpolated between two samples', () => {
    const track = createPoseTrack()
    track.push(1000, pose(0, 0, 0))
    track.push(1200, pose(0.4, 0.2, 1))
    const at = track.at(1050)
    near(at.p[0], 0.1)
    near(at.p[1], 0.05)
    near(headingOf(at.q), 0.25)
    assert.equal(at.pastMs, 0)
})

test('the heading takes the short way across half a turn', () => {
    const track = createPoseTrack()
    track.push(1000, pose(0, 0, Math.PI - 0.1))
    track.push(1100, pose(0, 0, -Math.PI + 0.1))
    near(Math.abs(headingOf(track.at(1050).q)), Math.PI, 1e-6)
})

test('past the newest sample the last speed carries on for 100 ms, then the pose holds', () => {
    const track = createPoseTrack()
    track.push(1000, pose(0))
    track.push(1100, pose(0.1, 0, 0.1))
    near(track.at(1150).p[0], 0.15)
    near(headingOf(track.at(1150).q), 0.15)
    near(track.at(1200).p[0], 0.2)
    near(track.at(1201).p[0], 0.2)
    near(track.at(1900).p[0], 0.2)
    near(headingOf(track.at(1900).q), 0.2)
    assert.equal(track.at(1900).pastMs, 800)
})

test('one sample alone is held without moving', () => {
    const track = createPoseTrack()
    track.push(1000, pose(3))
    near(track.at(1080).p[0], 3)
})

test('a gap between samples is interpolated once the next one arrives', () => {
    const track = createPoseTrack()
    track.push(1000, pose(0))
    track.push(1100, pose(0.1))
    near(track.at(1400).p[0], 0.2)
    track.push(1500, pose(0.5))
    near(track.at(1400).p[0], 0.4)
})

test('a jump of more than 1 m is neither interpolated nor carried on', () => {
    const track = createPoseTrack()
    track.push(1000, pose(0))
    track.push(1100, pose(5))
    near(track.at(1090).p[0], 0)
    near(track.at(1150).p[0], 5)
})

test('a sample with the stamp of an earlier one replaces it', () => {
    const track = createPoseTrack()
    track.push(1000, pose(1))
    track.push(1000, pose(2))
    near(track.at(1000).p[0], 2)
    assert.equal(track.entries.length, 1)
})

test('composing with the inverse gives no movement', () => {
    const a = { p: [1, 2, 3], q: turned(0.7) }
    const none = composePoses(invertPose(a), a)
    none.p.forEach((v) => near(v, 0))
    near(headingOf(none.q), 0)
    const moved = applyPose({ p: [1, 0, 0], q: turned(Math.PI / 2) }, 1, 0, 0.5)
    near(moved[0], 1)
    near(moved[1], 1)
    near(moved[2], 0.5)
})

test('frames that move with the robot are not fixed', () => {
    assert.equal(isFixedFrame('odom'), true)
    assert.equal(isFixedFrame('map'), true)
    assert.equal(isFixedFrame('base_footprint'), false)
    assert.equal(isFixedFrame('base_link'), false)
    assert.equal(isFixedFrame(null), false)
})
