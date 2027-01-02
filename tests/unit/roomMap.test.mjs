// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROOM_CAPACITY, createCameraView, createRoomMap, createRoomWatch } from '../../src/js/roomMap.js'

const WALL = [3.01, 0.01, 1.01]
/** Looks along x from 1 m above the floor. */
const CAMERA = { k: { fx: 100, fy: 100, cx: 80, cy: 60 }, pose: { p: [0, 0, 1], q: [-0.5, 0.5, -0.5, 0.5] } }

function scanOf(points, { people = [], reflect = null, floorZ = 0 } = {}) {
    return {
        count: points.length,
        positions: Float32Array.from(points.flat()),
        ranges: Float32Array.from(points, ([x, y, z]) => Math.hypot(x, y, z - 1)),
        reflect: reflect && Uint8Array.from(reflect),
        people: Uint8Array.from(points, (_, i) => (people.includes(i) ? 1 : 0)),
        floorZ,
        sensor: [0, 0, 1],
    }
}

function picture(rgb) {
    const pixels = new Uint8ClampedArray(160 * 120 * 4)
    for (let i = 0; i < pixels.length; i += 4) pixels.set([...rgb, 255], i)
    return { width: 160, height: 120, pixels, calibration: CAMERA }
}

const small = (capacity = 8) => createRoomMap({ capacity, waiting: 32 })
function addTimes(room, times, points, options, image) {
    for (let i = 0; i < times; i++) room.add(scanOf(points, options), image)
}
const colorOf = (room) => [...room.takeRuns()[0].colors]

test('a point is added in the third scan that hits its cell, not the second', () => {
    const room = small()
    addTimes(room, 2, [WALL])
    assert.equal(room.count, 0)
    assert.deepEqual(room.takeRuns(), [])
    room.add(scanOf([[3.02, 0.02, 1.02]]))
    assert.equal(room.count, 1)
    const [{ first, count, positions }] = room.takeRuns()
    assert.deepEqual([first, count], [0, 1])
    assert.deepEqual([...positions], [...Float32Array.from([3.02, 0.02, 1.02])])
})

test('three hits in one scan count once', () => {
    const room = small()
    const close = [WALL, [3.015, 0.015, 1.015], [3.02, 0.02, 1.02]]
    room.add(scanOf(close))
    room.add(scanOf(close))
    assert.equal(room.count, 0)
    room.add(scanOf(close))
    assert.equal(room.count, 1)
})

test('the scans that hit a cell need not follow each other', () => {
    const room = small()
    for (const points of [[WALL], [], [WALL], [], [], [WALL]]) room.add(scanOf(points))
    assert.equal(room.count, 1)
})

for (const [name, points, options, added] of [
    ['points of people', [WALL], { people: [0] }, 0],
    ['points 0.75 m from the sensor', [[0.75, 0, 1]], {}, 0],
    ['points a little farther', [[0.77, 0, 1]], {}, 1],
    ['points above 2.55 m', [[3, 0, 2.56]], {}, 0],
    ['points a little lower', [[3, 0, 2.54]], {}, 1],
    ['points above 2.55 m over a floor that is not at zero', [[3, 0, 2.2]], { floorZ: -0.4 }, 0],
    ['points without a finite place', [[NaN, 0, 1], [Infinity, 0, 1], [5000, 0, 1]], {}, 0],
]) {
    test(`${name} are ${added ? 'taken' : 'left out'}`, () => {
        const room = small()
        addTimes(room, 5, points, options)
        assert.equal(room.count, added)
    })
}

test('a point takes the first colour the camera sees, however late, and then moves a fifth of the way', () => {
    const room = small()
    addTimes(room, 6, [WALL])
    assert.deepEqual(colorOf(room), [0, 0, 0, 255])
    room.add(scanOf([WALL]), picture([200, 100, 50]))
    assert.deepEqual(colorOf(room), [200, 100, 50, 255])
    room.add(scanOf([WALL]), picture([100, 200, 50]))
    assert.deepEqual(colorOf(room), [180, 120, 50, 255])
    room.add(scanOf([WALL]), picture([100, 200, 50]))
    assert.deepEqual(colorOf(room), [164, 136, 50, 255])
})

