// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { CdrReader, CdrWriter } from './Cdr.js'
import { parsePointCloud2 } from './pointcloud2.js'
import { CONTROLLER_STATE, PLANNER_STATE, POINT_FIELD_DATATYPE } from './vocabulary.js'

const { INT8, UINT8, INT16, UINT16, INT32, UINT32, FLOAT32, FLOAT64 } = POINT_FIELD_DATATYPE

const POINT_FIELD_SIZE = {
    [INT8]: 1, [UINT8]: 1, [INT16]: 2, [UINT16]: 2, [INT32]: 4, [UINT32]: 4, [FLOAT32]: 4, [FLOAT64]: 8,
}

const POINT_FIELD_SETTER = {
    [INT8]: (v, o, x) => v.setInt8(o, x),
    [UINT8]: (v, o, x) => v.setUint8(o, x),
    [INT16]: (v, o, x) => v.setInt16(o, x, true),
    [UINT16]: (v, o, x) => v.setUint16(o, x, true),
    [INT32]: (v, o, x) => v.setInt32(o, x, true),
    [UINT32]: (v, o, x) => v.setUint32(o, x, true),
    [FLOAT32]: (v, o, x) => v.setFloat32(o, x, true),
    [FLOAT64]: (v, o, x) => v.setFloat64(o, x, true),
}

const reader = (buffer) => new CdrReader(new DataView(buffer))

function readTime(r) {
    return { sec: r.int32(), nanosec: r.uint32() }
}

function writeTime(w, time) {
    w.int32(time.sec)
    w.uint32(time.nanosec)
}

function readHeader(r) {
    const stamp = readTime(r)
    return { stamp, frameId: r.string() }
}

function writeHeader(w, header) {
    writeTime(w, header.stamp)
    w.string(header.frameId)
}

function readVector(r) {
    return { x: r.float64(), y: r.float64(), z: r.float64() }
}

function writeVector(w, v) {
    w.float64(v.x)
    w.float64(v.y)
    w.float64(v.z)
}

function readQuaternion(r) {
    return { x: r.float64(), y: r.float64(), z: r.float64(), w: r.float64() }
}

function writeQuaternion(w, q) {
    w.float64(q.x)
    w.float64(q.y)
    w.float64(q.z)
    w.float64(q.w)
}

function readPose(r) {
    return { position: readVector(r), orientation: readQuaternion(r) }
}

function writePose(w, pose) {
    writeVector(w, pose.position)
    writeQuaternion(w, pose.orientation)
}

function readTransformStamped(r) {
    const header = readHeader(r)
    const childFrameId = r.string()
    return { header, childFrameId, translation: readVector(r), rotation: readQuaternion(r) }
}

function writeTransformStamped(w, t) {
    writeHeader(w, t.header)
    w.string(t.childFrameId)
    writeVector(w, t.translation)
    writeQuaternion(w, t.rotation)
}

/**
 * Decode a nav_msgs/OccupancyGrid CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, info: object, data: Int8Array}} `info.resolution` is metres per cell.
 */
export function decodeOccupancyGrid(buffer) {
    const r = reader(buffer)
    const header = readHeader(r)
    const mapLoadTime = readTime(r)
    const resolution = r.float32()
    const width = r.uint32()
    const height = r.uint32()
    const origin = readPose(r)
    const data = r.int8Array()
    return { header, info: { mapLoadTime, resolution, width, height, origin }, data }
}

/**
 * Encode a nav_msgs/OccupancyGrid.
 * @param {{header: object, info: object, data: Int8Array}} message
 * @returns {Uint8Array}
 */
export function encodeOccupancyGrid(message) {
    const w = new CdrWriter()
    const { info } = message
    writeHeader(w, message.header)
    writeTime(w, info.mapLoadTime)
    w.float32(info.resolution)
    w.uint32(info.width)
    w.uint32(info.height)
    writePose(w, info.origin)
    w.int8Array(message.data, true)
    return w.data
}

/**
 * Decode a nav_msgs/Path CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, poses: Array<{header: object, pose: object}>}}
 */
