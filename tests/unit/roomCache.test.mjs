// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRoomCache } from '../../src/js/roomCache.js'
import { createRoomMap } from '../../src/js/roomMap.js'
import { createIndexedDb, settled } from './fixtures/indexedDb.mjs'

const NOW = 1_800_000_000_000
const DAY_MS = 24 * 60 * 60 * 1000
const PLACE = { device: 'maivin.local', frame: 'odom', mapStamp: 7 }
const makeRoom = (options) => createRoomMap({ capacity: 400, waiting: 400, ...options })

/** Points of a wall, 9 cm apart, `off` metres nearer. */
const wall = (count, off = 0) => Array.from({ length: count }, (_, i) => [3.01 - off, i * 0.09 + 0.01, 1.01])

/** The points over and over, `count` in all. */
const repeated = (points, count = 500) => Array.from({ length: count }, (_, i) => points[i % points.length])

function scanOf(points) {
    return {
        count: points.length,
        positions: Float32Array.from(points.flat()),
        ranges: new Float32Array(points.length).fill(3),
        reflect: null,
        people: new Uint8Array(points.length),
        floorZ: 0,
        sensor: [1, 2, 1],
    }
}

function roomOf(points) {
    const room = makeRoom()
    for (let i = 0; i < 3; i++) room.add(scanOf(points))
    return room
}

/** Runs body and gives the warnings of the console meanwhile. */
async function warnings(body) {
    const { warn } = console
    const said = []
    console.warn = (...words) => said.push(words.join(' '))
    try {
        await body()
    } finally {
        console.warn = warn
    }
    return said
}

/** A page that uses the storage. */
function visit(storage, { clock = { ms: NOW }, createRoom = makeRoom } = {}) {
    const cache = createRoomCache({ storage: () => storage, now: () => clock.ms, createRoom })
    return {
        cache,
        clock,
        async follow(place = {}) {
            cache.follow({ ...PLACE, ...place })
            await settled()
        },
        compare: (points = wall(20), times = 3) => Array.from({ length: times }, () => cache.compare(scanOf(repeated(points)))),
        async save(room, options) {
            const taken = cache.save(room, options)
            await settled()
            return taken
        },
    }
}

/** A storage in which a visit has saved a wall. */
async function savedWall({ place, points = wall(20), clock } = {}) {
    const storage = createIndexedDb()
    const page = visit(storage, { clock })
    await page.follow(place)
    assert.equal(await page.save(roomOf(points), { now: true }), true)
    return storage
}

const records = (storage) => [...(storage.kept.get('rooms')?.values() ?? [])]

test('a saved room is given back after a reload, with the third scan that matches it', async () => {
    const page = visit(await savedWall())
    await page.follow()
    const [first, second, third] = page.compare()
    assert.deepEqual([first, second], [null, null])
    assert.equal(third.count, 20)
    assert.equal(page.cache.compare(scanOf(wall(20))), null)
})

for (const [name, place] of [['map stamp', { mapStamp: 8 }], ['frame', { frame: 'map' }]]) {
    test(`a saved room of another ${name} is dropped`, async () => {
        const storage = await savedWall()
        const page = visit(storage)
        await page.follow(place)
        assert.deepEqual(page.compare(), [null, null, null])
        assert.deepEqual(records(storage), [])
    })
}

test('a room of another device is not given, and stays with its own', async () => {
    const storage = await savedWall()
    const other = visit(storage)
    await other.follow({ device: '10.0.0.7' })
    assert.deepEqual(other.compare(), [null, null, null])
    assert.equal(records(storage).length, 1)
    const page = visit(storage)
    await page.follow()
    assert.ok(page.compare()[2])
})

test('a room is given up to a day after it was saved, and not later or from a time to come', async () => {
    for (const [ms, given] of [[DAY_MS, true], [DAY_MS + 1, false], [-DAY_MS - 1, false]]) {
        const storage = await savedWall()
        const page = visit(storage, { clock: { ms: NOW + ms } })
        await page.follow()
        assert.equal(page.compare()[2] !== null, given, `${ms}`)
        await settled()
        assert.equal(records(storage).length, given ? 1 : 0)
    }
})

test('a room is dropped when fewer than 65% of the points of three scans together match it', async () => {
    for (const [matching, given] of [[[13, 13, 13], true], [[13, 13, 12], false], [[20, 19, 0], true], [[20, 18, 0], false]]) {
        const storage = await savedWall()
        const page = visit(storage)
        await page.follow()
        const answers = matching.map((count) => page.compare([...wall(count), ...wall(20 - count, 0.5)], 1)[0])
        assert.equal(answers[2] !== null, given, `${matching}`)
        await settled()
        assert.equal(records(storage).length, given ? 1 : 0)
    }
})

