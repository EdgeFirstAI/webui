// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { composePoses, headingOf, invertPose, isFixedFrame } from './poseTrack.js'

/**
 * The module's place at a display time that may lie between two grids: the pose published with the grid, moved as the
 * transforms moved since its stamp, or without one the place the transforms give.
 * @param {{grid: (object|null), module: ({x: number, y: number, yaw: number}|null), modulePoseMs: (number|null)}} viewModel
 *   From navState's view.
 * @param {number|null} displayMs Stamp to place the module at, ms.
 * @param {{poseAt: function(string, string, number): (object|null)}} tracks A createTfTracks.
 * @param {string} baseFrame The module's frame.
 * @returns {{x: number, y: number, yaw: number}|null} Metres and radians in the grid's frame. The view model's own
 *   module in a frame that moves with the robot, or without the transforms it takes; null without one.
 */
export function moduleAt({ grid, module, modulePoseMs }, displayMs, tracks, baseFrame) {
    const frame = grid?.header.frameId
    if (!module || !isFixedFrame(frame) || displayMs === null) return module
    const now = tracks.poseAt(frame, baseFrame, displayMs)
    if (!now) return module
    if (modulePoseMs === null) return { x: now.p[0], y: now.p[1], yaw: headingOf(now.q) }
    const then = tracks.poseAt(frame, baseFrame, modulePoseMs)
    if (!then) return module
    const half = module.yaw / 2
    const start = { p: [module.x, module.y, then.p[2]], q: [0, 0, Math.sin(half), Math.cos(half)] }
    const { p, q } = composePoses(composePoses(now, invertPose(then)), start)
    return { x: p[0], y: p[1], yaw: headingOf(q) }
}
