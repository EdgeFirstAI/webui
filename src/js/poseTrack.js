// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import StampBuffer from './StampBuffer.js'

// Rigid poses `{p: [x, y, z], q: [x, y, z, w]}`, metres and unit quaternion, and their samples by stamp.
// No DOM or three.js dependency.

/** How long past the newest sample a pose carries on at the last speed, ms. */
export const CARRY_MS = 100
/** A pose that moves farther than this between two samples has jumped, metres. */
export const JUMP_M = 1

const ROBOT_FRAMES = ['base_footprint', 'base_link']
const SAME_TURN = 1e-9

/** Whether a frame is fixed to the floor rather than to the robot; false without a frame. */
export function isFixedFrame(frameId) {
    return Boolean(frameId) && !ROBOT_FRAMES.includes(frameId)
}

function multiply(a, b) {
    return [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]
}

function rotate([x, y, z, w], vx, vy, vz) {
    const tx = 2 * (y * vz - z * vy)
    const ty = 2 * (z * vx - x * vz)
    const tz = 2 * (x * vy - y * vx)
    return [
        vx + w * tx + y * tz - z * ty,
        vy + w * ty + z * tx - x * tz,
        vz + w * tz + x * ty - y * tx,
    ]
}

/** A point given in a pose's own frame, in the frame the pose is given in. */
export function applyPose({ p, q }, x, y, z) {
    const r = rotate(q, x, y, z)
    return [p[0] + r[0], p[1] + r[1], p[2] + r[2]]
}

/** The pose `b`, given in the frame of `a`, in the frame `a` is given in. */
export function composePoses(a, b) {
    return { p: applyPose(a, ...b.p), q: multiply(a.q, b.q) }
}

/** The pose of the frame a pose is given in, in the pose's own frame. */
export function invertPose({ p, q }) {
    const back = [-q[0], -q[1], -q[2], q[3]]
    return { p: rotate(back, -p[0], -p[1], -p[2]), q: back }
}

/** Heading about z of a rotation's x axis, radians. */
export function headingOf(q) {
    const [x, y] = rotate(q, 1, 0, 0)
    return Math.atan2(y, x)
}

const distance = (a, b) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2])

/** The pose at a share of the way from `a` to `b`; past 1 the movement carries on. */
function between(a, b, share) {
    let cos = a.q[0] * b.q[0] + a.q[1] * b.q[1] + a.q[2] * b.q[2] + a.q[3] * b.q[3]
    const sign = cos < 0 ? -1 : 1
    cos = Math.min(1, Math.abs(cos))
    const angle = Math.acos(cos)
    const sin = Math.sin(angle)
    const [fromA, toB] = sin < SAME_TURN
        ? [1 - share, share]
        : [Math.sin((1 - share) * angle) / sin, Math.sin(share * angle) / sin]
    const q = a.q.map((v, i) => v * fromA + sign * b.q[i] * toB)
    const length = Math.hypot(...q)
    return { p: a.p.map((v, i) => v + (b.p[i] - v) * share), q: q.map((v) => v / length) }
}

/**
 * Samples of one pose by stamp.
 * @param {{capacity?: number}} [options] Samples kept.
 * @returns {{push: function(number, {p: number[], q: number[]}): void,
 *   at: function(number): ({p: number[], q: number[], pastMs: number}|null), entries: object[], clear: function(): void}}
 *   push keeps a sample by its stamp in ms, in place of one with the same stamp. at gives the pose at a stamp:
 *   interpolated between two samples; past the newest one, carried on at the last speed for CARRY_MS and then
 *   held; null before the first. pastMs is how far the stamp is past the newest sample. A jump of more than JUMP_M
 *   happens at the later sample's stamp. entries are the samples, `{stampMs, value}`, oldest first.
 */
export function createPoseTrack({ capacity = 256 } = {}) {
    const buffer = new StampBuffer({ capacity })

    function at(stampMs) {
        const { entries } = buffer
        let i = entries.length - 1
        while (i >= 0 && entries[i].stampMs > stampMs) i--
        if (i < 0) return null
        const { stampMs: fromMs, value: from } = entries[i]
        const pastMs = i === entries.length - 1 ? stampMs - fromMs : 0
        const still = { p: from.p, q: from.q, pastMs }
        if (stampMs === fromMs) return still
        const next = entries[i + 1]
        if (next) {
            if (distance(from, next.value) > JUMP_M) return still
            return { ...between(from, next.value, (stampMs - fromMs) / (next.stampMs - fromMs)), pastMs }
        }
        const before = entries[i - 1]
        if (!before || distance(before.value, from) > JUMP_M) return still
        const carried = Math.min(pastMs, CARRY_MS) / (fromMs - before.stampMs)
        return { ...between(before.value, from, 1 + carried), pastMs }
    }

    return {
        push: (stampMs, pose) => buffer.push(stampMs, pose),
        at,
        clear: () => buffer.clear(),
        get entries() {
            return buffer.entries
        },
    }
}