/**
 * Points of a wall along one axis, `beyond` points longer at each end, and of a short one across it, 3 cm apart, moved by
 * `off` metres along the first.
 */
const corner = (axis, off = 0, beyond = 0) => [
    ...Array.from({ length: 100 + 2 * beyond }, (_, i) => [(i - beyond) * 0.03 + 0.01 + off, 3.01]),
    ...Array.from({ length: 30 }, (_, i) => [3.01 + off, i * 0.03 + 0.01]),
].map(([along, across]) => (axis === 'x' ? [along, across, 1.01] : [across, along, 1.01]))

for (const axis of ['x', 'y']) {
    test(`a room that matches better when the scans are moved 10, 20 or 30 cm along ${axis} is dropped`, async () => {
        for (const off of [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]) {
            const storage = await savedWall({ points: corner(axis, off, 20) })
            const page = visit(storage)
            await page.follow()
            assert.equal(page.compare(corner(axis))[2] !== null, off === 0, `${off} m`)
            await settled()
            assert.equal(records(storage).length, off === 0 ? 1 : 0, `${off} m`)
        }
    })
}

test('a room that matches as well when the scans are moved is given', async () => {
    const long = corner('x').slice(0, 100)
    const page = visit(await savedWall({ points: long }))
    await page.follow()
    assert.ok(page.compare(long.slice(40, 60))[2])
})

test('the matches of moved scans are those of three scans together', async () => {
    for (const [offs, given] of [[[0.1, 0, 0], true], [[0, 0, 0.1], true], [[0.1, 0.1, 0], false], [[0, 0.1, 0.1], false]]) {
        const page = visit(await savedWall({ points: corner('x', 0, 20) }))
        await page.follow()
        const answers = offs.map((off) => page.compare(corner('x', off), 1)[0])
        assert.equal(answers[2] !== null, given, `${offs}`)
    }
})

/**
 * Points of a wall 3 m around the sensor, 9 cm apart and `beyond` points longer at each end, and of one that runs away from
 * it, turned about the sensor by `degrees`.
 */
const round = (degrees, beyond = 0) => [
    ...Array.from({ length: 100 + 2 * beyond }, (_, i) => [3, (i - beyond) * 0.03]),
    ...Array.from({ length: 30 }, (_, i) => [5 + i * 0.03, 1]),
].map(([metres, angle]) => {
    const turned = angle + (degrees * Math.PI) / 180
    return [1 + metres * Math.cos(turned), 2 + metres * Math.sin(turned), 1.01]
})

test('a room that matches better when the scans are turned by 1, 2 or 3 degrees about the sensor is dropped', async () => {
    for (const degrees of [-3, -2, -1, 0, 1, 2, 3]) {
        const storage = await savedWall({ points: round(degrees, 5) })
        const page = visit(storage)
        await page.follow()
        assert.equal(page.compare(round(0))[2] !== null, degrees === 0, `${degrees} degrees`)
        await settled()
        assert.equal(records(storage).length, degrees === 0 ? 1 : 0, `${degrees} degrees`)
    }
})

test('a room is dropped when the scans have nothing to compare', async () => {
    const storage = await savedWall()
    const page = visit(storage)
    await page.follow()
    assert.deepEqual(page.compare([[3, 0, 0.1]]), [null, null, null])
    await settled()
    assert.deepEqual(records(storage), [])
})

test('a room is dropped when any of three scans has fewer than 500 points to compare', async () => {
    const low = [3, 0, 0.1]
    for (const [counts, given] of [[[500, 500, 500], true], [[499, 500, 500], false], [[5000, 499, 500], false], [[500, 5000, 499], false]]) {
        const storage = await savedWall()
        const page = visit(storage)
        await page.follow()
        const answers = counts.map((count) => page.cache.compare(scanOf([...repeated(wall(20), count), ...repeated([low], 600)])))
        assert.equal(answers[2] !== null, given, `${counts}`)
        await settled()
        assert.equal(records(storage).length, given ? 1 : 0, `${counts}`)
    }
})

