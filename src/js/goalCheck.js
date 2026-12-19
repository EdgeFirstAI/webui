// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { inWedge } from './mapGeometry.js'

/**
 * Whether a goal point can be sent: it must lie on the map and inside the camera wedge.
 * @param {{x: number, y: number}} point Metres in the floor frame.
 * @param {{grid: ({contains: function(number, number): boolean}|null),
 *   wedge: {fovRad: number, rangeM: number, origin?: {x: number, y: number}, yaw?: number}}} opts
 *   grid is a gridFrame result or null; wedge takes the inWedge options.
 * @returns {{ok: true}|{ok: false, reason: 'no_map'|'outside_grid'|'outside_view'}}
 */
export function checkGoal(point, { grid, wedge }) {
    if (!grid) return { ok: false, reason: 'no_map' }
    if (!grid.contains(point.x, point.y)) return { ok: false, reason: 'outside_grid' }
    if (!inWedge(point.x, point.y, wedge)) return { ok: false, reason: 'outside_view' }
    return { ok: true }
}
