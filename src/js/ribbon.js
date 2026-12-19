// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

const MERGE_EPS = 1e-6
const MAX_MITRE_FACTOR = 2

/**
 * Drops points that lie within 1e-6 m of the previous kept point.
 * @param {{x: number, y: number}[]} points
 * @returns {{x: number, y: number}[]}
 */
export function cleanPath(points) {
    const out = []
    for (const p of points) {
        const last = out[out.length - 1]
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= MERGE_EPS) out.push(p)
    }
    return out
}

/**
 * Length of a polyline.
 * @param {{x: number, y: number}[]} points Metres.
 * @returns {number} Metres.
 */
export function pathLength(points) {
    let total = 0
    for (let i = 1; i < points.length; i++) {
        total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    }
    return total
}

/**
 * Splits a polyline at a distance along it. The cut point ends head and starts tail.
 * @param {{x: number, y: number}[]} points Metres.
 * @param {number} lengthM Distance from the first point in metres.
 * @returns {{head: {x: number, y: number}[], tail: {x: number, y: number}[]}}
 *   head is empty when lengthM <= 0; tail is empty when lengthM reaches the end.
 */
export function splitPath(points, lengthM) {
    const path = cleanPath(points)
    if (lengthM <= 0) return { head: [], tail: path }
    if (lengthM >= pathLength(path)) return { head: path, tail: [] }
    let walked = 0
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]
        const b = path[i]
        const seg = Math.hypot(b.x - a.x, b.y - a.y)
        if (walked + seg >= lengthM) {
            const t = (lengthM - walked) / seg
            const cut = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
            return { head: [...path.slice(0, i), cut], tail: [cut, ...path.slice(t < 1 ? i : i + 1)] }
        }
        walked += seg
    }
    return { head: path, tail: [] }
}

/**
 * Floor ribbon around a polyline: one quad per segment, joined by mitred edges.
 * @param {{x: number, y: number}[]} points Metres.
 * @param {number} widthM Ribbon width in metres.
 * @returns {{x: number, y: number}[][]} Quads as [left start, left end, right end, right start];
 *   empty when fewer than two distinct points remain.
 */
export function ribbonQuads(points, widthM) {
    const path = cleanPath(points)
    if (path.length < 2) return []
    const half = widthM / 2
    const normals = []
    for (let i = 1; i < path.length; i++) {
        const dx = path[i].x - path[i - 1].x
        const dy = path[i].y - path[i - 1].y
        const len = Math.hypot(dx, dy)
        normals.push({ x: -dy / len, y: dx / len })
    }
    const offsetEdge = (p, n) => ({
        left: { x: p.x + n.x * half, y: p.y + n.y * half },
        right: { x: p.x - n.x * half, y: p.y - n.y * half },
    })
    const joints = path.map((p, i) => {
        const before = normals[i - 1]
        const after = normals[i]
        if (!before || !after) {
            const edge = offsetEdge(p, before || after)
            return { incoming: edge, outgoing: edge }
        }
        const mx = before.x + after.x
        const my = before.y + after.y
        const mlen = Math.hypot(mx, my)
        if (mlen < MERGE_EPS) return { incoming: offsetEdge(p, before), outgoing: offsetEdge(p, after) }
        const ux = mx / mlen
        const uy = my / mlen
        const cosHalf = ux * before.x + uy * before.y
        const mitre = Math.min(half / cosHalf, half * MAX_MITRE_FACTOR)
        const edge = {
            left: { x: p.x + ux * mitre, y: p.y + uy * mitre },
            right: { x: p.x - ux * mitre, y: p.y - uy * mitre },
        }
        return { incoming: edge, outgoing: edge }
    })
    const quads = []
    for (let i = 1; i < joints.length; i++) {
        const start = joints[i - 1].outgoing
        const end = joints[i].incoming
        quads.push([start.left, end.left, end.right, start.right])
    }
    return quads
}

/**
 * A move of floor points away from the straight line between a path's ends.
 * @param {{x: number, y: number}[]} points The path, metres.
 * @param {number} gain How many times as far from the line a point is put.
 * @param {number} addedMaxM The most a point is moved, metres.
 * @returns {function({x: number, y: number}): {x: number, y: number}} The moved point: along the line as given,
 *   across it at `gain` times its distance, moved by no more than addedMaxM. Points are returned unmoved when
 *   the path has no two distinct ends.
 */
export function curveShift(points, gain, addedMaxM) {
    const first = points[0]
    const last = points[points.length - 1]
    const length = first && last ? Math.hypot(last.x - first.x, last.y - first.y) : 0
    if (!(length > 0)) return (p) => ({ x: p.x, y: p.y })
    const nx = -(last.y - first.y) / length
    const ny = (last.x - first.x) / length
    return (p) => {
        const across = (p.x - first.x) * nx + (p.y - first.y) * ny
        const added = Math.max(-addedMaxM, Math.min(addedMaxM, (gain - 1) * across))
        return { x: p.x + nx * added, y: p.y + ny * added }
    }
}
