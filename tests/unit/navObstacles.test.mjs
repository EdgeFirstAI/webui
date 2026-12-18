// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { obstaclesFromPoints, readPoints, NO_CLASS, PERSON_SIZE_M } from '../../src/js/navObstacles.js'
import { encodePointCloud2 } from '../../src/js/navCodec.js'
import { parsePointCloud2 } from '../../src/js/pointcloud2.js'
import { POINT_FIELD_DATATYPE } from '../../src/js/vocabulary.js'

const { UINT8, UINT16, UINT32, FLOAT32 } = POINT_FIELD_DATATYPE
const LABELS = ['person', 'cart', 'box']
const close = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

function cloud(points, fields) {
    const header = { stamp: { sec: 1, nanosec: 0 }, frameId: 'odom' }
    const bytes = encodePointCloud2({ header, fields: fields.map(([name, datatype]) => ({ name, datatype, count: 1 })), points })
    return parsePointCloud2(bytes.slice().buffer)
}

const SHUFFLED = [['reflect', UINT8], ['cluster_id', UINT32], ['y', FLOAT32], ['vision_class', UINT16], ['z', FLOAT32], ['x', FLOAT32]]
const point = (x, y, cluster, cls) => ({ x, y, z: 0.5, reflect: 0, cluster_id: cluster, vision_class: cls })

test('groups points by cluster and labels by majority class', () => {
    const parsed = cloud([
        point(4, 0, 7, 0), point(4, 1, 7, 0), point(5, 0, 7, 0), point(5, 1, 7, 1), point(4.5, 0.5, 7, NO_CLASS),
        point(2, -1, 3, 2), point(2.4, -1, 3, 2),
    ], SHUFFLED)
    const list = obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 })
    assert.equal(list.length, 2)

    const [box, person] = list
    assert.equal(box.id, 3)
    assert.equal(box.classId, 2)
    assert.equal(box.label, 'box')
    close(box.position.x, 2.2)
    close(box.position.y, -1)
    close(box.distance, Math.hypot(2.2, 1))
    close(box.size, 0.4)
    assert.equal(box.speed, null)

    assert.equal(person.id, 7)
    assert.equal(person.classId, 0)
    assert.equal(person.label, 'person')
    close(person.position.x, 4.5)
    close(person.position.y, 0.5)
    close(person.size, PERSON_SIZE_M)
})

test('a person is 0.5 m across whatever its points span, and another class is as wide as its points', () => {
    const spread = (cluster, cls) => [point(3, -1, cluster, cls), point(3, 0, cluster, cls), point(3, 1, cluster, cls)]
    const [person] = obstaclesFromPoints(cloud(spread(1, 0), SHUFFLED), LABELS, { x: 0, y: 0 })
    assert.equal(PERSON_SIZE_M, 0.5)
    assert.equal(person.size, 0.5)
    close(person.position.y, 0)
    const [cart] = obstaclesFromPoints(cloud(spread(1, 1), SHUFFLED), LABELS, { x: 0, y: 0 })
    close(cart.size, 2)
})

test('a few points far behind a group neither move nor grow it', () => {
    const body = []
    for (let i = 0; i < 5; i++) {
        for (let j = 0; j < 5; j++) body.push(point(2.8 + 0.1 * i, -0.2 + 0.1 * j, 4, 2))
    }
    const parsed = cloud([point(24, 3, 4, 2), ...body, point(29, -2, 4, 2)], SHUFFLED)
    const [obstacle] = obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 })
    close(obstacle.position.x, 3)
    close(obstacle.position.y, 0)
    close(obstacle.distance, 3)
    assert.ok(obstacle.size < 0.6, String(obstacle.size))
})

test('a group of one point has no size', () => {
    const [obstacle] = obstaclesFromPoints(cloud([point(3, 1, 1, 2)], SHUFFLED), LABELS, { x: 0, y: 0 })
    assert.deepEqual(obstacle.position, { x: 3, y: 1 })
    assert.equal(obstacle.size, 0)
})

test('distance is measured from the origin', () => {
    const parsed = cloud([point(4, 0, 1, 0), point(1, 0, 2, 0)], SHUFFLED)
    const list = obstaclesFromPoints(parsed, LABELS, { x: 5, y: 0 })
    assert.deepEqual(list.map((o) => o.id), [1, 2])
    close(list[0].distance, 1)
    close(list[1].distance, 4)
})

test('unclassified clusters are labelled unknown', () => {
    const parsed = cloud([point(3, 0, 1, NO_CLASS), point(3.2, 0, 1, NO_CLASS)], SHUFFLED)
    const [obstacle] = obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 })
    assert.equal(obstacle.classId, null)
    assert.equal(obstacle.label, 'unknown')
})