export function decodePath(buffer) {
    const r = reader(buffer)
    const header = readHeader(r)
    const count = r.sequenceLength()
    const poses = []
    for (let i = 0; i < count; i++) poses.push({ header: readHeader(r), pose: readPose(r) })
    return { header, poses }
}

/**
 * Encode a nav_msgs/Path.
 * @param {{header: object, poses: Array<{header: object, pose: object}>}} message
 * @returns {Uint8Array}
 */
export function encodePath(message) {
    const w = new CdrWriter()
    writeHeader(w, message.header)
    w.sequenceLength(message.poses.length)
    for (const stamped of message.poses) {
        writeHeader(w, stamped.header)
        writePose(w, stamped.pose)
    }
    return w.data
}

/**
 * Decode a geometry_msgs/PolygonStamped CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, points: Array<{x: number, y: number, z: number}>}} Point32 values, metres.
 */
export function decodePolygonStamped(buffer) {
    const r = reader(buffer)
    const header = readHeader(r)
    const count = r.sequenceLength()
    const points = []
    for (let i = 0; i < count; i++) points.push({ x: r.float32(), y: r.float32(), z: r.float32() })
    return { header, points }
}

/**
 * Encode a geometry_msgs/PolygonStamped.
 * @param {{header: object, points: Array<{x: number, y: number, z: number}>}} message
 * @returns {Uint8Array}
 */
export function encodePolygonStamped(message) {
    const w = new CdrWriter()
    writeHeader(w, message.header)
    w.sequenceLength(message.points.length)
    for (const p of message.points) {
        w.float32(p.x)
        w.float32(p.y)
        w.float32(p.z)
    }
    return w.data
}

/**
 * Decode a geometry_msgs/PoseStamped CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, pose: object}}
 */
export function decodePoseStamped(buffer) {
    const r = reader(buffer)
    return { header: readHeader(r), pose: readPose(r) }
}

/**
 * Encode a geometry_msgs/PoseStamped.
 * @param {{header: object, pose: object}} message
 * @returns {Uint8Array}
 */
export function encodePoseStamped(message) {
    const w = new CdrWriter()
    writeHeader(w, message.header)
    writePose(w, message.pose)
    return w.data
}

/**
 * Decode a geometry_msgs/TransformStamped CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, childFrameId: string, translation: object, rotation: object}}
 */
export function decodeTransformStamped(buffer) {
    return readTransformStamped(reader(buffer))
}

/**
 * Encode a geometry_msgs/TransformStamped.
 * @param {{header: object, childFrameId: string, translation: object, rotation: object}} message
 * @returns {Uint8Array}
 */
export function encodeTransformStamped(message) {
    const w = new CdrWriter()
    writeTransformStamped(w, message)
    return w.data
}

/**
 * Decode a sensor_msgs/CameraInfo CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {object} `d` is variable length; `k` and `r` hold 9 values and `p` holds 12.
 */
export function decodeCameraInfo(buffer) {
    const r = reader(buffer)
    const header = readHeader(r)
    const height = r.uint32()
    const width = r.uint32()
    const distortionModel = r.string()
    const d = r.float64Array()
    const k = r.float64Array(9)
    const rect = r.float64Array(9)
    const p = r.float64Array(12)
    const binningX = r.uint32()
    const binningY = r.uint32()
    const roi = {
        xOffset: r.uint32(),
        yOffset: r.uint32(),
        height: r.uint32(),
        width: r.uint32(),
        doRectify: r.uint8() !== 0,
    }
    return { header, height, width, distortionModel, d, k, r: rect, p, binningX, binningY, roi }
}

/**
 * Encode a sensor_msgs/CameraInfo.
 * @param {object} message Same shape as the result of decodeCameraInfo.
 * @returns {Uint8Array}
 */
export function encodeCameraInfo(message) {
    const w = new CdrWriter()
    writeHeader(w, message.header)
    w.uint32(message.height)
    w.uint32(message.width)
    w.string(message.distortionModel)
    w.float64Array(message.d, true)
    w.float64Array(message.k, false)
    w.float64Array(message.r, false)
    w.float64Array(message.p, false)
    w.uint32(message.binningX)
    w.uint32(message.binningY)
    const { roi } = message
    w.uint32(roi.xOffset)
    w.uint32(roi.yOffset)
    w.uint32(roi.height)
    w.uint32(roi.width)
    w.uint8(roi.doRectify ? 1 : 0)
    return w.data
}

