// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTfTracks } from '../../src/js/tfTracks.js'
import { headingOf } from '../../src/js/poseTrack.js'

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const turned = (yaw) => ({ x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) })
const at = (x, y = 0, z = 0) => ({ x, y, z })

function robotTracks() {
    const tracks = createTfTracks()
    tracks.setStatic('base_link', 'lidar', at(0.1, 0, 0.2), turned(0))
    tracks.push('odom', 'base_link', 1000, at(0, 0, 1), turned(0))
    tracks.push('odom', 'base_link', 1100, at(0.2, 0, 1), turned(0))
    return tracks
}

test('a pose is composed along the frames between two stamps', () => {
    const pose = robotTracks().poseAt('odom', 'lidar', 1050)
    near(pose.p[0], 0.2)
    near(pose.p[2], 1.2)
    assert.equal(pose.pastMs, 0)
})

test('the pose of a parent in its child is the inverse', () => {
    const tracks = createTfTracks()
    tracks.push('odom', 'base_link', 1000, at(1, 0, 0), turned(Math.PI / 2))
    const pose = tracks.poseAt('base_link', 'odom', 1000)
    near(pose.p[0], 0)
    near(pose.p[1], 1)
    near(headingOf(pose.q), -Math.PI / 2)
})

test('frames that are not connected have no pose, and a frame in itself does not move', () => {
    const tracks = robotTracks()
    assert.equal(tracks.poseAt('map', 'lidar', 1000), null)
    assert.deepEqual(tracks.poseAt('odom', 'odom', 1000).p, [0, 0, 0])
})

test('a transform stands for one second after its newest sample', () => {
    const tracks = robotTracks()
    assert.equal(tracks.poseAt('odom', 'lidar', 2100).pastMs, 1000)
    assert.equal(tracks.poseAt('odom', 'lidar', 2101), null)
})

test('posesSince gives each sample once', () => {
    const tracks = robotTracks()
    const first = tracks.posesSince('odom', 'lidar', 0)
    assert.deepEqual(first.poses.map((s) => s.stampMs), [1000, 1100])
    near(first.poses[1].p[0], 0.3)
    assert.deepEqual(Object.keys(first.poses[0]).sort(), ['p', 'q', 'stampMs'])
    assert.deepEqual(tracks.posesSince('odom', 'lidar', first.revision).poses, [])
    tracks.push('odom', 'base_link', 1200, at(0.4, 0, 1), turned(0))
    assert.deepEqual(tracks.posesSince('odom', 'lidar', first.revision).poses.map((s) => s.stampMs), [1200])
})

test('a sample on one transform is given again when the other of its stamp arrives', () => {
    const tracks = robotTracks()
    tracks.push('lidar', 'tip', 1100, at(0, 0, 0.5), turned(0))
    const { revision } = tracks.posesSince('odom', 'tip', 0)
    tracks.push('odom', 'base_link', 1200, at(0.4, 0, 1), turned(0))
    const early = tracks.posesSince('odom', 'tip', revision)
    near(early.poses[0].p[2], 1.7)
    tracks.push('lidar', 'tip', 1200, at(0, 0, 0.7), turned(0))
    const late = tracks.posesSince('odom', 'tip', early.revision)
    assert.deepEqual(late.poses.map((s) => s.stampMs), [1200])
    near(late.poses[0].p[2], 1.9)
})

test('samples of a transform outside the path are not given', () => {
    const tracks = robotTracks()
    const { revision } = tracks.posesSince('odom', 'lidar', 0)
    tracks.push('base_link', 'base_footprint', 1150, at(0, 0, -1), turned(0))
    assert.deepEqual(tracks.posesSince('odom', 'lidar', revision).poses, [])
})

test('a static transform that is new or changes gives every sample again, and a repeated one does not', () => {
    const tracks = createTfTracks()
    tracks.push('odom', 'base_link', 1000, at(0, 0, 1), turned(0))
    tracks.push('odom', 'base_link', 1100, at(0.2, 0, 1), turned(0))
    let { revision, poses } = tracks.posesSince('odom', 'lidar', 0)
    assert.deepEqual(poses, [])
    const next = () => {
        ({ revision, poses } = tracks.posesSince('odom', 'lidar', revision))
        return poses.map((s) => s.p[0])
    }
    tracks.setStatic('base_link', 'lidar', at(0.1, 0, 0.2), turned(0))
    assert.equal(next().length, 2)
    tracks.setStatic('base_link', 'lidar', at(0.1, 0, 0.2), turned(0))
    assert.deepEqual(next(), [])
    tracks.setStatic('base_link', 'lidar', at(0.5, 0, 0.2), turned(0))
    near(next()[0], 0.5)
    near(poses[1].p[0], 0.7)
})

test('a path of static transforms gives its pose at the stamp asked for', () => {
    const tracks = robotTracks()
    const { poses } = tracks.posesSince('base_link', 'lidar', 0, 5000)
    assert.equal(poses.length, 1)
    assert.equal(poses[0].stampMs, 5000)
    near(poses[0].p[0], 0.1)
})