test('a colour seen before the point is added is kept', () => {
    const room = small()
    room.add(scanOf([WALL]), picture([200, 100, 50]))
    addTimes(room, 2, [WALL])
    assert.deepEqual(colorOf(room), [200, 100, 50, 255])
})

test('black in the picture is not taken for a place the camera has not seen', () => {
    const room = small()
    addTimes(room, 3, [WALL], {}, picture([0, 0, 0]))
    assert.deepEqual(colorOf(room), [1, 1, 1, 255])
})

test('brightness is the reflectivity of the point', () => {
    const room = small()
    addTimes(room, 3, [WALL, [3.01, 1.01, 1.01]], { reflect: [17, 230] })
    const [{ colors }] = room.takeRuns()
    assert.deepEqual([colors[3], colors[7]], [17, 230])
})

test('a full room replaces the point unseen for longest and keeps its number', () => {
    const room = small(3)
    const at = (y) => [3.01, y + 0.01, 1.01]
    addTimes(room, 3, [at(0)])
    addTimes(room, 3, [at(1)])
    addTimes(room, 3, [at(2)])
    room.add(scanOf([at(0)]))
    room.takeRuns()
    addTimes(room, 3, [at(3)])
    assert.equal(room.count, 3)
    const [{ first, positions }] = room.takeRuns()
    assert.equal(first, 1)
    assert.ok(Math.abs(positions[1] - 3.01) < 1e-6)
    room.add(scanOf([at(0), at(2)]), picture([9, 9, 9]))
    assert.deepEqual(room.takeRuns().map((run) => [run.first, run.count]), [[0, 3]])
    addTimes(room, 2, [at(1)])
    assert.equal(room.count, 3)
    assert.deepEqual(room.takeRuns(), [])
})

test('many replacements keep the number of points and find every cell again', () => {
    const room = createRoomMap({ capacity: 50, waiting: 60 })
    for (let k = 0; k < 40; k++) {
        addTimes(room, 3, Array.from({ length: 20 }, (_, i) => [3.01, (k * 20 + i) * 0.03 + 0.01, 1.01]))
        assert.ok(room.count <= 50)
    }
    assert.equal(room.count, 50)
    room.takeRuns()
    const last = Array.from({ length: 50 }, (_, i) => [3.01, (750 + i) * 0.03 + 0.01, 1.01])
    room.add(scanOf(last))
    assert.deepEqual(room.takeRuns(), [])
})

test('only changed points are given, once, and those far apart separately', () => {
    const room = createRoomMap({ capacity: 400, waiting: 400 })
    const row = Array.from({ length: 300 }, (_, i) => [3.01, i * 0.03 + 0.01, 1.01])
    addTimes(room, 3, row)
    assert.deepEqual(room.takeRuns().map(({ first, count }) => [first, count]), [[0, 300]])
    assert.deepEqual(room.takeRuns(), [])
    room.add(scanOf([row[0], row[10], row[25]]), picture([90, 90, 90]))
    assert.deepEqual(room.takeRuns().map(({ first, count, positions, colors }) => [first, count, positions, colors.length]), [[0, 26, null, 104]])
    addTimes(room, 1, [row[2]], {}, picture([10, 200, 10]))
    const [{ first, count }] = room.takeRuns()
    assert.deepEqual([first, count], [2, 1])
})

test('slots up to 64 apart are given in one run, and slots 65 apart in two', () => {
    const room = createRoomMap({ capacity: 400, waiting: 400 })
    const row = Array.from({ length: 300 }, (_, i) => [3.01, i * 0.03 - 1.99, 1.01])
    addTimes(room, 3, row)
    room.takeRuns()
    room.add(scanOf([row[0], row[64], row[129]]), picture([90, 90, 90]))
    assert.deepEqual(room.takeRuns().map(({ first, count }) => [first, count]), [[0, 65], [129, 1]])
})

