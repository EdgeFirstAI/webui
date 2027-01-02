// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
    decodeOccupancyGrid, encodeOccupancyGrid,
    decodePath, encodePath,
    decodePolygonStamped, encodePolygonStamped,
    decodePoseStamped, encodePoseStamped,
    decodeTransformStamped, encodeTransformStamped,
    decodeCameraInfo, encodeCameraInfo,
    encodePointCloud2,
    decodeGridLayers, encodeGridLayers, readGridLayer, GRID_FIELD_TYPE, AGE_NEVER,
    decodePlannerStatus, encodePlannerStatus, PLANNER_STATES, NO_REASON,
    decodeCostmapStatus, encodeCostmapStatus,
    decodeControllerStatus, encodeControllerStatus, CONTROLLER_STATES,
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

const picked = (message, like) => Object.fromEntries(Object.keys(like).map((key) => [key, message[key]]))

test('PlannerStatus decodes the edgefirst-schemas golden message', () => {
    const status = decodePlannerStatus(toArrayBuffer(PLANNER_STATUS_GOLDEN))
    assert.deepEqual(picked(status, goldenPlannerStatus), goldenPlannerStatus)
})

test('planner state names are indexed by the schema codes', () => {
    assert.deepEqual(PLANNER_STATES, [
        'unknown', 'no_goal', 'planning', 'following', 'replanning', 'no_path', 'goal_blocked', 'goal_refused', 'at_target',
    ])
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
    const status = decodeCostmapStatus(toArrayBuffer(COSTMAP_STATUS_GOLDEN))
    assert.deepEqual(picked(status, goldenCostmapStatus), goldenCostmapStatus)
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
        'planner/plan', 'planner/corridor', 'planner/goal', 'planner/goal_pose', 'planner/status', 'controller/status',
        'tf', 'tf_static', 'camera/info', 'model/info', 'fusion/lidar',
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

// edgefirst_msgs/PlannerStatus with reasons: the schemas' draft golden message.
const PLANNER_STATUS_REASONS_GOLDEN = fromHex(
    '00010000d202964915cd5b070b000000746573745f6672616d65000058ff9549'
    + 'f4010000590100000c0000000400000009000000030000000600000004000000'
    + '0000f04000001441000050400000403f02000000000020401400010401000000'
    + '07000000706572736f6e00001100000000000000000000000000f43f00000000'
    + '0000e0bf0000000000000000000020400000e03f0000003f0000504000000040'
    + '0000003e0000c03e290001010200000004000000636172000000000000000000'
    + '00000840000000000000f83f000000000000000000006040000040400000c07f'
    + '0000c07f0000c07f0000203f0000c07f78029649fa000000030000003c000102'
    + '0200000009000000666f726b6c69667400000000170000000000000000000000'
    + '0000164000000000000000c000000000000000000000b8400000a04000009040'
    + '0000e0400000c8400000c07f0000c07f3f000000000000000100000000000000'
    + '00000000000000000000f87f000000000000f87f000000000000f87f0000c07f'
    + '0000c07f0000c07f0000c07f0000c07f00002040000020414000020003000000'
    + '0600000067726173730000000000000000000000000000000000f87f00000000'
    + '0000f87f000000000000f87f0000c07f0000d0400000c07f0000c07f0000c07f'
    + '000020420000803f00000000000000000000124000000000000002c000000000'
    + '00000000c80296490065cd1d0b000000746573745f6672616d65000007000000'
    + '020a000007000000706572736f6e00000000603f110000000000000000000000'
    + '00000c40000000000000e8bf0000000000000000000000000000e03f00000000'
    + '0000c03f00000000000000000000803e0000803d000080bd0000003f0000c03e'
    + '0000c03f0000403f',
)

const PLANNER_STATUS_REASONS_EMPTY = fromHex(
    '0001000000000000000000000100000000000000000000000000000000000000'
    + '0000000000000000000000000000000000000000000000000000c07f0000c07f'
    + '0000c07f0000c07f000000000000c07f00000000000000000100000000000000'
    + '00000000000000000000f87f000000000000f87f000000000000f87f0000c07f'
    + '0000c07f0000c07f0000c07f0000c07f0000c07f0000c07f0000000000000000'
    + '010000000000000000000000000000000000f87f000000000000f87f00000000'
    + '0000f87f0000c07f0000c07f0000c07f0000c07f0000c07f0000c07f0000c07f'
    + '000000000000000000000000000000000000f87f000000000000f87f00000000'
    + '0000f87f00000000000000000100000000000000000000000000000001000000'
    + '000000000000c07f00000000000000000000f87f000000000000f87f00000000'
    + '0000f87f000000000000f87f000000000000f87f000000000000f87f0000c07f'
    + '0000c07f0000c07f0000c07f0000c07f0000c07f0000c07f',
)

// edgefirst_msgs/CostmapStatus with reasons: the schemas' draft golden message.
const COSTMAP_STATUS_REASONS_GOLDEN = fromHex(
    '00010000d202964915cd5b070b000000746573745f6672616d65000058ff9549'
    + 'f4010000b004000007000000030000000b0000002a000000050000000000b040'
    + '0301010203000000bcff9549ee0200006600070000000000090000006f646f6d'
    + '657472790000000000000000000000000000f87f000000000000f87f00000000'
    + '0000f87f0000c07f0000c07f0000c07f0000c07f0000c07f0000c03f0000803f'
    + '78029649fa0000000000603f05000000',
)

const COSTMAP_STATUS_REASONS_EMPTY = fromHex(
    '0001000000000000000000000100000000000000000000000000000000000000'
    + '00000000000000000000000000000000000000000000c07f0000000000000000'
    + '0000000000000000000000000000000001000000000000000000000000000000'
    + '0000f87f000000000000f87f000000000000f87f0000c07f0000c07f0000c07f'
    + '0000c07f0000c07f0000c07f0000c07f00000000000000000000c07f00000000',
)

const changeStamp = { sec: 1234567800, nanosec: 250 }

/** Offset of the state byte in a PlannerStatus with reasons whose frame id is empty. */
const stateOffset = () => 4 + 8 + 4 + 1 + 3 + 8 + 6 * 4

test('PlannerStatus with reasons decodes the golden message', () => {
    const status = decodePlannerStatus(toArrayBuffer(PLANNER_STATUS_REASONS_GOLDEN))
    assert.deepEqual(status.header, goldenHeader)
    assert.deepEqual(status.resetStamp, goldenResetStamp)
    assert.deepEqual(
        [status.plans, status.failedChecks, status.inputsSkipped, status.changes, status.reroutes, status.holds],
        [345, 12, 4, 9, 3, 6],
    )
    assert.equal(status.state, 'replanning')
    assert.deepEqual(
        [status.length, status.cost, status.knownFreeLength, status.speedLimit, status.speedLimitTerm, status.timeToCollision],
        [7.5, 9.25, 3.25, 0.75, 2, 2.5],
    )
    assert.deepEqual(status.cause, {
        code: 20, subject: 1, motion: 4, side: 1, label: 'person', subjectId: 17, position: { x: 1.25, y: -0.5, z: 0 },
        distance: 2.5, along: 1.75, timeIn: 0.5, timeOut: 3.25, eta: 2, value: 0.125, limit: 0.375,
    })
    assert.deepEqual(
        [status.lastChange.code, status.lastChange.subject, status.lastChange.label, status.lastChange.value],
        [41, 1, 'car', 0.625],
    )
    assert.deepEqual(status.lastChangeStamp, changeStamp)
    assert.deepEqual(status.advisories.map((a) => [a.code, a.label]), [[60, 'forklift'], [63, ''], [64, 'grass']])
    assert.deepEqual(status.suggestedGoal, { x: 4.5, y: -2.25, z: 0 })
    const { target } = status
    assert.deepEqual(
        [target.header.frameId, target.id, target.state, target.sources, target.label, target.confidence, target.trackId],
        ['test_frame', 7, 2, 10, 'person', 0.875, 17],
    )
    assert.deepEqual(target.position, { x: 3.5, y: -0.75, z: 0 })
    assert.deepEqual(target.velocity, { x: 0.5, y: 0.125, z: 0 })
    assert.deepEqual([...target.positionCovariance], [0.25, 0.0625, -0.0625, 0.5])
    assert.deepEqual([target.radius, target.standoff, target.unseen], [0.375, 1.5, 0.75])
})

test('PlannerStatus with reasons encodes to the golden messages', () => {
    for (const golden of [PLANNER_STATUS_REASONS_GOLDEN, PLANNER_STATUS_REASONS_EMPTY]) {
        const status = decodePlannerStatus(toArrayBuffer(golden))
        assert.deepEqual(Array.from(encodePlannerStatus(status)), Array.from(golden))
    }
})

test('an empty PlannerStatus with reasons has no reason', () => {
    const status = decodePlannerStatus(toArrayBuffer(PLANNER_STATUS_REASONS_EMPTY))
    assert.equal(status.cause.code, 0)
    assert.equal(status.lastChange.code, 0)
    assert.deepEqual(status.advisories, [])
    assert.equal(status.target.state, 0)
})

test('PlannerStatus without reasons decodes with no reason', () => {
    const status = decodePlannerStatus(toArrayBuffer(PLANNER_STATUS_GOLDEN))
    assert.equal(status.plans, 345)
    assert.equal(status.state, 'replanning')
    assert.equal(status.knownFreeLength, 3.25)
    assert.deepEqual(status.cause, NO_REASON)
    assert.deepEqual(status.lastChange, NO_REASON)
    assert.deepEqual(status.advisories, [])
    assert.ok(Number.isNaN(status.length))
    assert.equal(status.target, null)
})

test('the planner states of the layout with reasons have names', () => {
    for (const [code, name] of [[7, 'goal_refused'], [8, 'at_target']]) {
        const bytes = Uint8Array.from(PLANNER_STATUS_REASONS_EMPTY)
        bytes[stateOffset()] = code
        assert.equal(decodePlannerStatus(toArrayBuffer(bytes)).state, name)
    }
})

test('a PlannerStatus cut short in either layout does not decode', () => {
    for (const golden of [PLANNER_STATUS_REASONS_GOLDEN, PLANNER_STATUS_GOLDEN]) {
        for (const length of [golden.length - 1, golden.length - 9, Math.floor(golden.length / 2), 30]) {
            assert.throws(() => decodePlannerStatus(toArrayBuffer(golden.slice(0, length))), `${golden.length} cut to ${length}`)
        }
    }
})

test('CostmapStatus with reasons decodes the golden message', () => {
    const status = decodeCostmapStatus(toArrayBuffer(COSTMAP_STATUS_REASONS_GOLDEN))
    assert.deepEqual(picked(status, goldenCostmapStatus), goldenCostmapStatus)
    assert.deepEqual(status.mapStamp, { sec: 1234567100, nanosec: 750 })
    assert.deepEqual([status.lastChange.code, status.lastChange.subject, status.lastChange.label, status.lastChange.value, status.lastChange.limit],
        [102, 7, 'odometry', 1.5, 1])
    assert.deepEqual(status.lastChangeStamp, changeStamp)
    assert.equal(status.blindRange, 0.875)
    assert.equal(status.tracks, 5)
})

test('CostmapStatus with reasons encodes to the golden messages', () => {
    for (const golden of [COSTMAP_STATUS_REASONS_GOLDEN, COSTMAP_STATUS_REASONS_EMPTY]) {
        const status = decodeCostmapStatus(toArrayBuffer(golden))
        assert.deepEqual(Array.from(encodeCostmapStatus(status)), Array.from(golden))
    }
})

test('CostmapStatus without reasons decodes with no reason', () => {
    const status = decodeCostmapStatus(toArrayBuffer(COSTMAP_STATUS_GOLDEN))
    assert.equal(status.scansProcessed, 1200)
    assert.equal(status.imuHealth, 3)
    assert.deepEqual(status.lastChange, NO_REASON)
    assert.equal(status.mapStamp, null)
    assert.ok(Number.isNaN(status.blindRange))
})

test('a CostmapStatus cut short in either layout does not decode', () => {
    for (const golden of [COSTMAP_STATUS_REASONS_GOLDEN, COSTMAP_STATUS_GOLDEN]) {
        for (const length of [golden.length - 1, golden.length - 5, Math.floor(golden.length / 2), 30]) {
            assert.throws(() => decodeCostmapStatus(toArrayBuffer(golden.slice(0, length))), `${golden.length} cut to ${length}`)
        }
    }
})

const statusPayloads = JSON.parse(readFileSync(new URL('./fixtures/statusPayloads.json', import.meta.url), 'utf8'))
const payload = (name) => fromHex(statusPayloads[name].hex)
const plannerPayload = (name) => decodePlannerStatus(toArrayBuffer(payload(name)))
const costmapPayload = (name) => decodeCostmapStatus(toArrayBuffer(payload(name)))
const controllerPayload = (name) => decodeControllerStatus(toArrayBuffer(payload(name)))
const STATUS_CODECS = {
    PlannerStatus: [decodePlannerStatus, encodePlannerStatus],
    CostmapStatus: [decodeCostmapStatus, encodeCostmapStatus],
    ControllerStatus: [decodeControllerStatus, encodeControllerStatus],
}

test('status payloads from the navigation services re-encode to the same bytes', () => {
    for (const [name, { type }] of Object.entries(statusPayloads)) {
        const bytes = payload(name)
        const [decode, encode] = STATUS_CODECS[type.split('/').at(-1)]
        assert.deepEqual(Array.from(encode(decode(toArrayBuffer(bytes)))), Array.from(bytes), name)
    }
})

test('a planner payload that follows a path has no cause and the reason the path opened', () => {
    const status = plannerPayload('planner_following')
    assert.equal(status.header.frameId, 'base_footprint')
    assert.deepEqual([status.state, status.plans, status.changes], ['following', 12, 1])
    assert.deepEqual([status.cost, status.knownFreeLength], [4.25, 4])
    assert.ok(Math.abs(status.length - 4.0616) < 1e-4)
    assert.equal(status.cause.code, 0)
    assert.equal(status.lastChange.code, 43)
    assert.deepEqual(status.lastChangeStamp, { sec: 98, nanosec: 250000000 })
    assert.deepEqual(status.advisories, [])
    assert.equal(status.target.state, 0)
})

test('a planner payload blocked by a person names the person in its cause', () => {
    const status = plannerPayload('planner_replanning_blocked')
    assert.deepEqual([status.state, status.failedChecks, status.changes, status.length], ['replanning', 1, 2, 2])
    assert.deepEqual([status.cause.code, status.cause.subject, status.cause.label], [20, 1, 'person'])
    assert.deepEqual([status.lastChange.code, status.lastChange.label, status.lastChange.value], [44, 'person', 2.5])
})

test('a planner payload rerouted round a person says so in its last change', () => {
    const status = plannerPayload('planner_rerouted')
    assert.deepEqual([status.state, status.reroutes, status.cause.code], ['following', 1, 0])
    assert.deepEqual(
        [status.lastChange.code, status.lastChange.subject, status.lastChange.label, status.lastChange.value],
        [41, 1, 'person', 0.5],
    )
})

test('a planner payload with unseen floor ahead carries the advisory', () => {
    const status = plannerPayload('planner_unseen_ahead')
    assert.equal(status.knownFreeLength, 2.5)
    assert.deepEqual(status.advisories.map((a) => [a.code, a.subject, a.value]), [[69, 4, 2.5]])
})

test('a planner payload for a refused goal has the state and the cause', () => {
    const status = plannerPayload('planner_goal_refused')
    assert.equal(status.state, 'goal_refused')
    assert.equal(status.cause.code, 3)
    assert.ok(Number.isNaN(status.length) && Number.isNaN(status.cost))
    assert.deepEqual([status.lastChange.code, status.lastChangeStamp], [0, { sec: 0, nanosec: 0 }])
})

test('a costmap payload with a map has the time the map began and why', () => {
    const status = costmapPayload('costmap_with_map')
    assert.deepEqual([status.header.frameId, status.scansProcessed, status.poseSource], ['odom', 250, 1])
    assert.deepEqual(status.mapStamp, { sec: 75, nanosec: 500000000 })
    assert.deepEqual([status.lastChange.code, status.lastChangeStamp], [101, { sec: 75, nanosec: 500000000 }])
    assert.ok(Number.isNaN(status.blindRange))
    assert.equal(status.tracks, 0)
})

test('a costmap payload without a map has a zero map time and no reason', () => {
    const status = costmapPayload('costmap_without_map')
    assert.deepEqual([status.header.frameId, status.scansProcessed, status.poseSource], ['base_footprint', 1, 3])
    assert.deepEqual([status.mapStamp, status.lastChange.code], [{ sec: 0, nanosec: 0 }, 0])
})

test('a planner payload with no opening has the width needed and no width found', () => {
    const status = plannerPayload('planner_no_opening')
    assert.equal(status.state, 'no_path')
    assert.deepEqual([status.cause.code, status.cause.subject, status.cause.label], [21, 1, ''])
    assert.ok(Number.isNaN(status.cause.value))
    assert.ok(Math.abs(status.cause.limit - 0.1) < 1e-6)
    assert.deepEqual([status.lastChange.code, status.lastChange.subject], [44, 1])
    assert.ok(Math.abs(status.lastChange.value - 5.72) < 0.01)
    assert.ok(Math.abs(status.length - 1.48) < 0.01)
})

test('a planner payload for a goal a person stands on names the person', () => {
    const status = plannerPayload('planner_goal_blocked_person')
    assert.equal(status.state, 'goal_blocked')
    assert.deepEqual([status.cause.code, status.cause.subject, status.cause.label], [4, 1, 'person'])
    assert.deepEqual([status.lastChange.code, status.lastChange.label], [44, 'person'])
    assert.ok(Math.abs(status.length - 5.84) < 0.01)
})

test('a planner payload for a goal beyond the grid has the distance left and the unseen floor ahead', () => {
    const status = plannerPayload('planner_goal_beyond_grid')
    assert.equal(status.state, 'goal_blocked')
    assert.deepEqual([status.cause.code, status.cause.subject], [6, 6])
    assert.ok(Math.abs(status.cause.value - 10.05) < 0.01)
    assert.deepEqual(status.advisories.map((a) => a.code), [69])
    assert.ok(Math.abs(status.advisories[0].value - 15.37) < 0.01)
    assert.ok(Math.abs(status.length - 20.04) < 0.01)
    assert.ok(Math.abs(status.knownFreeLength - 15.37) < 0.01)
})

test('a planner payload with the view obstructed blames the sensor', () => {
    const status = plannerPayload('planner_view_obstructed')
    assert.equal(status.state, 'no_path')
    assert.deepEqual([status.cause.code, status.cause.subject], [23, 7])
    assert.deepEqual([status.lastChange.code, status.lastChange.subject], [44, 7])
    assert.ok(Number.isNaN(status.length))
})

test('controller state names follow the state codes', () => {
    assert.deepEqual(CONTROLLER_STATES, [
        'unknown', 'idle', 'following', 'yielding', 'blocked', 'arrived', 'paused', 'holding', 'at_passage',
    ])
})

test('the controller status is a codec of the controller status key', () => {
    assert.equal(CODECS['controller/status'].decode, decodeControllerStatus)
    assert.equal(CODECS['controller/status'].encode, encodeControllerStatus)
})

test('an idle controller payload has no command, no distances and no reason', () => {
    const status = controllerPayload('controller_idle')
    assert.equal(status.header.frameId, 'base_link')
    assert.deepEqual([status.stops, status.slowdowns, status.waits, status.blocks], [0, 0, 0, 0])
    assert.deepEqual([status.mode, status.state, status.owner, status.robotMode, status.verdict, status.speedCapTerm], [2, 'idle', 0, 2, 0, 0])
    for (const value of [status.speedCap, status.freeDistance, status.crossTrackError, status.goalDistance, status.targetBearing]) {
        assert.ok(Number.isNaN(value))
    }
    assert.ok(Number.isNaN(status.sent.linear.x) && Number.isNaN(status.sent.angular.z))
    assert.equal(status.reason.code, 0)
})

test('a following controller payload has the command sent and the distance to the goal', () => {
    const status = controllerPayload('controller_following')
    assert.deepEqual([status.state, status.owner, status.robotMode, status.verdict, status.speedCapTerm], ['following', 1, 2, 1, 3])
    assert.deepEqual([status.sent.linear.x, status.speedCap], [0, 0])
    assert.ok(Math.abs(status.sent.angular.z - 0.05) < 1e-6)
    assert.ok(Math.abs(status.goalDistance - 2.022) < 1e-3)
    assert.ok(Math.abs(status.crossTrackError - 0.081) < 1e-3)
    assert.equal(status.reason.code, 0)
})

test('a controller payload stopped by the guard names an obstacle', () => {
    const status = controllerPayload('controller_stopped_obstacle')
    assert.deepEqual([status.state, status.verdict, status.reason.code, status.reason.subject], ['following', 3, 80, 1])
    assert.equal(status.sent.linear.x, 0)
    assert.ok(Math.abs(status.reason.value - 0.075) < 1e-6 && Math.abs(status.reason.limit - 0.115) < 1e-3)
})

test('a controller payload under an operator stop has the stop as owner and reason', () => {
    const status = controllerPayload('controller_operator_stop')
    assert.deepEqual([status.state, status.owner, status.robotMode, status.reason.code], ['idle', 4, 3, 87])
})

test('a controller payload without a path carries the cause of the planner', () => {
    const status = controllerPayload('controller_blocked_no_path')
    assert.deepEqual([status.state, status.reason.code, status.reason.subject], ['blocked', 22, 1])
})

test('a controller payload without progress has the distance moved and the distance required', () => {
    const status = controllerPayload('controller_no_progress')
    assert.deepEqual([status.state, status.reason.code], ['blocked', 89])
    assert.ok(status.reason.value < status.reason.limit)
    assert.ok(Math.abs(status.reason.limit - 0.3) < 1e-6)
})

test('an arrived controller payload has the reason and a goal close by', () => {
    const status = controllerPayload('controller_arrived')
    assert.deepEqual([status.state, status.speedCapTerm, status.reason.code], ['arrived', 5, 90])
    assert.ok(status.goalDistance < 0.2)
})

test('a controller payload from a unit without a robot has an unknown robot mode', () => {
    const status = controllerPayload('controller_robot_offline')
    assert.deepEqual([status.mode, status.state, status.robotMode, status.reason.code], [2, 'idle', 0, 0])
})

test('a ControllerStatus with a state code outside the table is unknown', () => {
    const bytes = payload('controller_idle')
    bytes[53] = 200
    assert.equal(decodeControllerStatus(toArrayBuffer(bytes)).state, 'unknown')
})

test('a ControllerStatus cut short or with bytes left over does not decode', () => {
    const bytes = payload('controller_following')
    assert.throws(() => decodeControllerStatus(toArrayBuffer(bytes.subarray(0, bytes.length - 4))), RangeError)
    const longer = new Uint8Array(bytes.length + 4)
    longer.set(bytes)
    assert.throws(() => decodeControllerStatus(toArrayBuffer(longer)), RangeError)
})

test('a ControllerStatus with absent fields encodes as one with nothing known', () => {
    const header = { stamp: { sec: 5, nanosec: 0 }, frameId: 'base_link' }
    const decoded = decodeControllerStatus(toArrayBuffer(encodeControllerStatus({ header, resetStamp: { sec: 1, nanosec: 0 }, state: 'paused' })))
    assert.deepEqual([decoded.mode, decoded.state, decoded.owner, decoded.robotMode, decoded.verdict, decoded.stops], [0, 'paused', 0, 0, 0, 0])
    assert.ok(Number.isNaN(decoded.speedCap) && Number.isNaN(decoded.measured.angular.z))
    assert.deepEqual(decoded.reason, NO_REASON)
})
