// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Viewpoints of the 3D view. Angles in radians: `turn` from straight behind the robot and `rise` above the floor.
 * Lengths in metres: `distance` from the point looked at, which lies `ahead` of the module and `up` from the floor.
 */
export const VIEWPOINTS = Object.freeze({
    chase: Object.freeze({ turn: 0.1, rise: 0.4, distance: 4.3, ahead: 1.7, up: 0.35 }),
    above: Object.freeze({ turn: 0, rise: 1.25, distance: 11, ahead: 2.2, up: 0 }),
    close: Object.freeze({ turn: 0.75, rise: 0.3, distance: 1.9, ahead: 0.1, up: 0.28 }),
})

const FOLLOW_S = 0.7
const SETTLE_S = 0.35
const TURN_PER_PX = 0.006
const RISE_PER_PX = 0.005
const RISE = { min: 0.05, max: 1.5 }
const DISTANCE = { min: 1.2, max: 30 }

const clamp = (v, { min, max }) => Math.min(max, Math.max(min, v))
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle))

/**
 * Where the 3D view is seen from, following the robot.
 * @returns {{choose: function(string): void, orbit: function(number, number): void, zoom: function(number): void,
 *   follow: function({x: number, y: number, yaw: number, floorZ: number}, number): void, snap: function(): void,
 *   eye: number[], target: number[]}}
 *   choose takes a VIEWPOINTS name and drops any orbit and zoom. orbit takes a drag in CSS pixels, zoom a factor
 *   on the distance. follow moves the view toward the module's pose, metres and radians, over the seconds since
 *   the call before; the first call, and the one after snap, place it at once. eye and target are the points
 *   looked from and at, `[x, y, z]`.
 */
export function createViewpoint() {
    let wanted = { ...VIEWPOINTS.chase }
    let shown = { ...wanted }
    let base = null

    function point(angle, forward, height) {
        return [base.x + Math.cos(angle) * forward, base.y + Math.sin(angle) * forward, base.floorZ + height]
    }

    return {
        choose(name) {
            wanted = { ...VIEWPOINTS[name] }
            shown.turn = wrap(shown.turn)
        },
        orbit(dx, dy) {
            wanted.turn -= dx * TURN_PER_PX
            wanted.rise = clamp(wanted.rise + dy * RISE_PER_PX, RISE)
        },
        zoom(factor) {
            wanted.distance = clamp(wanted.distance * factor, DISTANCE)
        },
        follow({ x, y, yaw, floorZ }, seconds) {
            const followed = base ? 1 - Math.exp(-seconds / FOLLOW_S) : 1
            const settled = base ? 1 - Math.exp(-seconds / SETTLE_S) : 1
            base ??= { x, y, yaw, floorZ }
            base.x += (x - base.x) * followed
            base.y += (y - base.y) * followed
            base.floorZ += (floorZ - base.floorZ) * followed
            base.yaw += wrap(yaw - base.yaw) * followed
            for (const name of Object.keys(shown)) shown[name] += (wanted[name] - shown[name]) * settled
        },
        snap() {
            base = null
        },
        get target() {
            return base ? point(base.yaw, shown.ahead, shown.up) : [0, 0, 0]
        },
        get eye() {
            if (!base) return [0, 0, 1]
            const [x, y, z] = this.target
            const angle = base.yaw + Math.PI + shown.turn
            const across = Math.cos(shown.rise) * shown.distance
            return [x + Math.cos(angle) * across, y + Math.sin(angle) * across, z + Math.sin(shown.rise) * shown.distance]
        },
    }
}
