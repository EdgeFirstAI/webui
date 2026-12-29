// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Rigid transforms and pinhole projection for drawing sensor points over the
// camera image. Matrices are 4x4, column-major, in a Float64Array[16].
// No DOM or three.js dependency.

/**
 * Build a 4x4 matrix from a translation and a quaternion. Non-unit
 * quaternions are normalised first.
 * @param {{x:number,y:number,z:number}} t
 * @param {{x:number,y:number,z:number,w:number}} q
 * @returns {Float64Array}
 */
export function tfToMatrix(t, q) {
    const { x: tx, y: ty, z: tz } = t
    let { x: qx, y: qy, z: qz, w: qw } = q

    const len = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
    if (len > 1e-9) { qx /= len; qy /= len; qz /= len; qw /= len }

    const xx = qx * qx, yy = qy * qy, zz = qz * qz
    const xy = qx * qy, xz = qx * qz, yz = qy * qz
    const wx = qw * qx, wy = qw * qy, wz = qw * qz

    return new Float64Array([
        1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy), 0,
        2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx), 0,
        2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy), 0,
        tx, ty, tz, 1,
    ])
}

/**
 * Invert a rigid-body transform: R^-1 = R^T, t^-1 = -R^T * t.
 * @param {Float64Array} m
 * @returns {Float64Array}
 */
export function invertRigidTransform(m) {
    const r00 = m[0], r01 = m[4], r02 = m[8]
    const r10 = m[1], r11 = m[5], r12 = m[9]
    const r20 = m[2], r21 = m[6], r22 = m[10]
    const tx = m[12], ty = m[13], tz = m[14]

    return new Float64Array([
        r00, r01, r02, 0,
        r10, r11, r12, 0,
        r20, r21, r22, 0,
        -(r00 * tx + r10 * ty + r20 * tz),
        -(r01 * tx + r11 * ty + r21 * tz),
        -(r02 * tx + r12 * ty + r22 * tz),
        1,
    ])
}

/**
 * Multiply two 4x4 matrices: A * B.
 * @param {Float64Array} a
 * @param {Float64Array} b
 * @returns {Float64Array}
 */
export function multiplyMatrices(a, b) {
    const out = new Float64Array(16)
    for (let col = 0; col < 4; col++) {
        for (let row = 0; row < 4; row++) {
            out[col * 4 + row] =
                a[0 * 4 + row] * b[col * 4 + 0] +
                a[1 * 4 + row] * b[col * 4 + 1] +
                a[2 * 4 + row] * b[col * 4 + 2] +
                a[3 * 4 + row] * b[col * 4 + 3]
        }
    }
    return out
}

/**
 * Sensor frame to camera optical frame, from the two /tf_static transforms
 * that share a parent (base_link): p_cam = inv(T_base_cam) * T_base_sensor * p.
 * @param {{translation:object, rotation:object}|null} sensorTf base_link → sensor
 * @param {{translation:object, rotation:object}|null} cameraTf base_link → camera optical
 * @returns {Float64Array|null} null when either transform is missing
 */
export function sensorToCameraMatrix(sensorTf, cameraTf) {
    if (!sensorTf || !cameraTf) return null
    const baseFromSensor = tfToMatrix(sensorTf.translation, sensorTf.rotation)
    const camFromBase = invertRigidTransform(tfToMatrix(cameraTf.translation, cameraTf.rotation))
    return multiplyMatrices(camFromBase, baseFromSensor)
}

/**
 * Project a sensor-frame point to image pixels with the pinhole model. In the
 * optical frame Z is forward, X right and Y down.
 * @param {Float64Array} m sensor → camera optical matrix
 * @param {{fx:number,fy:number,cx:number,cy:number}} k camera intrinsics
 * @returns {{u:number, v:number, depth:number}|null} null for points on or behind the camera plane
 */
export function projectToImage(m, k, x, y, z) {
    const camZ = m[2] * x + m[6] * y + m[10] * z + m[14]
    if (!(camZ > 0)) return null
    const camX = m[0] * x + m[4] * y + m[8] * z + m[12]
    const camY = m[1] * x + m[5] * y + m[9] * z + m[13]
    return { u: k.fx * (camX / camZ) + k.cx, v: k.fy * (camY / camZ) + k.cy, depth: camZ }
}

/**
 * WebGL projection matrix of a pinhole camera, for points in its optical
 * frame. The image fills the viewport, and clip w is the depth.
 * @param {{fx:number,fy:number,cx:number,cy:number}} k camera intrinsics
 * @param {number} width image width, pixels
 * @param {number} height image height, pixels
 * @param {number} near nearest depth drawn, metres
 * @param {number} far farthest depth drawn, metres
 * @returns {Float64Array}
 */
export function pinholeProjectionMatrix(k, width, height, near, far) {
    return new Float64Array([
        2 * k.fx / width, 0, 0, 0,
        0, -2 * k.fy / height, 0, 0,
        2 * k.cx / width - 1, 1 - 2 * k.cy / height, (far + near) / (far - near), 1,
        0, 0, -2 * far * near / (far - near), 0,
    ])
}