test('nothing is loaded or saved until the device, the frame and the map stamp are known', async () => {
    const storage = await savedWall()
    for (const missing of ['device', 'frame', 'mapStamp']) {
        const page = visit(storage)
        await page.follow({ [missing]: null })
        assert.deepEqual(page.compare(), [null, null, null], missing)
        assert.equal(await page.save(roomOf(wall(5)), { now: true }), false, missing)
        await page.follow({ device: null, frame: null, mapStamp: null, [missing]: PLACE[missing] })
        assert.ok(page.compare()[2], missing)
    }
})

test('a map stamp that is not known for a while is still the one saved with', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    await page.follow({ mapStamp: null })
    await page.save(roomOf(wall(5)), { now: true })
    assert.equal(records(storage)[0].mapStamp, 7)
})

test('a room is saved under the frame and map stamp of the moment', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    await page.follow({ frame: 'map', mapStamp: 9 })
    await page.save(roomOf(wall(5)), { now: true })
    const [{ device, frame, mapStamp, savedMs }] = records(storage)
    assert.deepEqual({ device, frame, mapStamp, savedMs }, { device: 'maivin.local', frame: 'map', mapStamp: 9, savedMs: NOW })
})

test('a room is saved every 10 s, and at once when asked', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    const room = roomOf(wall(5))
    const taken = []
    for (const ms of [0, 9999, 10000, 10001, 19999, 20000]) {
        page.clock.ms = NOW + ms
        taken.push(await page.save(room))
    }
    assert.deepEqual(taken, [false, false, true, false, false, true])
    page.clock.ms = NOW + 20001
    assert.equal(await page.save(room, { now: true }), true)
    assert.equal(storage.writes, 3)
    page.clock.ms = NOW - 60000
    assert.equal(await page.save(room), true)
})

test('nothing is saved while a saved room is loaded or compared', async () => {
    const storage = await savedWall()
    const page = visit(storage)
    page.cache.follow(PLACE)
    assert.equal(page.cache.save(roomOf(wall(5)), { now: true }), false)
    await settled()
    page.compare(wall(20), 2)
    assert.equal(await page.save(roomOf(wall(5)), { now: true }), false)
    assert.ok(page.compare(wall(20), 1)[0])
    assert.equal(await page.save(roomOf(wall(5)), { now: true }), true)
})

test('a save that is due while another one is on its way is not taken', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    const room = roomOf(wall(5))
    assert.equal(page.cache.save(room, { now: true }), true)
    page.clock.ms += 10000
    assert.equal(page.cache.save(room), false)
    await settled()
    assert.equal(storage.writes, 1)
    assert.equal(page.cache.save(room), true)
})

test('a save asked for at once while another one is on its way follows it with what the room then holds', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    const room = roomOf(wall(5))
    assert.equal(page.cache.save(room, { now: true }), true)
    for (let i = 0; i < 3; i++) room.add(scanOf(wall(9)))
    page.clock.ms += 50
    assert.equal(page.cache.save(room, { now: true }), true)
    assert.equal(page.cache.save(room, { now: true }), true)
    await settled()
    assert.equal(storage.writes, 2)
    assert.deepEqual(records(storage).map(({ positions, savedMs }) => [positions.length, savedMs]), [[27, NOW + 50]])
})

test('a save that waits for another one is given up with a clear, and when that one fails', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    page.cache.save(roomOf(wall(5)), { now: true })
    page.cache.save(roomOf(wall(9)), { now: true })
    page.cache.clear()
    await settled()
    assert.equal(storage.writes, 1)
    assert.deepEqual(records(storage), [])
    storage.fault = 'full'
    const said = await warnings(async () => {
        page.cache.save(roomOf(wall(5)), { now: true })
        page.cache.save(roomOf(wall(9)), { now: true })
        await settled()
    })
    assert.equal(said.length, 1)
    assert.equal(storage.writes, 2)
})

test('a room that another page saves while the loaded one is compared is kept when that one is dropped', async () => {
    const storage = await savedWall()
    const other = visit(storage, { clock: { ms: NOW + 5 } })
    await other.follow()
    other.compare()
    const page = visit(storage)
    await page.follow()
    page.compare(wall(20, 0.5), 2)
    await other.save(roomOf(wall(5)), { now: true })
    assert.deepEqual(page.compare(wall(20, 0.5), 1), [null])
    await settled()
    assert.deepEqual(records(storage).map(({ positions }) => positions.length), [15])
})

