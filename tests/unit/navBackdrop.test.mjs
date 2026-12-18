// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLiveBackdrop, createMockBackdrop } from '../../src/js/navBackdrop.js'
import { createFrameTree } from '../../src/js/frameTree.js'

const SIZE = { widthPx: 960, heightPx: 540 }
const COLORS = {
    letterbox: 'letterbox', overlayText: 'overlayText', sky: 'sky', ground: 'ground', floorLine: 'floorLine',
    edge: 'edge', person: 'person', other: 'other',
}

function recorder() {
    const calls = []
    const ctx = new Proxy({}, {
        get: (target, prop) => (prop in target ? target[prop] : (...args) => calls.push({ op: prop, args, fillStyle: target.fillStyle })),
        set: (target, prop, value) => {
            target[prop] = value
            return true
        },
    })
    return { ctx, calls }
}

const texts = (calls) => calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])

function cameraViewModel() {
    const frames = createFrameTree()
    frames.set('base_footprint', 'camera_optical', { x: 0, y: 0, z: 1.5 }, { x: -0.5, y: 0.5, z: -0.5, w: 0.5 })
    return {
        camera: { k: { fx: 1000, fy: 1000, cx: 960, cy: 540 }, width: 1920, height: 1080, frameId: 'camera_optical' },
        grid: { header: { frameId: 'base_footprint' } },
        frames,
        labels: ['person'],
    }
}

const mockTransport = (stamp) => ({
    truth: () => ({ discs: [{ x: 4, y: 0, radius: 0.3, heightM: 1.7, classId: 0 }] }),
    displayStampMs: () => stamp,
})

test('the live backdrop waits for the camera and has no display stamp', () => {
    const backdrop = createLiveBackdrop()
    const { ctx, calls } = recorder()
    backdrop.paint(ctx, SIZE, cameraViewModel(), COLORS)
    assert.deepEqual(texts(calls), ['Waiting for camera'])
    assert.equal(backdrop.displayStampMs(), null)
})

test('the mock backdrop takes the transport\'s display stamp', () => {
    assert.equal(createMockBackdrop(mockTransport(1700000000100)).displayStampMs(), 1700000000100)
    assert.equal(createMockBackdrop(mockTransport(null)).displayStampMs(), null)
})

test('the mock backdrop paints the scene when the camera is placed and waits otherwise', () => {
    const backdrop = createMockBackdrop(mockTransport(0))
    const placed = recorder()
    backdrop.paint(placed.ctx, SIZE, cameraViewModel(), COLORS)
    assert.deepEqual(texts(placed.calls), [])
    assert.ok(placed.calls.some((c) => c.op === 'fill' && c.fillStyle === 'person'))

    const unplaced = recorder()
    backdrop.paint(unplaced.ctx, SIZE, { ...cameraViewModel(), camera: null }, COLORS)
    assert.deepEqual(texts(unplaced.calls), ['Waiting for camera'])
})

const video = (stamp, frame) => ({ displayStampMs: () => stamp, frame: () => frame })
const drawn = (calls) => calls.filter((c) => c.op === 'drawImage').map((c) => c.args)

test('the live backdrop draws the video frame fitted to the camera image', () => {
    const image = { width: 1280, height: 720 }
    const backdrop = createLiveBackdrop(video(1700000000100, image))
    const { ctx, calls } = recorder()
    backdrop.paint(ctx, { widthPx: 960, heightPx: 600 }, cameraViewModel(), COLORS)
    assert.deepEqual(drawn(calls), [[image, 0, 30, 960, 540]])
    assert.deepEqual(texts(calls), [])
    const letterbox = calls.find((c) => c.op === 'fillRect')
    assert.equal(letterbox.fillStyle, 'letterbox')
    assert.deepEqual(letterbox.args, [0, 0, 960, 600])
})

test('the live backdrop fits the frame by its own size without camera info', () => {
    const image = { width: 800, height: 800 }
    const backdrop = createLiveBackdrop(video(1, image))
    const { ctx, calls } = recorder()
    backdrop.paint(ctx, SIZE, { ...cameraViewModel(), camera: null }, COLORS)
    assert.deepEqual(drawn(calls), [[image, 210, 0, 540, 540]])
})

test('the live backdrop takes the video\'s display stamp', () => {
    assert.equal(createLiveBackdrop(video(1700000000100, null)).displayStampMs(), 1700000000100)
    assert.equal(createLiveBackdrop(video(null, null)).displayStampMs(), null)
})

test('the live backdrop waits while the video has no frame', () => {
    const backdrop = createLiveBackdrop(video(null, null))
    const { ctx, calls } = recorder()
    backdrop.paint(ctx, SIZE, cameraViewModel(), COLORS)
    assert.deepEqual(texts(calls), ['Waiting for camera'])
    assert.deepEqual(drawn(calls), [])
})
