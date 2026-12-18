// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** Planner states published under another PlannerStatus state name. */
const PUBLISHED_STATE = { valid: 'following', goal_refused: 'goal_blocked' }

const copyHeader = ({ stamp, frameId }) => ({ stamp: { ...stamp }, frameId })

/**
 * Quaternion of a rotation about z.
 * @param {number} yaw Radians.
 * @returns {{x: number, y: number, z: number, w: number}}
 */
export const yawQuaternion = (yaw) => ({ x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) })

/**
 * The messages a simulated planner's output is published as.
 * @param {{state: string, path: {x: number, y: number}[], corridor: {x: number, y: number}[], clearLength: number}} out
 *   A createPlanner update result.
 * @param {{stamp: object, frameId: string}} header Header of every message: the grid's stamp and frame.
 * @param {{resetStamp: object, plans: number, failedChecks: number}} status The status message's reset stamp and
 *   counters.
 * @param {({x: number, y: number}|null)} goal The goal planned to, in the header's frame, or null with no goal.
 * @returns {Array<{key: string, message: object}>} `planner/plan`, `planner/corridor`, `planner/goal` and
 *   `planner/status`, each ready for CODECS[key].encode. Each plan pose faces the next one, the last as the one
 *   before it. The goal is a goalMessage. The status state is the planner's, with 'valid' as 'following' and
 *   'goal_refused' as 'goal_blocked'.
 */
export function plannerMessages(out, header, { resetStamp, plans, failedChecks }, goal) {
    const poses = out.path.map((p, i) => {
        const a = out.path[i + 1 < out.path.length ? i : i - 1] ?? p
        const b = out.path[i + 1 < out.path.length ? i + 1 : i]
        return {
            header: copyHeader(header),
            pose: { position: { x: p.x, y: p.y, z: 0 }, orientation: yawQuaternion(Math.atan2(b.y - a.y, b.x - a.x)) },
        }
    })
    return [
        { key: 'planner/plan', message: { header: copyHeader(header), poses } },
        { key: 'planner/corridor', message: { header: copyHeader(header), points: out.corridor.map((p) => ({ x: p.x, y: p.y, z: 0 })) } },
        { key: 'planner/goal', message: goalMessage(goal, header) },
        {
            key: 'planner/status',
            message: {
                header: copyHeader(header),
                resetStamp: { ...resetStamp },
                plans,
                failedChecks,
                inputsSkipped: 0,
                knownFreeLength: out.clearLength,
                speedLimit: NaN,
                timeToCollision: NaN,
                state: PUBLISHED_STATE[out.state] ?? out.state,
                speedLimitTerm: 0,
            },
        },
    ]
}

/**
 * A goal as the `planner/goal_pose` message.
 * @param {{x: number, y: number, yaw: number}} goal Metres and radians in the header's frame.
 * @param {{stamp: object, frameId: string}} header
 * @returns {{header: object, pose: object}} A PoseStamped on the floor.
 */
export function goalPoseMessage(goal, header) {
    return {
        header: copyHeader(header),
        pose: { position: { x: goal.x, y: goal.y, z: 0 }, orientation: yawQuaternion(goal.yaw) },
    }
}

/**
 * The goal a planner holds as the `planner/goal` message.
 * @param {({x: number, y: number}|null)} goal Metres in the header's frame, or null with no goal.
 * @param {{stamp: object, frameId: string}} header
 * @returns {{header: object, pose: object}} A PoseStamped on the floor with no rotation; with no goal its frame
 *   is '' and its position the origin.
 */
export function goalMessage(goal, header) {
    return {
        header: { stamp: { ...header.stamp }, frameId: goal ? header.frameId : '' },
        pose: { position: { x: goal?.x ?? 0, y: goal?.y ?? 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    }
}
