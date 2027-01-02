// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLiveBackdrop, createMockBackdrop, VIDEO_STALL_MS } from '../../src/js/navBackdrop.js'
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

function stoppableVideo() {
    const image = { width: 1280, height: 720 }
    const state = { stamp: 1700000000000, t: 0 }
    const backdrop = createLiveBackdrop({ displayStampMs: () => state.stamp, frame: () => image }, { now: () => state.t })
    const poll = (untilMs) => {
        let stamp = backdrop.displayStampMs()
        while (state.t < untilMs) {
            state.t = Math.min(state.t + 16, untilMs)
            stamp = backdrop.displayStampMs()
        }
        return stamp
    }
    return { backdrop, state, poll }
}

test(`a live video showing one frame for more than ${VIDEO_STALL_MS} ms has no display stamp and no picture`, () => {
    const { backdrop, state, poll } = stoppableVideo()
    assert.equal(poll(VIDEO_STALL_MS), 1700000000000)
    const shown = recorder()
    assert.equal(backdrop.paint(shown.ctx, SIZE, cameraViewModel(), COLORS), true)
    assert.equal(drawn(shown.calls).length, 1)

    assert.equal(poll(VIDEO_STALL_MS + 1), null)
    const stopped = recorder()
    assert.equal(backdrop.paint(stopped.ctx, SIZE, cameraViewModel(), COLORS), false)
    assert.deepEqual(texts(stopped.calls), ['Waiting for camera'])
    assert.deepEqual(drawn(stopped.calls), [])

    state.stamp += 33
    assert.equal(poll(VIDEO_STALL_MS + 17), 1700000000033)
    assert.equal(backdrop.paint(recorder().ctx, SIZE, cameraViewModel(), COLORS), true)
})

test('a pause in asking for the display stamp does not count as a stopped video', () => {
    const { backdrop, state, poll } = stoppableVideo()
    poll(200)
    state.t = 60000
    assert.equal(backdrop.displayStampMs(), 1700000000000)
    assert.equal(poll(60000 + VIDEO_STALL_MS), 1700000000000)
    assert.equal(poll(60000 + VIDEO_STALL_MS + 1), null)
})

test('paint says whether it painted a picture of the camera\'s view', () => {
    const waiting = createLiveBackdrop(video(null, null))
    assert.equal(waiting.paint(recorder().ctx, SIZE, cameraViewModel(), COLORS), false)
    const mock = createMockBackdrop(mockTransport(0))
    assert.equal(mock.paint(recorder().ctx, SIZE, cameraViewModel(), COLORS), true)
    assert.equal(mock.paint(recorder().ctx, SIZE, { ...cameraViewModel(), camera: null }, COLORS), false)
})

test('the live picture is the frame stretched over the canvas, with its stamp, until the video stops', () => {
    const { backdrop, poll } = stoppableVideo()
    assert.equal(createLiveBackdrop().picture.stampMs(), null)
    assert.equal(createLiveBackdrop(video(1, null)).picture.stampMs(), null)
    poll(VIDEO_STALL_MS)
    assert.equal(backdrop.picture.stampMs(), 1700000000000)
    const { ctx, calls } = recorder()
    backdrop.picture.draw(ctx, { width: 480, height: 270 })
    assert.deepEqual(drawn(calls).map((args) => args.slice(1)), [[0, 0, 480, 270]])
    poll(VIDEO_STALL_MS + 1)
    assert.equal(backdrop.picture.stampMs(), null)
})

test('the simulated picture has the walls in their colours, behind the people', () => {
    const { camera, labels, frames } = cameraViewModel()
    const cameraFromFloor = frames.matrix('camera_optical', 'base_footprint')
    const walls = [{ from: { x: 8, y: -4 }, to: { x: 8, y: 4 }, heightM: 2.4, colors: ['red', 'blue'] }]
    const transport = mockTransport(5)
    const { picture } = createMockBackdrop({ ...transport, truth: () => ({ ...transport.truth(), walls }) })
    assert.equal(picture.stampMs(), 5)
    const { ctx, calls } = recorder()
    picture.draw(ctx, { width: 480, height: 270 }, { camera, cameraFromFloor, labels, colors: COLORS })
    const fills = calls.filter((c) => c.op === 'fill').map((c) => c.fillStyle)
    assert.ok(fills.filter((f) => f === 'red').length >= 2 && fills.includes('blue'))
    assert.ok(fills.lastIndexOf('person') > fills.lastIndexOf('blue'))
})