test('a room that another page saves while an old one is found too old is kept', async () => {
    const storage = await savedWall()
    const other = visit(storage, { clock: { ms: NOW + DAY_MS } })
    await other.follow()
    other.compare()
    let asked = 0
    const clock = {
        get ms() {
            if (asked++ === 0) other.cache.save(roomOf(wall(5)), { now: true })
            return NOW + DAY_MS + 1
        },
    }
    await visit(storage, { clock }).follow()
    assert.ok(asked > 0)
    assert.deepEqual(records(storage).map(({ positions }) => positions.length), [15])
})

test('one room is kept for a device, the last one saved', async () => {
    const storage = await savedWall()
    const page = visit(storage)
    await page.follow({ mapStamp: 8 })
    await page.save(roomOf(wall(5)), { now: true })
    assert.deepEqual(records(storage).map(({ mapStamp, positions }) => [mapStamp, positions.length]), [[8, 15]])
})

test('a save cut short leaves the room saved before', async () => {
    const storage = await savedWall()
    const page = visit(storage)
    await page.follow()
    page.compare()
    storage.fault = 'cut'
    await page.save(roomOf(wall(5)), { now: true })
    storage.fault = null
    const next = visit(storage)
    await next.follow()
    assert.equal(next.compare()[2].count, 20)
})

test('a first save cut short leaves none', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    storage.fault = 'cut'
    await page.save(roomOf(wall(5)), { now: true })
    storage.fault = null
    const next = visit(storage)
    await next.follow()
    assert.deepEqual(next.compare(), [null, null, null])
    assert.equal(await next.save(roomOf(wall(5)), { now: true }), true)
})

test('two pages on one device leave one whole room, that of the last to save', async () => {
    const storage = createIndexedDb()
    const pages = [visit(storage), visit(storage)]
    await Promise.all(pages.map((page) => page.follow()))
    const sizes = [20, 12]
    for (let round = 0; round < 5; round++) {
        pages.forEach(({ cache }, i) => cache.save(roomOf(wall(sizes[i])), { now: true }))
        pages[round % 2].cache.save(roomOf(wall(3)))
        await settled()
        const [record, ...others] = records(storage)
        assert.equal(others.length, 0)
        assert.equal(makeRoom({ saved: record }).count, 12)
    }
    pages[0].cache.clear()
    pages[1].cache.save(roomOf(wall(12)), { now: true })
    await settled()
    const next = visit(storage)
    await next.follow()
    assert.equal(next.compare(wall(12))[2].count, 12)
})

for (const fault of ['refused', 'blocked']) {
    test(`with storage ${fault} nothing is given or saved, and that is said once`, async () => {
        const storage = Object.assign(createIndexedDb(), { fault })
        const page = visit(storage)
        const said = await warnings(async () => {
            await page.follow()
            assert.deepEqual(page.compare(), [null, null, null])
            for (let i = 1; i < 4; i++) {
                page.clock.ms += 10000
                assert.equal(await page.save(roomOf(wall(5))), false)
            }
            page.cache.clear()
            await settled()
        })
        assert.equal(said.length, 1)
        assert.equal(storage.writes, 0)
    })
}

test('without any storage nothing is given or saved', async () => {
    const page = visit(undefined)
    const said = await warnings(async () => {
        await page.follow()
        assert.deepEqual(page.compare(), [null, null, null])
        await page.save(roomOf(wall(5)), { now: true })
    })
    assert.equal(said.length, 1)
})

test('a storage that never answers holds nothing up', async () => {
    const page = visit(Object.assign(createIndexedDb(), { fault: 'silent' }))
    await page.follow()
    assert.deepEqual(page.compare(), [null, null, null])
    assert.equal(await page.save(roomOf(wall(5)), { now: true }), false)
    page.cache.clear()
    await settled()
})

for (const [name, fault] of [['fails the save', 'full'], ['undoes the save', 'aborted']]) {
    test(`a full storage that ${name} keeps the room saved before, is not tried again, and can still be cleared`, async () => {
        const storage = await savedWall()
        const page = visit(storage)
        await page.follow()
        page.compare()
        storage.fault = fault
        const said = await warnings(async () => {
            assert.equal(await page.save(roomOf(wall(5)), { now: true }), true)
            assert.equal(await page.save(roomOf(wall(5)), { now: true }), false)
        })
        assert.deepEqual(said, ['The room is not kept across reloads: QuotaExceededError'])
        assert.equal(records(storage)[0].positions.length, 60)
        storage.fault = null
        page.cache.clear()
        await settled()
        assert.deepEqual(records(storage), [])
    })
}