test('a run has the places of its points when one of them is new', () => {
    const room = createRoomMap({ capacity: 400, waiting: 400 })
    addTimes(room, 3, [WALL, [3.01, 0.05, 1.01]])
    room.takeRuns()
    addTimes(room, 2, [[3.01, 0.11, 1.01]])
    addTimes(room, 1, [WALL, [3.01, 0.11, 1.01]], {}, picture([90, 90, 90]))
    const [{ first, count, positions }, ...others] = room.takeRuns()
    assert.deepEqual([first, count, others.length], [0, 3, 0])
    assert.deepEqual([...positions.slice(6)], [...Float32Array.from([3.01, 0.11, 1.01])])
})

test('a room holds 1.2 million points', () => {
    const room = createRoomMap()
    const SIDE = 400
    for (let layer = 0; layer < 8; layer++) {
        const count = SIDE * SIDE
        const positions = new Float32Array(count * 3)
        for (let i = 0; i < count; i++) positions.set([(i % SIDE) * 0.03 + 0.01, Math.floor(i / SIDE) * 0.03 + 0.01, layer * 0.03 + 0.01], i * 3)
        const scan = { count, positions, ranges: new Float32Array(count).fill(3), reflect: null, people: new Uint8Array(count), floorZ: 0 }
        for (let i = 0; i < 3; i++) room.add(scan)
    }
    assert.equal(ROOM_CAPACITY, 1_200_000)
    assert.equal(room.count, 1_200_000)
})

test('of the cells without a point the one hit longest ago is forgotten first', () => {
    const room = createRoomMap({ capacity: 4, waiting: 2 })
    const at = (y) => [3.01, y + 0.01, 1.01]
    for (const y of [0, 1, 0, 2, 0]) room.add(scanOf([at(y)]))
    assert.equal(room.count, 1)
})

test('two hits in the scan that adds a point colour it once', () => {
    const room = small()
    room.add(scanOf([WALL]), picture([200, 200, 200]))
    room.add(scanOf([WALL]))
    room.add(scanOf([WALL, [3.02, 0.02, 1.02]]), picture([100, 100, 100]))
    assert.deepEqual(colorOf(room), [180, 180, 180, 255])
})

test('a cleared room is empty and starts counting again', () => {
    const room = small()
    addTimes(room, 3, [WALL])
    addTimes(room, 2, [[3.01, 1.01, 1.01]])
    assert.equal(room.empty, false)
    room.clear()
    assert.deepEqual([room.count, room.empty, room.takeRuns().length], [0, true, 0])
    addTimes(room, 2, [WALL, [3.01, 1.01, 1.01]])
    assert.equal(room.count, 0)
    addTimes(room, 1, [WALL, [3.01, 1.01, 1.01]])
    assert.equal(room.count, 2)
})

test('the camera sees places in front of it, inside its image', () => {
    const pixelOf = createCameraView(picture([0, 0, 0]), scanOf([]))
    assert.equal(pixelOf(2, 0, 1), (60 * 160 + 80) * 4)
    assert.equal(pixelOf(2, 1, 1), (60 * 160 + 30) * 4)
    assert.equal(pixelOf(2, 0, 1.5), (35 * 160 + 80) * 4)
    assert.equal(pixelOf(-2, 0, 1), -1)
    assert.equal(pixelOf(2, 3, 1), -1)
})

test('a surface behind a person takes no colour, and one in front of or beside them does', () => {
    const person = [2, 0, 1]
    const pixelOf = createCameraView(picture([0, 0, 0]), scanOf([person], { people: [0] }))
    assert.equal(pixelOf(4, 0, 1), -1)
    assert.notEqual(pixelOf(1, 0, 1), -1)
    assert.notEqual(pixelOf(4, 1.5, 1), -1)
    const room = small()
    addTimes(room, 3, [WALL, person], { people: [1] }, picture([200, 100, 50]))
    assert.deepEqual(colorOf(room), [0, 0, 0, 255])
})

const sample = (stampMs, x) => ({ stampMs, p: [x, 0, 1] })
const VIEW = { frame: 'odom', mapStamp: 5, displayMs: 1000, poses: [] }

