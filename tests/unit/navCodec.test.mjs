// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    decodeOccupancyGrid, encodeOccupancyGrid,
    decodePath, encodePath,
    decodePolygonStamped, encodePolygonStamped,
    decodePoseStamped, encodePoseStamped,
    decodeTransformStamped, encodeTransformStamped,
    decodeCameraInfo, encodeCameraInfo,
    encodePointCloud2,
    decodeGridLayers, encodeGridLayers, readGridLayer, GRID_FIELD_TYPE, AGE_NEVER,
    decodePlannerStatus, encodePlannerStatus, PLANNER_STATES,
    decodeCostmapStatus, encodeCostmapStatus,
    encodeModelInfo, decodeModelLabels,
    CODECS,
} from '../../src/js/navCodec.js'
import { parsePointCloud2, readField } from '../../src/js/pointcloud2.js'
import ModelInfo from '../../src/js/modelInfo.js'
import { POINT_FIELD_DATATYPE } from '../../src/js/vocabulary.js'

const { FLOAT32, UINT16 } = POINT_FIELD_DATATYPE

const header = { stamp: { sec: 1700000000, nanosec: 500000000 }, frameId: 'base_footprint' }
const pose = {
    position: { x: 1.5, y: -2.25, z: 0 },
    orientation: { x: 0, y: 0, z: 0.5, w: 0.875 },
}

const toArrayBuffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (byte) => parseInt(byte, 16))

test('round trip OccupancyGrid', () => {
    const message = {
        header,
        info: {
            mapLoadTime: { sec: 1700000000, nanosec: 250000000 },
            resolution: Math.fround(0.1),
            width: 3,
            height: 2,
            origin: {
                position: { x: -2, y: -10, z: 0 },
                orientation: { x: 0, y: 0, z: 0, w: 1 },
            },
        },
        data: Int8Array.of(0, 50, 100, -1, 98, 0),
    }
    const decoded = decodeOccupancyGrid(toArrayBuffer(encodeOccupancyGrid(message)))
    assert.deepEqual({ ...decoded, data: Array.from(decoded.data) }, { ...message, data: Array.from(message.data) })
    assert.ok(decoded.data instanceof Int8Array)
})

test('round trip Path', () => {
    const message = { header, poses: [{ header, pose }, { header, pose: { ...pose, position: { x: 3, y: 4, z: 5 } } }] }
    assert.deepEqual(decodePath(toArrayBuffer(encodePath(message))), message)
})

test('round trip Path with no poses', () => {
    const message = { header, poses: [] }
    assert.deepEqual(decodePath(toArrayBuffer(encodePath(message))), message)
})

test('round trip PolygonStamped', () => {
    const message = { header, points: [{ x: 1, y: 2, z: 0 }, { x: -0.5, y: 0.25, z: 3 }] }
    assert.deepEqual(decodePolygonStamped(toArrayBuffer(encodePolygonStamped(message))), message)
})

test('round trip PoseStamped', () => {
    const message = { header, pose }
    assert.deepEqual(decodePoseStamped(toArrayBuffer(encodePoseStamped(message))), message)
})

const transform = {
    header,
    childFrameId: 'radar',
    translation: { x: 0.1, y: -0.2, z: 0.3 },
    rotation: { x: 0, y: 0, z: 0.5, w: 0.875 },
}

test('round trip TransformStamped', () => {
    assert.deepEqual(decodeTransformStamped(toArrayBuffer(encodeTransformStamped(transform))), transform)
})

// A `tf` message published by edgefirst-costmap.
const COSTMAP_TF = fromHex(
    '00010000f0b2226b2276f2140a000000626173655f6c696e6b0000000f000000'
    + '626173655f666f6f747072696e740000000000000000006064c5b23f00000040'
    + 'f5d0b2bf00000020b392f4bf2e52416137329dbf2a120b2745209dbf00000000'
    + '00000080acac2d915af9ef3f',
)

test('tf decodes one transform per message, as edgefirst-costmap publishes it', () => {
    const decoded = CODECS.tf.decode(toArrayBuffer(COSTMAP_TF))
    assert.deepEqual(decoded.header, { stamp: { sec: 1797436144, nanosec: 351434274 }, frameId: 'base_link' })
    assert.equal(decoded.childFrameId, 'base_footprint')
    assert.ok(decoded.translation.z < -1 && decoded.translation.z > -1.5, `${decoded.translation.z}`)
    const { x, y, z, w } = decoded.rotation
    assert.ok(Math.abs(Math.hypot(x, y, z, w) - 1) < 1e-6)
})

test('round trip CameraInfo', () => {
    const message = {
        header,
        height: 1080,
        width: 1920,
        distortionModel: 'plumb_bob',
        d: Float64Array.of(0.1, -0.2, 0, 0, 0.05),
        k: Float64Array.of(1000, 0, 960, 0, 1000, 540, 0, 0, 1),
        r: Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1),
        p: Float64Array.of(1000, 0, 960, 0, 0, 1000, 540, 0, 0, 0, 1, 0),
        binningX: 1,
        binningY: 2,
        roi: { xOffset: 4, yOffset: 8, height: 100, width: 200, doRectify: true },
    }
    const decoded = decodeCameraInfo(toArrayBuffer(encodeCameraInfo(message)))
    const plain = (m) => ({
        ...m, d: Array.from(m.d), k: Array.from(m.k), r: Array.from(m.r), p: Array.from(m.p),
    })
    assert.deepEqual(plain(decoded), plain(message))
})