/**
 * Encode a little-endian, unorganised (height 1) sensor_msgs/PointCloud2.
 * @param {{header: object, fields: Array<{name: string, datatype: number, count: number}>, points: Array<Object<string, number>>}} message
 *   Field offsets are packed in field order; `datatype` is a POINT_FIELD_DATATYPE value.
 * @returns {Uint8Array}
 */
export function encodePointCloud2(message) {
    const { header, fields, points } = message
    let pointStep = 0
    const placed = fields.map((f) => {
        const placedField = { ...f, offset: pointStep }
        pointStep += POINT_FIELD_SIZE[f.datatype] * f.count
        return placedField
    })

    const data = new Uint8Array(pointStep * points.length)
    const view = new DataView(data.buffer)
    points.forEach((point, i) => {
        for (const f of placed) {
            POINT_FIELD_SETTER[f.datatype](view, i * pointStep + f.offset, point[f.name])
        }
    })

    const w = new CdrWriter()
    writeHeader(w, header)
    w.uint32(1)
    w.uint32(points.length)
    w.sequenceLength(placed.length)
    for (const f of placed) {
        w.string(f.name)
        w.uint32(f.offset)
        w.uint8(f.datatype)
        w.uint32(f.count)
    }
    w.int8(0)
    w.uint32(pointStep)
    w.uint32(pointStep * points.length)
    w.uint8Array(data, true)
    w.int8(1)
    return w.data
}

export const GRID_FIELD_TYPE = { UINT8: 1, INT8: 2, UINT16: 3, INT16: 4, UINT32: 5, INT32: 6, FLOAT32: 7, FLOAT64: 8 }

export const AGE_NEVER = -1

/** `vision_class` value of an obstacle point with no class. */
export const NO_CLASS = 255

const namesByCode = (table) => Object.entries(table).reduce((names, [name, code]) => {
    names[code] = name.toLowerCase()
    return names
}, [])

/** Planner state names, indexed by the `edgefirst_msgs/msg/PlannerStatus` state code. */
export const PLANNER_STATES = namesByCode(PLANNER_STATE)

/** Controller state names, indexed by the `edgefirst_msgs/msg/ControllerStatus` state code. */
export const CONTROLLER_STATES = namesByCode(CONTROLLER_STATE)

const GRID_FIELD_GETTER = {
    [GRID_FIELD_TYPE.UINT8]: (v, o) => v.getUint8(o),
    [GRID_FIELD_TYPE.INT8]: (v, o) => v.getInt8(o),
    [GRID_FIELD_TYPE.UINT16]: (v, o) => v.getUint16(o, true),
    [GRID_FIELD_TYPE.INT16]: (v, o) => v.getInt16(o, true),
    [GRID_FIELD_TYPE.UINT32]: (v, o) => v.getUint32(o, true),
    [GRID_FIELD_TYPE.INT32]: (v, o) => v.getInt32(o, true),
    [GRID_FIELD_TYPE.FLOAT32]: (v, o) => v.getFloat32(o, true),
    [GRID_FIELD_TYPE.FLOAT64]: (v, o) => v.getFloat64(o, true),
}

/**
 * Decode a foxglove_msgs/Grid CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, pose: object, columnCount: number, cellSize: {x: number, y: number},
 *   rowStride: number, cellStride: number, fields: Array<{name: string, offset: number, type: number}>,
 *   data: Uint8Array}} `cellSize` is metres per cell; strides are bytes; `type` is a GRID_FIELD_TYPE value.
 */
export function decodeGridLayers(buffer) {
    const r = reader(buffer)
    const header = readHeader(r)
    const pose = readPose(r)
    const columnCount = r.uint32()
    const cellSize = { x: r.float64(), y: r.float64() }
    const rowStride = r.uint32()
    const cellStride = r.uint32()
    const count = r.sequenceLength()
    const fields = []
    for (let i = 0; i < count; i++) fields.push({ name: r.string(), offset: r.uint32(), type: r.uint8() })
    const data = r.uint8Array()
    return { header, pose, columnCount, cellSize, rowStride, cellStride, fields, data }
}

