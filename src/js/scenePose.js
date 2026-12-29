// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { composePoses, headingOf, invertPose, isFixedFrame } from './poseTrack.js'

/**
 * The module's place at a display time that may lie between two grids: the module of a view model, moved as the
 * transforms moved since the grid's stamp.
 * @param {{grid: (object|null), module: ({x: number, y: number, yaw: number}|null)}} viewModel From navState's view.
 * @param {number|null} gridMs Stamp of the view model's grid, ms.
 * @param {number|null} displayMs Stamp to place the module at, ms.
 * @param {{poseAt: function(string, string, number): (object|null)}} tracks A createTfTracks.
 * @param {string} baseFrame The module's frame.
 * @returns {{x: number, y: number, yaw: number}|null} Metres and radians in the grid's frame. The view model's own
 *   module in a frame that moves with the robot, or without a transform at both stamps; null without one.
 */
export function moduleAt({ grid, module }, gridMs, displayMs, tracks, baseFrame) {
    const frame = grid?.header.frameId
    if (!module || !isFixedFrame(frame) || gridMs === null || displayMs === null) return module
    const then = tracks.poseAt(frame, baseFrame, gridMs)
    const now = tracks.poseAt(frame, baseFrame, displayMs)
    if (!then || !now) return module
    const half = module.yaw / 2
    const start = { p: [module.x, module.y, then.p[2]], q: [0, 0, Math.sin(half), Math.cos(half)] }
    const { p, q } = composePoses(composePoses(now, invertPose(then)), start)
    return { x: p[0], y: p[1], yaw: headingOf(q) }
}
