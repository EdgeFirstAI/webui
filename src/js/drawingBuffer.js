// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Size of the camera page's drawing buffer. No DOM or three.js dependency.

const MIN_RATIO = 1
const MAX_RATIO = 2
const MIN_SIZE = { width: 1920, height: 1080 }
const MAX_SIZE = { width: 3840, height: 2160 }

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

/**
 * The drawing buffer for a stage: its displayed size times the pixel ratio,
 * with the ratio held between 1 and 2, the width between 1920 and 3840 and
 * the height between 1080 and 2160.
 * @param {object} stage
 * @param {number} stage.width displayed width, CSS pixels
 * @param {number} stage.height displayed height, CSS pixels
 * @param {number} [stage.pixelRatio] device pixels per CSS pixel
 * @returns {{width:number, height:number}} whole pixels
 */
export function drawingBufferSize({ width, height, pixelRatio }) {
    const ratio = clamp(pixelRatio || 1, MIN_RATIO, MAX_RATIO)
    return {
        width: clamp(Math.round(width * ratio), MIN_SIZE.width, MAX_SIZE.width),
        height: clamp(Math.round(height * ratio), MIN_SIZE.height, MAX_SIZE.height),
    }
}