test('a room stands while the frame, the map and the drive go on', () => {
    const watch = createRoomWatch()
    assert.equal(watch({ ...VIEW, poses: [sample(900, 0), sample(1000, 0.1)] }), null)
    assert.equal(watch({ ...VIEW, displayMs: 1100, poses: [sample(1100, 1.05)] }), null)
    assert.equal(watch({ ...VIEW, displayMs: 1200, mapStamp: null }), null)
    assert.equal(watch({ ...VIEW, displayMs: 1300 }), null)
})

test('another frame, another map stamp and a jump of the pose each end a room', () => {
    const start = () => {
        const watch = createRoomWatch()
        watch({ ...VIEW, poses: [sample(1000, 0)] })
        return watch
    }
    assert.deepEqual(start()({ ...VIEW, frame: 'map', displayMs: 1100, poses: [sample(1000, 9)] }), { reason: 'frame', fromMs: 1100 })
    assert.deepEqual(start()({ ...VIEW, mapStamp: 6, displayMs: 1100 }), { reason: 'mapStamp', fromMs: 1100 })
    assert.deepEqual(start()({ ...VIEW, displayMs: 1100, poses: [sample(1050, 0.1), sample(1100, 1.2)] }), { reason: 'poseJump', fromMs: 1100 })
    assert.equal(start()({ ...VIEW, displayMs: 1100, poses: [sample(1100, 0.99)] }), null)
})

test('a new map and a jump in one view end the room at the later of the two', () => {
    for (const [jumpMs, fromMs] of [[1100, 2000], [2100, 2100]]) {
        const watch = createRoomWatch()
        watch({ ...VIEW, poses: [sample(1000, 0)] })
        assert.deepEqual(watch({ ...VIEW, mapStamp: 6, displayMs: 2000, poses: [sample(jumpMs, 2)] }), { reason: 'mapStamp', fromMs })
    }
})

test('a map stamp that differs from the last one known ends a room, also after a time without one', () => {
    const watch = createRoomWatch()
    watch(VIEW)
    assert.equal(watch({ ...VIEW, displayMs: 1100, mapStamp: null }), null)
    assert.deepEqual(watch({ ...VIEW, displayMs: 1200, mapStamp: 6 }), { reason: 'mapStamp', fromMs: 1200 })
})

test('the place in another frame is not taken for a jump', () => {
    const watch = createRoomWatch()
    watch({ ...VIEW, poses: [sample(1000, 0)] })
    assert.equal(watch({ ...VIEW, frame: 'map', displayMs: 1100 })?.reason, 'frame')
    assert.equal(watch({ ...VIEW, frame: 'map', displayMs: 1200, poses: [sample(1200, 9)] }), null)
})

test('samples taken before are not taken for a jump, unless the clock went back', () => {
    const watch = createRoomWatch()
    watch({ ...VIEW, poses: [sample(1000, 0), sample(5000, 3 * 0.3), sample(9000, 1.8)] })
    assert.equal(watch({ ...VIEW, poses: [sample(1000, 0), sample(9000, 1.8)] }), null)
    assert.equal(watch({ ...VIEW, displayMs: 100, poses: [sample(100, 0)] })?.reason, 'poseJump')
})

const at = (i) => [2 + i * 0.03 + 0.01, 0.01, 1.01]
const placesOf = (room) => room.takeRuns().flatMap(({ positions }) => Array.from({ length: positions.length / 3 }, (_, i) => Math.floor((positions[i * 3] - 2) / 0.03)))

test('a room made from a saved one has its points, colours and brightness', () => {
    const room = small()
    addTimes(room, 3, [at(0), at(1)], { reflect: [40, 90] }, picture([200, 100, 50]))
    const again = createRoomMap({ capacity: 8, waiting: 32, saved: room.save() })
    assert.equal(again.count, 2)
    const [run, ...others] = again.takeRuns()
    assert.equal(others.length, 0)
    assert.deepEqual([run.first, run.count], [0, 2])
    assert.deepEqual([...run.positions], [...Float32Array.from([...at(0), ...at(1)])])
    assert.deepEqual([...run.colors], [200, 100, 50, 40, 200, 100, 50, 90])
    addTimes(again, 3, [at(0)])
    assert.equal(again.count, 2)
})