const points = [
    { x: 1.5, y: -2, z: 0.25, vision_class: 3 },
    { x: -4, y: 8, z: 1, vision_class: 7 },
]
const cloud = (names) => ({
    header,
    fields: names.map((name) => ({ name, datatype: name === 'vision_class' ? UINT16 : FLOAT32, count: 1 })),
    points,
})

test('point cloud fields are read by name in any order', () => {
    const read = (names) => {
        const parsed = parsePointCloud2(toArrayBuffer(encodePointCloud2(cloud(names))))
        return points.map((_, i) => Object.fromEntries(
            ['x', 'y', 'z', 'vision_class'].map((n) => [n, readField(parsed, i, parsed.fieldMap[n])]),
        ))
    }
    const expected = read(['x', 'y', 'z', 'vision_class'])
    assert.deepEqual(expected, points)
    assert.deepEqual(read(['vision_class', 'z', 'y', 'x']), expected)
})

test('encoded point cloud packs offsets in field order', () => {
    const parsed = parsePointCloud2(toArrayBuffer(encodePointCloud2(cloud(['vision_class', 'x']))))
    assert.equal(parsed.fieldMap.vision_class.offset, 0)
    assert.equal(parsed.fieldMap.x.offset, 2)
    assert.equal(parsed.pointStep, 6)
    assert.equal(parsed.totalPoints, 2)
    assert.equal(readField(parsed, 1, parsed.fieldMap.x), -4)
    assert.equal(readField(parsed, 1, parsed.fieldMap.vision_class), 7)
})

test('parsePointCloud2 returns the header', () => {
    const parsed = parsePointCloud2(toArrayBuffer(encodePointCloud2(cloud(['x', 'y', 'z']))))
    assert.deepEqual(parsed.header, header)
})

const layerCells = (values) => {
    const data = new Uint8Array(values.length * 5)
    const view = new DataView(data.buffer)
    values.forEach(([state, age], i) => {
        view.setUint8(i * 5, state)
        view.setFloat32(i * 5 + 1, age, true)
    })
    return data
}

const gridMessage = {
    header,
    pose,
    columnCount: 2,
    cellSize: { x: 0.1, y: 0.2 },
    rowStride: 10,
    cellStride: 5,
    fields: [
        { name: 'state', offset: 0, type: GRID_FIELD_TYPE.UINT8 },
        { name: 'age', offset: 1, type: GRID_FIELD_TYPE.FLOAT32 },
    ],
    data: layerCells([[1, 0], [2, 1.5], [0, AGE_NEVER], [3, 12]]),
}

test('round trip Grid layers', () => {
    const decoded = decodeGridLayers(toArrayBuffer(encodeGridLayers(gridMessage)))
    assert.deepEqual({ ...decoded, data: Array.from(decoded.data) }, { ...gridMessage, data: Array.from(gridMessage.data) })
    assert.ok(decoded.data instanceof Uint8Array)
})

test('readGridLayer returns one value per cell in row-major order', () => {
    const layers = decodeGridLayers(toArrayBuffer(encodeGridLayers(gridMessage)))
    assert.deepEqual(Array.from(readGridLayer(layers, 'age')), [0, 1.5, AGE_NEVER, 12])
    assert.deepEqual(Array.from(readGridLayer(layers, 'state')), [1, 2, 0, 3])
    assert.equal(readGridLayer(layers, 'permanence'), null)
})

// edgefirst-schemas v4.2.0 testdata/cdr/edgefirst_msgs/PlannerStatus.cdr
const PLANNER_STATUS_GOLDEN = fromHex(
    '00010000d202964915cd5b070b000000'
    + '746573745f6672616d65000058ff9549'
    + 'f4010000590100000c00000004000000'
    + '000050400000403f000020400402',
)

// edgefirst-schemas v4.2.0 testdata/cdr/edgefirst_msgs/CostmapStatus.cdr
const COSTMAP_STATUS_GOLDEN = fromHex(
    '00010000d202964915cd5b070b000000'
    + '746573745f6672616d65000058ff9549'
    + 'f4010000b00400000700000003000000'
    + '0b0000002a000000050000000000b040'
    + '0301010203',
)

const goldenHeader = { stamp: { sec: 1234567890, nanosec: 123456789 }, frameId: 'test_frame' }
const goldenResetStamp = { sec: 1234567000, nanosec: 500 }

const goldenPlannerStatus = {
    header: goldenHeader,
    resetStamp: goldenResetStamp,
    plans: 345,
    failedChecks: 12,
    inputsSkipped: 4,
    knownFreeLength: 3.25,
    speedLimit: 0.75,
    timeToCollision: 2.5,
    state: 'replanning',
    speedLimitTerm: 2,
}