test('a saved room that cannot be deleted is said once, and no other is saved', async () => {
    const storage = await savedWall()
    const page = visit(storage)
    await page.follow()
    page.compare()
    storage.fault = 'undeletable'
    const said = await warnings(async () => {
        page.cache.clear()
        await settled()
        page.cache.clear()
        await settled()
    })
    assert.deepEqual(said, ['The room is not kept across reloads: Error: undeletable'])
    assert.equal(await page.save(roomOf(wall(5)), { now: true }), false)
})

test('a loading that fails after a clear leaves the room saved since', async () => {
    const storage = await savedWall()
    storage.fault = 'unreadable'
    const page = visit(storage)
    const said = await warnings(async () => {
        page.cache.follow(PLACE)
        page.cache.clear()
        assert.equal(await page.save(roomOf(wall(5)), { now: true }), true)
    })
    assert.deepEqual(said, [])
    assert.deepEqual(records(storage).map(({ positions }) => positions.length), [15])
})

test('a room that cannot be read, or is not whole, is dropped and the next one is saved', async () => {
    const spoiled = {
        unreadable: (storage) => { storage.fault = 'unreadable' },
        'not whole': (storage) => { records(storage)[0].colors = new Uint8Array(4) },
        'of another format': (storage) => { records(storage)[0].format = 0 },
    }
    for (const [name, spoil] of Object.entries(spoiled)) {
        const storage = await savedWall()
        spoil(storage)
        const page = visit(storage)
        await warnings(() => page.follow())
        assert.deepEqual(page.compare(), [null, null, null], name)
        assert.deepEqual(records(storage), [], name)
        assert.equal(await page.save(roomOf(wall(5)), { now: true }), true, name)
        assert.equal(records(storage).length, 1, name)
    }
})

test('a room there is no memory for is not saved and does no harm', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    await page.follow()
    const said = await warnings(() => page.save({ save() { throw new RangeError('no memory') } }, { now: true }))
    assert.equal(said.length, 1)
    assert.deepEqual(records(storage), [])
})

test('clearing drops the saved room at every moment, and the next room is saved', async () => {
    const moments = {
        'before the place is known': () => {},
        'before the map stamp is known': (page) => page.follow({ mapStamp: null }),
        'while it is loaded': (page) => page.cache.follow(PLACE),
        'while it is compared': async (page) => { await page.follow(); page.compare(wall(20), 2) },
        'after it was given': async (page) => { await page.follow(); page.compare() },
        'while another is saved': async (page) => { await page.follow(); page.compare(); page.cache.save(roomOf(wall(5)), { now: true }) },
    }
    for (const [name, reach] of Object.entries(moments)) {
        const storage = await savedWall()
        const page = visit(storage)
        await reach(page)
        page.cache.clear()
        await page.follow()
        assert.deepEqual(page.compare(), [null, null, null], name)
        assert.deepEqual(records(storage), [], name)
        assert.equal(await page.save(roomOf(wall(5)), { now: true }), true, name)
        await page.follow()
        assert.equal(records(storage).length, 1, name)
    }
})

test('a room cleared at any point of the loading is not given', async () => {
    for (let turns = 0; turns < 8; turns++) {
        const page = visit(await savedWall())
        page.cache.follow(PLACE)
        for (let i = 0; i < turns; i++) await new Promise((next) => { setImmediate(next) })
        page.cache.clear()
        await settled()
        assert.deepEqual(page.compare(), [null, null, null], `after ${turns} turns`)
    }
})

test('nothing is saved after a clear while the place is not known', async () => {
    const storage = createIndexedDb()
    const page = visit(storage)
    page.cache.clear()
    assert.equal(await page.save(roomOf(wall(5)), { now: true }), false)
    assert.equal(storage.writes, 0)
})

test('a new place before anything was loaded leaves the saved room to be compared', async () => {
    const storage = await savedWall()
    const page = visit(storage)
    page.cache.moved()
    await page.follow()
    assert.ok(page.compare()[2])
    page.cache.moved()
    await settled()
    assert.deepEqual(records(storage), [])
})

test('a new place while the saved room is loaded or compared drops it', async () => {
    for (const scans of [null, 0, 2]) {
        const storage = await savedWall()
        const page = visit(storage)
        page.cache.follow(PLACE)
        if (scans !== null) {
            await settled()
            page.compare(wall(20), scans)
        }
        page.cache.moved()
        await settled()
        assert.deepEqual(page.compare(), [null, null, null])
        assert.deepEqual(records(storage), [])
    }
})