/**
 * Encode a foxglove_msgs/Grid.
 * @param {object} message Same shape as the result of decodeGridLayers.
 * @returns {Uint8Array}
 */
export function encodeGridLayers(message) {
    const w = new CdrWriter()
    writeHeader(w, message.header)
    writePose(w, message.pose)
    w.uint32(message.columnCount)
    w.float64(message.cellSize.x)
    w.float64(message.cellSize.y)
    w.uint32(message.rowStride)
    w.uint32(message.cellStride)
    w.sequenceLength(message.fields.length)
    for (const f of message.fields) {
        w.string(f.name)
        w.uint32(f.offset)
        w.uint8(f.type)
    }
    w.uint8Array(message.data, true)
    return w.data
}

/**
 * Read one named layer of a decoded Grid.
 * @param {object} layers Result of decodeGridLayers.
 * @param {string} name Field name.
 * @returns {Float32Array|null} One value per cell, row-major; null when the field is absent.
 */
export function readGridLayer(layers, name) {
    const field = layers.fields.find((f) => f.name === name)
    if (!field) return null
    const { columnCount, rowStride, cellStride, data } = layers
    const get = GRID_FIELD_GETTER[field.type]
    const rows = rowStride > 0 ? Math.floor(data.length / rowStride) : 0
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const values = new Float32Array(rows * columnCount)
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columnCount; col++) {
            values[row * columnCount + col] = get(view, row * rowStride + col * cellStride + field.offset)
        }
    }
    return values
}

function readStatusHead(r) {
    return { header: readHeader(r), resetStamp: readTime(r) }
}

function writeStatusHead(w, message) {
    writeHeader(w, message.header)
    writeTime(w, message.resetStamp)
}

const NO_POINT = Object.freeze({ x: NaN, y: NaN, z: NaN })
const NO_TIME = Object.freeze({ sec: 0, nanosec: 0 })
const MAX_ADVISORIES = 8
const COVARIANCE_LENGTH = 4

/** An `edgefirst_msgs/msg/Reason` that is no reason: code 0 and every other field unset. */
export const NO_REASON = Object.freeze({
    code: 0, subject: 0, motion: 0, side: 0, label: '', subjectId: 0, position: NO_POINT,
    distance: NaN, along: NaN, timeIn: NaN, timeOut: NaN, eta: NaN, value: NaN, limit: NaN,
})

function readReason(r) {
    return {
        code: r.uint16(),
        subject: r.uint8(),
        motion: r.uint8(),
        side: r.uint8(),
        label: r.string(),
        subjectId: r.uint32(),
        position: readVector(r),
        distance: r.float32(),
        along: r.float32(),
        timeIn: r.float32(),
        timeOut: r.float32(),
        eta: r.float32(),
        value: r.float32(),
        limit: r.float32(),
    }
}

function writeReason(w, reason) {
    w.uint16(reason.code)
    w.uint8(reason.subject)
    w.uint8(reason.motion)
    w.uint8(reason.side)
    w.string(reason.label)
    w.uint32(reason.subjectId)
    writeVector(w, reason.position)
    w.float32(reason.distance)
    w.float32(reason.along)
    w.float32(reason.timeIn)
    w.float32(reason.timeOut)
    w.float32(reason.eta)
    w.float32(reason.value)
    w.float32(reason.limit)
}

function readTarget(r) {
    return {
        header: readHeader(r),
        id: r.uint32(),
        state: r.uint8(),
        sources: r.uint8(),
        label: r.string(),
        confidence: r.float32(),
        trackId: r.uint32(),
        position: readVector(r),
        velocity: readVector(r),
        positionCovariance: Array.from({ length: COVARIANCE_LENGTH }, () => r.float32()),
        radius: r.float32(),
        standoff: r.float32(),
        unseen: r.float32(),
    }
}

