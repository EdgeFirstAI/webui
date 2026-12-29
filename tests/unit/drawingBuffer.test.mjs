// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawingBufferSize } from '../../src/js/drawingBuffer.js'

const size = (width, height, pixelRatio) => {
    const buffer = drawingBufferSize({ width, height, pixelRatio })
    return [buffer.width, buffer.height]
}

test('the buffer has the pixels of the displayed stage', () => {
    assert.deepEqual(size(1440, 810, 1.5), [2160, 1215])
    assert.deepEqual(size(1440, 810, 2), [2880, 1620])
    assert.deepEqual(size(1920, 1080, 1.25), [2400, 1350])
    assert.deepEqual(size(1920, 1080, 1.5), [2880, 1620])
    assert.deepEqual(size(1921, 1081, 1.1), [2113, 1189])
})

test('the buffer is never smaller than the 1920 by 1080 image', () => {
    assert.deepEqual(size(1920, 1080, 1), [1920, 1080])
    assert.deepEqual(size(1440, 810, 1), [1920, 1080])
    assert.deepEqual(size(400, 800, 3), [1920, 1600])
    assert.deepEqual(size(0, 0, 1), [1920, 1080])
})

test('the buffer is never larger than 3840 by 2160', () => {
    assert.deepEqual(size(1920, 1080, 2), [3840, 2160])
    assert.deepEqual(size(3000, 1000, 2), [3840, 2000])
    assert.deepEqual(size(5120, 2880, 1), [3840, 2160])
})

test('the pixel ratio is held between 1 and 2', () => {
    assert.deepEqual(size(2400, 1350, 0.8), [2400, 1350])
    assert.deepEqual(size(1000, 600, 3), size(1000, 600, 2))
    assert.deepEqual(size(2400, 1350, undefined), [2400, 1350])
})
