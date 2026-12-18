// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { GOAL_PATH } from './navGoal.js'

/**
 * Answer a request on the goal route for a simulated planner.
 * @param {string} method
 * @param {string} path
 * @param {object|null|undefined} body
 * @param {{setGoal: function({x: number, y: number, yaw: number}): object, clearGoal: function(): void}} planner
 *   setGoal returns the PoseStamped the goal is published as.
 * @returns {{status: number, body: *}|null} null for a path other than GOAL_PATH. POST answers 200 with
 *   `{frame_id, x, y, yaw}`, or 400 with `{error}` for a body without finite x and y; a yaw that is not finite is
 *   0. DELETE answers 204. Another method answers 405.
 */
export function answerGoalRequest(method, path, body, { setGoal, clearGoal }) {
    if (path !== GOAL_PATH) return null
    if (method === 'DELETE') {
        clearGoal()
        return { status: 204, body: null }
    }
    if (method !== 'POST') return { status: 405, body: null }
    if (!body || !Number.isFinite(body.x) || !Number.isFinite(body.y)) {
        return { status: 400, body: { error: 'x and y must be finite numbers' } }
    }
    const pose = setGoal({ x: body.x, y: body.y, yaw: Number.isFinite(body.yaw) ? body.yaw : 0 })
    const { position, orientation } = pose.pose
    return {
        status: 200,
        body: { frame_id: pose.header.frameId, x: position.x, y: position.y, yaw: 2 * Math.atan2(orientation.z, orientation.w) },
    }
}