function writeTarget(w, target) {
    writeHeader(w, target.header)
    w.uint32(target.id)
    w.uint8(target.state)
    w.uint8(target.sources)
    w.string(target.label)
    w.float32(target.confidence)
    w.uint32(target.trackId)
    writeVector(w, target.position)
    writeVector(w, target.velocity)
    for (const value of target.positionCovariance) w.float32(value)
    w.float32(target.radius)
    w.float32(target.standoff)
    w.float32(target.unseen)
}

const NO_TARGET = Object.freeze({
    header: Object.freeze({ stamp: NO_TIME, frameId: '' }), id: 0, state: 0, sources: 0, label: '', confidence: NaN,
    trackId: 0, position: NO_POINT, velocity: NO_POINT, positionCovariance: Object.freeze([NaN, NaN, NaN, NaN]),
    radius: NaN, standoff: NaN, unseen: NaN,
})

function whole(r, message) {
    if (r.decodedBytes !== r.byteLength) throw new RangeError('message length')
    return message
}

function either(buffer, withReasons, withoutReasons) {
    try {
        return whole(...withReasons(reader(buffer)))
    } catch (error) {
        if (!(error instanceof RangeError)) throw error
    }
    return whole(...withoutReasons(reader(buffer)))
}

const stateName = (code) => PLANNER_STATES[code] ?? PLANNER_STATES[PLANNER_STATE.UNKNOWN]

function readPlannerStatus(r) {
    const message = {
        ...readStatusHead(r),
        plans: r.uint32(),
        failedChecks: r.uint32(),
        inputsSkipped: r.uint32(),
        changes: r.uint32(),
        reroutes: r.uint32(),
        holds: r.uint32(),
        state: stateName(r.uint8()),
        length: r.float32(),
        cost: r.float32(),
        knownFreeLength: r.float32(),
        speedLimit: r.float32(),
        speedLimitTerm: r.uint8(),
        timeToCollision: r.float32(),
        cause: readReason(r),
        lastChange: readReason(r),
        lastChangeStamp: readTime(r),
    }
    const count = r.sequenceLength()
    if (count > MAX_ADVISORIES) throw new RangeError('advisories')
    message.advisories = Array.from({ length: count }, () => readReason(r))
    message.suggestedGoal = readVector(r)
    message.target = readTarget(r)
    return [r, message]
}

function readPlannerStatusWithoutReasons(r) {
    const head = { ...readStatusHead(r), plans: r.uint32(), failedChecks: r.uint32(), inputsSkipped: r.uint32() }
    const knownFreeLength = r.float32()
    const speedLimit = r.float32()
    const timeToCollision = r.float32()
    return [r, {
        ...head,
        changes: 0,
        reroutes: 0,
        holds: 0,
        state: stateName(r.uint8()),
        length: NaN,
        cost: NaN,
        knownFreeLength,
        speedLimit,
        speedLimitTerm: r.uint8(),
        timeToCollision,
        cause: NO_REASON,
        lastChange: NO_REASON,
        lastChangeStamp: null,
        advisories: [],
        suggestedGoal: NO_POINT,
        target: null,
    }]
}

/**
 * Decode an edgefirst_msgs/PlannerStatus CDR message, in its layout with reasons or the one without.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, resetStamp: object, plans: number, failedChecks: number, inputsSkipped: number,
 *   changes: number, reroutes: number, holds: number, state: string, length: number, cost: number,
 *   knownFreeLength: number, speedLimit: number, speedLimitTerm: number, timeToCollision: number, cause: object,
 *   lastChange: object, lastChangeStamp: (object|null), advisories: object[], suggestedGoal: object,
 *   target: (object|null)}}
 *   `header.stamp` is the stamp of the scan behind the grid the plan was last checked against. `state` is a
 *   PLANNER_STATES entry, 'unknown' for a code outside it. `length`, `cost` and `knownFreeLength` are metres,
 *   `speedLimit` m/s and `timeToCollision` seconds, each NaN when unknown. `speedLimitTerm` is the message's
 *   TERM_* code. `cause`, `lastChange` and each of `advisories` are reasons `{code, subject, motion, side, label,
 *   subjectId, position, distance, along, timeIn, timeOut, eta, value, limit}` with the message's CODE_*,
 *   SUBJECT_*, MOTION_* and SIDE_* codes; code 0 is no reason. `target` has the fields of edgefirst_msgs/Target.
 *   A message without reasons gives 0 for `changes`, `reroutes` and `holds`, NaN for `length` and `cost`,
 *   NO_REASON for `cause` and `lastChange`, no advisories, a NaN `suggestedGoal` and null for `lastChangeStamp`
 *   and `target`.
 * @throws {RangeError} When the bytes are neither layout.
 */