test('a room made from a saved one replaces the point hit longest ago first', () => {
    const room = small(3)
    addTimes(room, 3, [at(0), at(1), at(2)])
    room.add(scanOf([at(0)]))
    const again = createRoomMap({ capacity: 3, waiting: 32, saved: room.save() })
    again.takeRuns()
    addTimes(again, 3, [at(5)])
    addTimes(again, 3, [at(6)])
    assert.deepEqual(placesOf(createRoomMap({ capacity: 3, waiting: 32, saved: again.save() })), [0, 5, 6])
})

test('cells keep the scans that hit them and their colour in a saved room', () => {
    const room = small()
    addTimes(room, 2, [at(0)], {}, picture([200, 100, 50]))
    room.add(scanOf([at(1)]))
    const again = createRoomMap({ capacity: 8, waiting: 32, saved: room.save() })
    assert.equal(again.count, 0)
    assert.equal(again.empty, false)
    again.add(scanOf([at(0), at(1)], { reflect: [70, 70] }))
    assert.equal(again.count, 1)
    assert.deepEqual(colorOf(again), [200, 100, 50, 70])
    again.add(scanOf([at(1)]))
    assert.equal(again.count, 2)
})

test('of the cells in a saved room the one hit longest ago is forgotten first', () => {
    const room = createRoomMap({ capacity: 8, waiting: 2 })
    addTimes(room, 2, [at(0)])
    addTimes(room, 2, [at(1)])
    room.add(scanOf([at(5)]))
    const again = createRoomMap({ capacity: 8, waiting: 2, saved: room.save() })
    again.add(scanOf([at(6)]))
    again.add(scanOf([at(5)]))
    again.add(scanOf([at(5)]))
    assert.deepEqual(placesOf(again), [5])
})

test('a saved room holds what is there and nothing more', () => {
    const room = small()
    addTimes(room, 3, [at(0)])
    room.add(scanOf([at(1)]))
    const { positions, colors, cells, hits } = room.save()
    assert.deepEqual([positions, colors, cells, hits].map((array) => array.buffer.byteLength), [12, 4, 8, 4])
    room.clear()
    assert.deepEqual(Object.values(room.save()).map((array) => array.length), [0, 0, 0, 0])
})

test('saving leaves the room as it is', () => {
    const room = small()
    addTimes(room, 3, [at(0)])
    room.save()
    room.add(scanOf([at(0), at(1)]))
    assert.equal(room.count, 1)
    assert.deepEqual(placesOf(room), [0])
})

test('a saved room that is not whole is refused', () => {
    const room = small()
    addTimes(room, 3, [at(0), at(1)])
    room.add(scanOf([at(2)]))
    const saved = room.save()
    const make = (change) => () => createRoomMap({ capacity: 8, waiting: 32, saved: { ...saved, ...change } })
    make({})()
    for (const [name, change] of Object.entries({
        'short colours': { colors: saved.colors.slice(4) },
        'half a point': { positions: saved.positions.slice(1) },
        'short hits': { hits: new Uint8Array(0) },
        'no cells': { cells: undefined },
        'a point nowhere': { positions: saved.positions.map(() => NaN) },
        'a point twice': { positions: Float32Array.from([...at(0), ...at(0)]) },
        'a cell twice': { cells: Float64Array.from([saved.cells[0], saved.cells[0]]), hits: new Uint8Array(8).fill(1) },
        'too many points': { positions: new Float32Array(27), colors: new Uint8Array(36) },
        'too many cells': { cells: Float64Array.from({ length: 33 }, (_, i) => i), hits: new Uint8Array(132) },
    })) assert.throws(make(change), RangeError, name)
})