test('a class without a label is labelled unknown', () => {
    const parsed = cloud([point(3, 0, 1, 9)], SHUFFLED)
    const [obstacle] = obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 })
    assert.equal(obstacle.classId, 9)
    assert.equal(obstacle.label, 'unknown')
})

test('a cloud without positions or clusters gives no obstacles', () => {
    assert.deepEqual(obstaclesFromPoints(cloud([{ x: 1, z: 0 }], [['x', FLOAT32], ['z', FLOAT32]]), LABELS, { x: 0, y: 0 }), [])
    assert.deepEqual(obstaclesFromPoints(cloud([{ x: 1, y: 0 }], [['x', FLOAT32], ['y', FLOAT32]]), LABELS, { x: 0, y: 0 }), [])
})

test('readPoints gives positions and classes by field name', () => {
    const parsed = cloud([point(1, 2, 1, 0), point(3, 4, 1, NO_CLASS)], SHUFFLED)
    const points = readPoints(parsed)
    assert.equal(points.length, 2)
    close(points[0].x, 1)
    close(points[0].y, 2)
    close(points[0].z, 0.5)
    assert.equal(points[0].classId, 0)
    assert.equal(points[1].classId, null)
    assert.deepEqual(readPoints(cloud([{ x: 1, y: 2 }], [['x', FLOAT32], ['y', FLOAT32]])).map((p) => [p.z, p.classId]), [[0, null]])
})

const TRACKED = [['x', FLOAT32], ['y', FLOAT32], ['z', FLOAT32], ['vision_class', UINT16], ['instance_id', UINT16], ['track_id', UINT32]]
const tracked = (x, y, track, cls) => ({ x, y, z: 0.5, vision_class: cls, instance_id: track ? 1 : 0, track_id: track })

test('groups classed points by track when the cloud has no cluster field', () => {
    const parsed = cloud([
        tracked(4, 0, 4272403907, 0), tracked(4, 1, 4272403907, 0),
        tracked(2, -1, 0, NO_CLASS), tracked(6, 2, 0, NO_CLASS),
        tracked(1, 1, 77, 2),
    ], TRACKED)
    const list = obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 })
    assert.deepEqual(list.map((o) => [o.id, o.label]), [[77, 'box'], [4272403907, 'person']])
    close(list[1].position.y, 0.5)
})

const object = (x, y, cls, instance, track) => ({ x, y, z: 0.5, vision_class: cls, instance_id: instance, track_id: track })

test('an object with a class and no track is an obstacle, named by its instance', () => {
    const parsed = cloud([object(4, 0, 0, 3, 0), object(4, 1, 0, 3, 0), object(2, -1, NO_CLASS, 0, 0)], TRACKED)
    const list = obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 })
    assert.deepEqual(list.map((o) => [o.id, o.label]), [[3, 'person']])
    close(list[0].position.y, 0.5)
})

test('points that differ in class, instance or track are different obstacles', () => {
    const parsed = cloud([
        object(1, 0, 0, 1, 0), object(2, 0, 0, 2, 0),
        object(3, 0, 0, 2, 9), object(4, 0, 0, 2, 8),
        object(5, 0, 2, 2, 8),
    ], TRACKED)
    const list = obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 })
    assert.deepEqual(list.map((o) => [o.id, o.label, o.position.x]), [[1, 'person', 1], [2, 'person', 2], [9, 'person', 3], [8, 'person', 4], [8, 'box', 5]])
})

test('a point without a class belongs to no obstacle, whatever its track', () => {
    const parsed = cloud([object(4, 0, NO_CLASS, 1, 7), object(4, 1, NO_CLASS, 1, 7)], TRACKED)
    assert.deepEqual(obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 }), [])
})

test('a cloud with both fields is grouped by cluster, cluster 0 included', () => {
    const fields = [...TRACKED, ['cluster_id', UINT32]]
    const parsed = cloud([
        { ...tracked(4, 0, 9, 0), cluster_id: 0 }, { ...tracked(4, 1, 0, 0), cluster_id: 0 }, { ...tracked(2, 0, 9, 0), cluster_id: 5 },
    ], fields)
    assert.deepEqual(obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 }).map((o) => o.id), [5, 0])
})

test('a cloud with neither field gives no obstacles', () => {
    const parsed = cloud([{ x: 1, y: 0, z: 0, vision_class: 0 }], [['x', FLOAT32], ['y', FLOAT32], ['z', FLOAT32], ['vision_class', UINT16]])
    assert.deepEqual(obstaclesFromPoints(parsed, LABELS, { x: 0, y: 0 }), [])
})