export function decodePlannerStatus(buffer) {
    return either(buffer, readPlannerStatus, readPlannerStatusWithoutReasons)
}

/**
 * Encode an edgefirst_msgs/PlannerStatus message in its layout with reasons.
 * @param {object} message Same shape as the result of decodePlannerStatus; `state` must be a PLANNER_STATES entry.
 *   An absent count is 0, an absent `length` or `cost` NaN, an absent reason NO_REASON, an absent or null
 *   `lastChangeStamp` zero, and an absent or null `target` one with state 0.
 * @returns {Uint8Array}
 */
export function encodePlannerStatus(message) {
    const w = new CdrWriter()
    writeStatusHead(w, message)
    w.uint32(message.plans)
    w.uint32(message.failedChecks)
    w.uint32(message.inputsSkipped)
    w.uint32(message.changes ?? 0)
    w.uint32(message.reroutes ?? 0)
    w.uint32(message.holds ?? 0)
    w.uint8(PLANNER_STATES.indexOf(message.state))
    w.float32(message.length ?? NaN)
    w.float32(message.cost ?? NaN)
    w.float32(message.knownFreeLength)
    w.float32(message.speedLimit)
    w.uint8(message.speedLimitTerm)
    w.float32(message.timeToCollision)
    writeReason(w, message.cause ?? NO_REASON)
    writeReason(w, message.lastChange ?? NO_REASON)
    writeTime(w, message.lastChangeStamp ?? NO_TIME)
    const advisories = message.advisories ?? []
    w.sequenceLength(advisories.length)
    for (const advisory of advisories) writeReason(w, advisory)
    writeVector(w, message.suggestedGoal ?? NO_POINT)
    writeTarget(w, message.target ?? NO_TARGET)
    return w.data
}

function readCostmapCounts(r) {
    return {
        ...readStatusHead(r),
        scansProcessed: r.uint32(),
        scansSkipped: r.uint32(),
        scansDropped: r.uint32(),
        classMisses: r.uint32(),
        conflicts: r.uint32(),
        flags: r.uint32(),
        trustedRange: r.float32(),
        poseSource: r.uint8(),
        sourceMode: r.uint8(),
        lidarHealth: r.uint8(),
        cameraHealth: r.uint8(),
        imuHealth: r.uint8(),
    }
}

function readCostmapStatus(r) {
    return [r, {
        ...readCostmapCounts(r),
        mapStamp: readTime(r),
        lastChange: readReason(r),
        lastChangeStamp: readTime(r),
        blindRange: r.float32(),
        tracks: r.uint32(),
    }]
}

function readCostmapStatusWithoutReasons(r) {
    return [r, { ...readCostmapCounts(r), mapStamp: null, lastChange: NO_REASON, lastChangeStamp: null, blindRange: NaN, tracks: 0 }]
}

/**
 * Decode an edgefirst_msgs/CostmapStatus CDR message, in its layout with reasons or the one without.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, resetStamp: object, scansProcessed: number, scansSkipped: number,
 *   scansDropped: number, classMisses: number, conflicts: number, flags: number, trustedRange: number,
 *   poseSource: number, sourceMode: number, lidarHealth: number, cameraHealth: number, imuHealth: number,
 *   mapStamp: (object|null), lastChange: object, lastChangeStamp: (object|null), blindRange: number,
 *   tracks: number}}
 *   `header.stamp` is the stamp of the source scan. `flags` is the message's FLAG_* bitmask. `trustedRange` and
 *   `blindRange` are metres, NaN when unknown. `poseSource`, `sourceMode` and the three health fields are the
 *   message's POSE_SOURCE_*, SOURCE_* and HEALTH_* codes. `mapStamp` is the time the map began and `lastChange`
 *   the reason it last began again, as in decodePlannerStatus. A message without reasons gives null for
 *   `mapStamp` and `lastChangeStamp`, NO_REASON for `lastChange`, NaN for `blindRange` and 0 for `tracks`.
 * @throws {RangeError} When the bytes are neither layout.
 */