test('a scan is compared by its points more than 25 cm above the floor that a room takes', () => {
    const room = small(16)
    addTimes(room, 3, [[3.01, 0.01, 0.9]])
    const wall = [3.01, 0.01, 0.9]
    assert.deepEqual(room.compare(scanOf([wall, [3.01, 1.01, 0.9]])), { compared: 2, matched: 1 })
    assert.deepEqual(room.compare(scanOf([[5, 0, 0.24], [5, 0, 0.26]])), { compared: 1, matched: 0 })
    assert.deepEqual(room.compare(scanOf([[5, 0, 1.24], [5, 0, 1.26]], { floorZ: 1 })), { compared: 1, matched: 0 })
    assert.deepEqual(room.compare(scanOf([[5, 0, 2.54], [5, 0, 2.56]])), { compared: 1, matched: 0 })
    assert.deepEqual(room.compare(scanOf([[0.74, 0, 1], [0.76, 0, 1]])), { compared: 1, matched: 0 })
    assert.deepEqual(room.compare(scanOf([wall, wall], { people: [0] })), { compared: 1, matched: 1 })
})

test('a point matches within 6 cm of a point of the room, in every direction', () => {
    const place = [3.001, 0.029, 1.015]
    const room = small()
    addTimes(room, 3, [place])
    for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 1, 1], [-1, 1, -1], [0, -1, 1]]) {
        for (const side of [1, -1]) {
            for (const [metres, matched] of [[0.058, 1], [0.062, 0]]) {
                const share = (side * metres) / Math.hypot(dx, dy, dz)
                const point = [place[0] + dx * share, place[1] + dy * share, place[2] + dz * share]
                assert.equal(room.compare(scanOf([point])).matched, matched, `${metres} m along ${[dx, dy, dz]}`)
            }
        }
    }
})

test('every eighth of the compared points of a scan is compared at each place it is moved to', () => {
    const room = createRoomMap({ capacity: 40, waiting: 40 })
    const wall = Array.from({ length: 24 }, (_, i) => [3.01, i * 0.09 + 0.01, 1.01])
    for (let i = 0; i < 3; i++) room.add(scanOf(wall))
    const before = room.save()
    const moves = [[0, 0], [0.05, 0], [0.1, 0], [-0.1, 0], [0, -0.18], [0, 0.18]]
    assert.deepEqual(room.compareMoved(scanOf(wall), moves), [3, 3, 0, 0, 2, 3])
    assert.deepEqual(room.compareMoved(scanOf(wall.map(([x, y, z]) => [x - 0.1, y, z])), moves), [0, 3, 3, 0, 0, 0])
    assert.deepEqual(room.compareMoved(scanOf(wall, { people: [8] }), [[0, 0]]), [3])
    assert.deepEqual(room.compareMoved(scanOf(wall, { people: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), [[0, 0]]), [2])
    const low = [3.01, 0.01, 0.1]
    const between = wall.flatMap((point) => [low, point, low, low, low, low, low, low])
    assert.deepEqual(room.compareMoved(scanOf(between), moves), [3, 3, 0, 0, 2, 3])
    assert.deepEqual(room.compareMoved(scanOf(wall, { floorZ: 0.8 }), [[0, 0]]), [0])
    assert.deepEqual(room.save(), before)
})

test('a scan is compared turned about the sensor, counterclockwise, and then moved', () => {
    const room = createRoomMap({ capacity: 40, waiting: 40 })
    for (let i = 0; i < 3; i++) room.add(scanOf([[1.01, 5.01, 1.01]]))
    const moves = [[0, 0], [0, 0, 90], [0, 0, -90], [0, 0, 180], [0.5, 0, 90], [-0.5, 0, 90]]
    const sensor = [1, 2, 1]
    assert.deepEqual(room.compareMoved({ ...scanOf([[4.01, 1.99, 1.01]]), sensor }, moves), [0, 1, 0, 0, 0, 0])
    assert.deepEqual(room.compareMoved({ ...scanOf([[4.01, 2.49, 1.01]]), sensor }, moves), [0, 0, 0, 0, 1, 0])
})

test('cells without a point do not count as the room when a scan is compared', () => {
    const room = small()
    addTimes(room, 2, [WALL])
    assert.deepEqual(room.compare(scanOf([WALL])), { compared: 1, matched: 0 })
})