const goldenCostmapStatus = {
    header: goldenHeader,
    resetStamp: goldenResetStamp,
    scansProcessed: 1200,
    scansSkipped: 7,
    scansDropped: 3,
    classMisses: 11,
    conflicts: 42,
    flags: 5,
    trustedRange: 5.5,
    poseSource: 3,
    sourceMode: 1,
    lidarHealth: 1,
    cameraHealth: 2,
    imuHealth: 3,
}

const plannerStatusIn = (state) => ({ ...goldenPlannerStatus, state })

test('PlannerStatus decodes the edgefirst-schemas golden message', () => {
    assert.deepEqual(decodePlannerStatus(toArrayBuffer(PLANNER_STATUS_GOLDEN)), goldenPlannerStatus)
})

test('PlannerStatus encodes to the edgefirst-schemas golden message', () => {
    assert.deepEqual(Array.from(encodePlannerStatus(goldenPlannerStatus)), Array.from(PLANNER_STATUS_GOLDEN))
})

test('planner state names are indexed by the schema codes', () => {
    assert.deepEqual(PLANNER_STATES, ['unknown', 'no_goal', 'planning', 'following', 'replanning', 'no_path', 'goal_blocked'])
})

test('every planner state survives a round trip', () => {
    for (const state of PLANNER_STATES) {
        assert.equal(decodePlannerStatus(toArrayBuffer(encodePlannerStatus(plannerStatusIn(state)))).state, state)
    }
})

test('a planner state code outside the schema decodes to unknown', () => {
    const buffer = toArrayBuffer(encodePlannerStatus(plannerStatusIn('no_goal')))
    const next = encodePlannerStatus(plannerStatusIn('planning'))
    const stateOffset = new Uint8Array(buffer).findIndex((byte, i) => byte !== next[i])
    new DataView(buffer).setUint8(stateOffset, 200)
    assert.equal(decodePlannerStatus(buffer).state, 'unknown')
})

test('PlannerStatus keeps NaN for an unknown scalar', () => {
    const message = { ...goldenPlannerStatus, knownFreeLength: NaN, speedLimit: NaN, timeToCollision: NaN }
    const decoded = decodePlannerStatus(toArrayBuffer(encodePlannerStatus(message)))
    assert.ok(Number.isNaN(decoded.knownFreeLength))
    assert.ok(Number.isNaN(decoded.speedLimit))
    assert.ok(Number.isNaN(decoded.timeToCollision))
})

test('CostmapStatus decodes the edgefirst-schemas golden message', () => {
    assert.deepEqual(decodeCostmapStatus(toArrayBuffer(COSTMAP_STATUS_GOLDEN)), goldenCostmapStatus)
})

test('CostmapStatus encodes to the edgefirst-schemas golden message', () => {
    assert.deepEqual(Array.from(encodeCostmapStatus(goldenCostmapStatus)), Array.from(COSTMAP_STATUS_GOLDEN))
})

test('encoded model info carries the labels the model info parser reads', () => {
    const labels = ['background', 'person', 'forklift']
    const buffer = toArrayBuffer(encodeModelInfo({ header, labels }))
    assert.deepEqual(decodeModelLabels(buffer), labels)
    const info = Object.create(ModelInfo)
    info._listeners = []
    info._parse(buffer)
    assert.deepEqual(info.labels, labels)
})

test('CODECS has a decoder and an encoder for every key', () => {
    const keys = [
        'costmap/costmap', 'costmap/pose', 'costmap/obstacles', 'costmap/layers', 'costmap/status',
        'planner/plan', 'planner/corridor', 'planner/goal', 'planner/goal_pose', 'planner/status',
        'tf', 'tf_static', 'camera/info', 'model/info',
    ]
    assert.deepEqual(Object.keys(CODECS).sort(), [...keys].sort())
    for (const key of keys) {
        assert.equal(typeof CODECS[key].decode, 'function', key)
        assert.equal(typeof CODECS[key].encode, 'function', key)
    }
})

test('CODECS round trips a message for each topic', () => {
    const transform = { header, childFrameId: 'camera', translation: { x: 1, y: 2, z: 3 }, rotation: pose.orientation }
    const cloudMessage = cloud(['x', 'y', 'z'])
    const cases = {
        'tf_static': transform,
        'tf': transform,
        'planner/goal_pose': { header, pose },
        'planner/goal': { header, pose },
        'costmap/obstacles': cloudMessage,
    }
    for (const [key, message] of Object.entries(cases)) {
        const decoded = CODECS[key].decode(toArrayBuffer(CODECS[key].encode(message)))
        assert.deepEqual(decoded.header, header, key)
    }
    const labels = CODECS['model/info'].decode(toArrayBuffer(CODECS['model/info'].encode({ header, labels: ['a', 'b'] })))
    assert.deepEqual(labels, ['a', 'b'])
    const obstacles = CODECS['costmap/obstacles'].decode(toArrayBuffer(CODECS['costmap/obstacles'].encode(cloudMessage)))
    assert.equal(obstacles.totalPoints, points.length)
})