export function decodeCostmapStatus(buffer) {
    return either(buffer, readCostmapStatus, readCostmapStatusWithoutReasons)
}

/**
 * Encode an edgefirst_msgs/CostmapStatus message in its layout with reasons.
 * @param {object} message Same shape as the result of decodeCostmapStatus. An absent or null stamp is zero, an
 *   absent `lastChange` NO_REASON, an absent `blindRange` NaN and an absent `tracks` 0.
 * @returns {Uint8Array}
 */
export function encodeCostmapStatus(message) {
    const w = new CdrWriter()
    writeStatusHead(w, message)
    w.uint32(message.scansProcessed)
    w.uint32(message.scansSkipped)
    w.uint32(message.scansDropped)
    w.uint32(message.classMisses)
    w.uint32(message.conflicts)
    w.uint32(message.flags)
    w.float32(message.trustedRange)
    w.uint8(message.poseSource)
    w.uint8(message.sourceMode)
    w.uint8(message.lidarHealth)
    w.uint8(message.cameraHealth)
    w.uint8(message.imuHealth)
    writeTime(w, message.mapStamp ?? NO_TIME)
    writeReason(w, message.lastChange ?? NO_REASON)
    writeTime(w, message.lastChangeStamp ?? NO_TIME)
    w.float32(message.blindRange ?? NaN)
    w.uint32(message.tracks ?? 0)
    return w.data
}

const NO_TWIST = Object.freeze({ linear: NO_POINT, angular: NO_POINT })

function readTwist(r) {
    return { linear: readVector(r), angular: readVector(r) }
}

function writeTwist(w, twist) {
    writeVector(w, twist.linear)
    writeVector(w, twist.angular)
}

/**
 * Decode an edgefirst_msgs/ControllerStatus CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {{header: object, resetStamp: object, stops: number, slowdowns: number, waits: number, blocks: number,
 *   mode: number, state: string, owner: number, robotMode: number, verdict: number, speedCapTerm: number,
 *   speedCap: number, freeDistance: number, crossTrackError: number, goalDistance: number, targetBearing: number,
 *   requested: object, sent: object, measured: object, reason: object}}
 *   `header.stamp` is the time of the control cycle. `state` is a CONTROLLER_STATES entry, 'unknown' for a code
 *   outside it. `mode`, `owner`, `robotMode`, `verdict` and `speedCapTerm` are the message's MODE_*, OWNER_*,
 *   ROBOT_MODE_*, VERDICT_* and TERM_* codes. `speedCap` is m/s, `freeDistance`, `crossTrackError` and
 *   `goalDistance` metres and `targetBearing` radians, each NaN when unknown. `requested`, `sent` and `measured`
 *   are twists `{linear: {x, y, z}, angular: {x, y, z}}` in m/s and rad/s, NaN when there is none. `reason` is a
 *   reason as decodePlannerStatus gives it.
 * @throws {RangeError} When the bytes are not the message.
 */
export function decodeControllerStatus(buffer) {
    const r = reader(buffer)
    return whole(r, {
        ...readStatusHead(r),
        stops: r.uint32(),
        slowdowns: r.uint32(),
        waits: r.uint32(),
        blocks: r.uint32(),
        mode: r.uint8(),
        state: CONTROLLER_STATES[r.uint8()] ?? CONTROLLER_STATES[CONTROLLER_STATE.UNKNOWN],
        owner: r.uint8(),
        robotMode: r.uint8(),
        verdict: r.uint8(),
        speedCapTerm: r.uint8(),
        speedCap: r.float32(),
        freeDistance: r.float32(),
        crossTrackError: r.float32(),
        goalDistance: r.float32(),
        targetBearing: r.float32(),
        requested: readTwist(r),
        sent: readTwist(r),
        measured: readTwist(r),
        reason: readReason(r),
    })
}