/**
 * True when two /tf_static transforms have the same translation and
 * rotation values (two nulls are the same).
 * @param {{translation:object, rotation:object}|null} a
 * @param {{translation:object, rotation:object}|null} b
 */
export function sameTransform(a, b) {
    if (!a || !b) return a === b
    const t = a.translation, u = b.translation, q = a.rotation, r = b.rotation
    return t.x === u.x && t.y === u.y && t.z === u.z &&
        q.x === r.x && q.y === r.y && q.z === r.z && q.w === r.w
}

export const NEAR_PLANE_M = 0.1

function toCamera(m, p) {
    const x = p.x, y = p.y, z = p.z ?? 0
    return {
        x: m[0] * x + m[4] * y + m[8] * z + m[12],
        y: m[1] * x + m[5] * y + m[9] * z + m[13],
        z: m[2] * x + m[6] * y + m[10] * z + m[14],
    }
}

function lerpAtNear(a, b, near) {
    const t = (near - a.z) / (b.z - a.z)
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: near }
}

function pixel(k, p) {
    return { u: k.fx * (p.x / p.z) + k.cx, v: k.fy * (p.y / p.z) + k.cy }
}

/**
 * Project a polygon to image pixels, clipping it against the camera plane
 * z = near.
 * @param {Float64Array} m frame to camera optical matrix
 * @param {{fx:number,fy:number,cx:number,cy:number}} k camera intrinsics
 * @param {{x:number,y:number,z?:number}[]} points vertices in the frame, z defaults to 0
 * @param {number} [near] clip distance along the optical axis, metres
 * @returns {{u:number,v:number}[]} clipped polygon vertices; empty when nothing is in front of the plane
 */
export function projectPolygon(m, k, points, near = NEAR_PLANE_M) {
    const cam = points.map(p => toCamera(m, p))
    const out = []
    for (let i = 0; i < cam.length; i++) {
        const cur = cam[i]
        const prev = cam[(i + cam.length - 1) % cam.length]
        const curIn = cur.z >= near
        const prevIn = prev.z >= near
        if (curIn !== prevIn) out.push(lerpAtNear(prev, cur, near))
        if (curIn) out.push(cur)
    }
    return out.map(p => pixel(k, p))
}

/**
 * Project a polyline to image pixels, clipping each segment against the
 * camera plane z = near.
 * @param {Float64Array} m frame to camera optical matrix
 * @param {{fx:number,fy:number,cx:number,cy:number}} k camera intrinsics
 * @param {{x:number,y:number,z?:number}[]} points vertices in the frame, z defaults to 0
 * @param {number} [near] clip distance along the optical axis, metres
 * @returns {{u:number,v:number}[][]} visible runs of pixel vertices
 */
export function projectPolyline(m, k, points, near = NEAR_PLANE_M) {
    const cam = points.map(p => toCamera(m, p))
    const runs = []
    let run = null
    for (let i = 0; i < cam.length; i++) {
        const cur = cam[i]
        const curIn = cur.z >= near
        if (i > 0) {
            const prev = cam[i - 1]
            const prevIn = prev.z >= near
            if (prevIn && !curIn) {
                run.push(lerpAtNear(prev, cur, near))
                runs.push(run)
                run = null
            } else if (!prevIn && curIn) {
                run = [lerpAtNear(prev, cur, near)]
            }
        }
        if (curIn) {
            if (!run) run = []
            run.push(cur)
        }
    }
    if (run) runs.push(run)
    return runs.filter(r => r.length > 1).map(r => r.map(p => pixel(k, p)))
}

/**
 * Intersect the ray through a pixel with a level plane of a frame.
 * @param {Float64Array} mFrameFromCamera camera optical to frame matrix
 * @param {{fx:number,fy:number,cx:number,cy:number}} k camera intrinsics
 * @param {number} u pixel column
 * @param {number} v pixel row
 * @param {number} [z] height of the plane in the frame, metres
 * @returns {{x:number,y:number}|null} floor point in the frame, metres; null when the ray is parallel to the floor or meets it behind the camera
 */
export function imageToFloor(mFrameFromCamera, k, u, v, z = 0) {
    const m = mFrameFromCamera
    const dx = (u - k.cx) / k.fx, dy = (v - k.cy) / k.fy
    const wx = m[0] * dx + m[4] * dy + m[8]
    const wy = m[1] * dx + m[5] * dy + m[9]
    const wz = m[2] * dx + m[6] * dy + m[10]
    if (Math.abs(wz) < 1e-12) return null
    const s = (z - m[14]) / wz
    if (!(s > 0)) return null
    return { x: m[12] + s * wx, y: m[13] + s * wy }
}

/**
 * True when any distortion coefficient is non-zero.
 * @param {ArrayLike<number>} d
 * @returns {boolean}
 */
export function hasDistortion(d) {
    return Array.from(d).some(c => c !== 0)
}
