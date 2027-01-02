// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { TF_HOLD_MS } from './navState.js'
import { composePoses, createPoseTrack, invertPose } from './poseTrack.js'

const poseOf = ({ x, y, z }, r) => {
    const length = Math.hypot(r.x, r.y, r.z, r.w) || 1
    return { p: [x, y, z], q: [r.x / length, r.y / length, r.z / length, r.w / length] }
}

const samePose = (a, b) => a.p.every((v, i) => v === b.p[i]) && a.q.every((v, i) => v === b.q[i])

/**
 * Transforms between frames, each kept by stamp.
 * @returns {{setStatic: function(string, string, object, object): void,
 *   push: function(string, string, number, object, object): void,
 *   poseAt: function(string, string, number): ({p: number[], q: number[], pastMs: number}|null),
 *   posesSince: function(string, string, number, number=): {poses: {stampMs: number, p: number[], q: number[]}[],
 *   revision: number}}}
 *   setStatic(parent, child, translation, rotation) and push(parent, child, stampMs, translation, rotation) take
 *   the pose of child in parent, metres and quaternion. poseAt(target, source, stampMs) is the pose of source in
 *   target, each transform taken as createPoseTrack's `at` gives it; pastMs is the largest along the way. null when
 *   the frames are not connected, or a transform between them has no sample yet or its newest is more than
 *   TF_HOLD_MS older. posesSince(target, source, revision, stampMs) gives the pose at each stamp at which a
 *   transform between the frames got a sample after `revision`, oldest first, and the revision to pass next time;
 *   0 asks for every one, and so does a revision from before a transform between the frames was new or a static one
 *   changed. Frames joined by static transforms only give their pose at `stampMs`.
 */
export function createTfTracks() {
    const edges = new Map()
    const links = new Map()
    const paths = new Map()
    let revision = 0

    function edgeOf(parent, child) {
        const key = JSON.stringify([parent, child])
        if (!edges.has(key)) {
            const edge = { fixed: null, track: null, changed: ++revision }
            edges.set(key, edge)
            for (const [from, to, inverse] of [[child, parent, false], [parent, child, true]]) {
                if (!links.has(from)) links.set(from, [])
                links.get(from).push({ to, edge, inverse })
            }
            paths.clear()
        }
        return edges.get(key)
    }

    function findPath(target, source) {
        const reached = new Map([[source, []]])
        const queue = [source]
        for (const frame of queue) {
            if (frame === target) return reached.get(frame)
            for (const link of links.get(frame) ?? []) {
                if (reached.has(link.to)) continue
                reached.set(link.to, [...reached.get(frame), link])
                queue.push(link.to)
            }
        }
        return null
    }

    function pathOf(target, source) {
        const key = JSON.stringify([target, source])
        if (!paths.has(key)) paths.set(key, findPath(target, source))
        return paths.get(key)
    }

    function poseAt(target, source, stampMs) {
        const path = pathOf(target, source)
        if (!path) return null
        let pose = { p: [0, 0, 0], q: [0, 0, 0, 1] }
        let pastMs = 0
        for (const { edge, inverse } of path) {
            const step = edge.track ? edge.track.at(stampMs) : edge.fixed
            if (!step || step.pastMs > TF_HOLD_MS) return null
            pastMs = Math.max(pastMs, step.pastMs ?? 0)
            pose = composePoses(inverse ? invertPose(step) : step, pose)
        }
        return { ...pose, pastMs }
    }

    function posesSince(target, source, since, stampMs = null) {
        const stamps = new Set()
        const path = pathOf(target, source) ?? []
        const tracks = path.flatMap(({ edge }) => edge.track ?? [])
        const all = path.some(({ edge }) => edge.changed > since)
        for (const { entries } of tracks) {
            for (let i = entries.length - 1; i >= 0; i--) {
                if (all || entries[i].value.revision > since) stamps.add(entries[i].stampMs)
            }
        }
        if (tracks.length === 0 && stampMs !== null) stamps.add(stampMs)
        const poses = []
        for (const at of [...stamps].sort((a, b) => a - b)) {
            const pose = poseAt(target, source, at)
            if (pose) poses.push({ stampMs: at, p: pose.p, q: pose.q })
        }
        return { poses, revision }
    }

    return {
        setStatic(parent, child, translation, rotation) {
            const edge = edgeOf(parent, child)
            const pose = poseOf(translation, rotation)
            if (edge.fixed && samePose(edge.fixed, pose)) return
            edge.fixed = pose
            edge.changed = ++revision
        },
        push(parent, child, stampMs, translation, rotation) {
            const edge = edgeOf(parent, child)
            edge.track ??= createPoseTrack()
            edge.track.push(stampMs, { ...poseOf(translation, rotation), revision: ++revision })
        },
        poseAt,
        posesSince,
    }
}