/**
 * Encode an edgefirst_msgs/ControllerStatus message.
 * @param {object} message Same shape as the result of decodeControllerStatus; `state` must be a
 *   CONTROLLER_STATES entry. An absent count or code is 0, an absent number NaN, an absent twist one of NaN and
 *   an absent reason NO_REASON.
 * @returns {Uint8Array}
 */
export function encodeControllerStatus(message) {
    const w = new CdrWriter()
    writeStatusHead(w, message)
    w.uint32(message.stops ?? 0)
    w.uint32(message.slowdowns ?? 0)
    w.uint32(message.waits ?? 0)
    w.uint32(message.blocks ?? 0)
    w.uint8(message.mode ?? 0)
    w.uint8(CONTROLLER_STATES.indexOf(message.state))
    w.uint8(message.owner ?? 0)
    w.uint8(message.robotMode ?? 0)
    w.uint8(message.verdict ?? 0)
    w.uint8(message.speedCapTerm ?? 0)
    w.float32(message.speedCap ?? NaN)
    w.float32(message.freeDistance ?? NaN)
    w.float32(message.crossTrackError ?? NaN)
    w.float32(message.goalDistance ?? NaN)
    w.float32(message.targetBearing ?? NaN)
    writeTwist(w, message.requested ?? NO_TWIST)
    writeTwist(w, message.sent ?? NO_TWIST)
    writeTwist(w, message.measured ?? NO_TWIST)
    writeReason(w, message.reason ?? NO_REASON)
    return w.data
}

/**
 * Encode a model info message carrying class labels; shapes, types and model strings are empty.
 * @param {{header: object, labels: string[]}} message
 * @returns {Uint8Array}
 */
export function encodeModelInfo(message) {
    const w = new CdrWriter()
    writeHeader(w, message.header)
    w.uint32Array(new Uint32Array(0), true)
    w.uint8(0)
    w.uint32Array(new Uint32Array(0), true)
    w.uint8(0)
    w.sequenceLength(message.labels.length)
    for (const label of message.labels) w.string(label)
    w.string('')
    w.string('')
    w.string('')
    return w.data
}

/**
 * Decode the class labels of a model info CDR message.
 * @param {ArrayBuffer} buffer
 * @returns {string[]}
 */
export function decodeModelLabels(buffer) {
    const r = reader(buffer)
    readHeader(r)
    r.uint32Array()
    r.uint8()
    r.uint32Array()
    r.uint8()
    return r.stringArray()
}

export const CODECS = {
    'costmap/costmap': { decode: decodeOccupancyGrid, encode: encodeOccupancyGrid },
    'costmap/obstacles': { decode: parsePointCloud2, encode: encodePointCloud2 },
    'fusion/lidar': { decode: parsePointCloud2, encode: encodePointCloud2 },
    'costmap/layers': { decode: decodeGridLayers, encode: encodeGridLayers },
    'costmap/status': { decode: decodeCostmapStatus, encode: encodeCostmapStatus },
    'costmap/pose': { decode: decodePoseStamped, encode: encodePoseStamped },
    'planner/plan': { decode: decodePath, encode: encodePath },
    'planner/corridor': { decode: decodePolygonStamped, encode: encodePolygonStamped },
    'planner/goal': { decode: decodePoseStamped, encode: encodePoseStamped },
    'planner/goal_pose': { decode: decodePoseStamped, encode: encodePoseStamped },
    'planner/status': { decode: decodePlannerStatus, encode: encodePlannerStatus },
    'controller/status': { decode: decodeControllerStatus, encode: encodeControllerStatus },
    tf: { decode: decodeTransformStamped, encode: encodeTransformStamped },
    tf_static: { decode: decodeTransformStamped, encode: encodeTransformStamped },
    'camera/info': { decode: decodeCameraInfo, encode: encodeCameraInfo },
    'model/info': { decode: decodeModelLabels, encode: encodeModelInfo },
}
