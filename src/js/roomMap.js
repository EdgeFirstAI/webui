// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { JUMP_M, applyPose, invertPose } from './poseTrack.js'
import { DISCONTINUITY_MS } from './stamp.js'

// The surfaces that LiDAR scans have hit, one point for each cell, coloured by the camera. No DOM or three.js dependency.

const CELL_M = 0.03
/** Scans that hit a cell before its point is added. */
export const SCANS_TO_ADD = 3
/** Points at most this far from the sensor are left out, metres. */
export const NEAREST_M = 0.75
/** Points higher than this above the floor are left out, metres. */
export const HIGHEST_M = 2.55
/** Points a room holds. */
export const ROOM_CAPACITY = 1_200_000
/** Cells that wait for their point. */
const WAITING_CAPACITY = 1_000_000
/** Share of the way a point's colour moves to that of a later sighting. */
export const COLOR_SHARE = 0.2
const EVEN_BRIGHTNESS = 255
/** Changed slots at most this far apart are given in one run. */
const RUN_GAP = 64
/** Points compared with a room are more than this above the floor, metres. */
const COMPARED_FROM_M = 0.25
/** How far from a point of the room a compared point matches it, metres. */
const MATCH_M = 0.06
/** One in this many of the compared points of a scan is compared at several places. */
const COMPARED_EVERY = 8
/** About the side of the squares of directions in which the nearest return of a scan is kept, degrees. */
const DIRECTION_DEG = 1
/** A scan sees past a point when the returns in its direction are farther than the point by more than this, metres, */
const PAST_M = 0.1
/** plus this share of the point's distance. */
const PAST_SHARE = 0.02
/** Scans in a row that see past a point before it is removed. */
export const SCANS_TO_REMOVE = 5
/** Slots looked at in each scan. */
export const LOOKED_AT = 200_000
/** x, y and z of a slot whose point was removed, metres. */
export const NOWHERE_M = 1e6

const CELLS_A_SIDE = 2 ** 17
const HALF_SIDE = CELLS_A_SIDE / 2

/** Side of the squares of the image that people cover, pixels. */
const COVER_PX = 8

const NONE = -1

const MATCH_CELLS = Math.ceil(MATCH_M / CELL_M)
/** Added to the number of a cell, the numbers of the cells that a match can be in, nearest first. */
const MATCH_STEPS = (() => {
    const side = Array.from({ length: 2 * MATCH_CELLS + 1 }, (_, i) => i - MATCH_CELLS)
    const steps = side.flatMap((x) => side.flatMap((y) => side.map((z) => [x, y, z])))
    steps.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
    return steps.map(([x, y, z]) => (x * CELLS_A_SIDE + y) * CELLS_A_SIDE + z)
})()

/** Slots `first` to `end` in the order they were last touched. */
function createQueue(first, end, older, newer) {
    let oldest = NONE
    let newest = NONE
    let next = first
    let freed = NONE
    let linked = 0

    function link(slot) {
        linked++
        older[slot] = newest
        newer[slot] = NONE
        if (newest === NONE) oldest = slot
        else newer[newest] = slot
        newest = slot
    }

    function unlink(slot) {
        linked--
        if (older[slot] === NONE) oldest = newer[slot]
        else newer[older[slot]] = newer[slot]
        if (newer[slot] === NONE) newest = older[slot]
        else older[newer[slot]] = older[slot]
    }

    return {
        /** Slots up to the last one taken, with those freed before it. */
        get used() {
            return next - first
        },
        /** Slots that are taken. */
        get count() {
            return linked
        },
        /** The slots that are taken, the oldest first. */
        slots() {
            const slots = new Int32Array(linked)
            for (let slot = oldest, i = 0; slot !== NONE; slot = newer[slot]) slots[i++] = slot
            return slots
        },
        /** A slot, now the newest. `replaced` is called with the oldest one before it is taken again. */
        take(replaced) {
            let slot = freed
            if (freed !== NONE) {
                freed = newer[freed]
            } else if (next < end) {
                slot = next++
            } else {
                slot = oldest
                replaced(slot)
                unlink(slot)
            }
            link(slot)
            return slot
        },
        touch(slot) {
            if (slot === newest) return
            unlink(slot)
            link(slot)
        },
        free(slot) {
            unlink(slot)
            newer[slot] = freed
            freed = slot
        },
        clear() {
            oldest = NONE
            newest = NONE
            next = first
            freed = NONE
            linked = 0
        },
    }
}

/** A number for the cell of a place, negative or NaN outside the cells there are. */
function cellOf(x, y, z) {
    const column = Math.floor(x / CELL_M) + HALF_SIDE
    const row = Math.floor(y / CELL_M) + HALF_SIDE
    const layer = Math.floor(z / CELL_M) + HALF_SIDE
    if (Math.min(column, row, layer) < 0 || Math.max(column, row, layer) >= CELLS_A_SIDE) return NONE
    return (column * CELLS_A_SIDE + row) * CELLS_A_SIDE + layer
}

/** Cells by their number. Slots with the same bucket are chained through `chain`; 0 ends a chain. */
function createIndex(size, cells) {
    const buckets = new Int32Array(2 ** Math.ceil(Math.log2(size)))
    const chain = new Int32Array(size)

    function bucketOf(cell) {
        const high = Math.floor(cell / 2 ** 26)
        const mixed = Math.imul(cell - high * 2 ** 26, 0x9e3779b1) ^ Math.imul(high, 0x85ebca6b)
        return (mixed ^ (mixed >>> 15)) & (buckets.length - 1)
    }

    return {
        find(cell) {
            let slot = buckets[bucketOf(cell)] - 1
            while (slot !== NONE && cells[slot] !== cell) slot = chain[slot] - 1
            return slot
        },
        add(slot, cell) {
            const bucket = bucketOf(cell)
            cells[slot] = cell
            chain[slot] = buckets[bucket]
            buckets[bucket] = slot + 1
        },
        remove(slot) {
            const bucket = bucketOf(cells[slot])
            if (buckets[bucket] === slot + 1) {
                buckets[bucket] = chain[slot]
                return
            }
            let before = buckets[bucket] - 1
            while (chain[before] !== slot + 1) before = chain[before] - 1
            chain[before] = chain[slot]
        },
        clear() {
            buckets.fill(0)
        },
    }
}

const RECOLORED = 1
const MOVED = 2

/** Slots that changed, each listed once. */
function createChanges(size) {
    /** RECOLORED or MOVED for each slot listed, 0 for the others. */
    const listed = new Uint8Array(size)
    let slots = new Int32Array(1024)
    let count = 0
    return {
        add(slot, change) {
            const before = listed[slot]
            listed[slot] = Math.max(before, change)
            if (before) return
            if (count === slots.length) {
                const longer = new Int32Array(count * 2)
                longer.set(slots)
                slots = longer
            }
            slots[count++] = slot
        },
        /** The slots in ascending order and the change of each, now unlisted; valid until the next `add`. */
        take() {
            const taken = slots.subarray(0, count).sort()
            const kinds = Uint8Array.from(taken, (slot) => listed[slot])
            for (const slot of taken) listed[slot] = 0
            count = 0
            return { slots: taken, kinds }
        },
    }
}

/**
 * The pixels in which a camera sees places, leaving out those behind a person.
 * @param {object} picture
 * @param {number} picture.width Pixels.
 * @param {number} picture.height Pixels.
 * @param {Uint8ClampedArray} picture.pixels RGBA, row by row from the top.
 * @param {{k: {fx: number, fy: number, cx: number, cy: number}, pose: {p: number[], q: number[]}}} picture.calibration
 *   The camera matrix for this size, and the pose of the camera's optical frame in the frame of the places.
 * @param {{count: number, positions: Float32Array, people: Uint8Array}} scan x, y and z of each point, metres, and
 *   1 for a point left out for people.
 * @returns {function(number, number, number): number} Offset in `pixels` of the pixel a place is seen in; -1 for one
 *   outside the image, behind the camera, or farther than such a point in the same COVER_PX square of the
 *   image or one beside it.
 */
export function createCameraView({ width, height, calibration: { k, pose } }, { count, positions, people }) {
    const back = invertPose(pose)
    const origin = applyPose(back, 0, 0, 0)
    const [ax, ay, az] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => applyPose(back, ...axis).map((v, i) => v - origin[i]))
    const columns = Math.ceil(width / COVER_PX)
    const rows = Math.ceil(height / COVER_PX)
    const covered = new Float32Array(columns * rows).fill(Infinity)
    const seen = { u: 0, v: 0, depth: 0 }

    function project(x, y, z) {
        seen.depth = origin[2] + ax[2] * x + ay[2] * y + az[2] * z
        seen.u = k.cx + (k.fx * (origin[0] + ax[0] * x + ay[0] * y + az[0] * z)) / seen.depth
        seen.v = k.cy + (k.fy * (origin[1] + ax[1] * x + ay[1] * y + az[1] * z)) / seen.depth
        return seen.depth > 0
    }

    function cover(column, row, depth) {
        for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
            for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) {
                covered[r * columns + c] = Math.min(covered[r * columns + c], depth)
            }
        }
    }

    for (let i = 0; i < count; i++) {
        if (!people[i] || !project(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])) continue
        cover(Math.floor(seen.u / COVER_PX), Math.floor(seen.v / COVER_PX), seen.depth)
    }

    return (x, y, z) => {
        if (!project(x, y, z) || !(seen.u >= 0 && seen.u < width && seen.v >= 0 && seen.v < height)) return NONE
        const column = Math.floor(seen.u)
        const row = Math.floor(seen.v)
        if (seen.depth > covered[Math.floor(row / COVER_PX) * columns + Math.floor(column / COVER_PX)]) return NONE
        return (row * width + column) * 4
    }
}

const COLUMNS = 360 / DIRECTION_DEG
const ROWS = 180 / DIRECTION_DEG
const SQUARES_A_RADIAN = 180 / Math.PI / DIRECTION_DEG

/** The angle of (x, y) from the x axis, -π to π, within 0.004 radians. */
function angleOf(y, x) {
    const across = Math.abs(x)
    const up = Math.abs(y)
    const share = across > up ? up / across : across / (up || 1)
    const eighth = share * (Math.PI / 4 + 0.273 * (1 - share))
    const quarter = across > up ? eighth : Math.PI / 2 - eighth
    const half = x < 0 ? Math.PI - quarter : quarter
    return y < 0 ? -half : half
}

/**
 * How far a scan sees in each direction from the sensor.
 * @returns {{take: function({count: number, positions: Float32Array, sensor: number[]}): void,
 *   isPast: function(number, number, number): boolean}}
 *   take replaces the scan by another: x, y and z of each return and of the sensor, metres. isPast says whether the scan
 *   sees past a place: there are returns in the place's DIRECTION_DEG square and in those to its left, to its right, above
 *   and below it, and all returns in it and in the eight squares around it are farther than the place by more than PAST_M
 *   and PAST_SHARE of its distance.
 */
function createSight() {
    const nearest = new Float32Array(COLUMNS * ROWS)
    const returned = new Uint8Array(COLUMNS * ROWS)
    let sensorX = 0
    let sensorY = 0
    let sensorZ = 0
    /** Distance of the place last given to squareOf. */
    let range = 0

    function squareOf(x, y, z) {
        const dx = x - sensorX
        const dy = y - sensorY
        const dz = z - sensorZ
        const flat = Math.sqrt(dx * dx + dy * dy)
        range = Math.sqrt(flat * flat + dz * dz)
        const column = Math.min(COLUMNS - 1, Math.floor((angleOf(dy, dx) + Math.PI) * SQUARES_A_RADIAN))
        const row = Math.min(ROWS - 1, Math.floor((angleOf(dz, flat) + Math.PI / 2) * SQUARES_A_RADIAN))
        return row * COLUMNS + column
    }

    function isSurrounded(square) {
        const column = square % COLUMNS
        const first = square - column
        return returned[square] === 1
            && returned[first + (column + 1) % COLUMNS] === 1
            && returned[first + (column + COLUMNS - 1) % COLUMNS] === 1
            && returned[square + COLUMNS] === 1
            && returned[square - COLUMNS] === 1
    }

    return {
        take({ count, positions, sensor }) {
            [sensorX, sensorY, sensorZ] = sensor
            nearest.fill(Infinity)
            returned.fill(0)
            for (let i = 0; i < count; i++) {
                const square = squareOf(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
                const column = square % COLUMNS
                const row = (square - column) / COLUMNS
                returned[square] = 1
                for (let r = Math.max(0, row - 1); r <= Math.min(ROWS - 1, row + 1); r++) {
                    for (let c = column - 1; c <= column + 1; c++) {
                        const beside = r * COLUMNS + ((c + COLUMNS) % COLUMNS)
                        if (range < nearest[beside]) nearest[beside] = range
                    }
                }
            }
        },
        isPast(x, y, z) {
            const square = squareOf(x, y, z)
            return nearest[square] - range > PAST_M + PAST_SHARE * range && isSurrounded(square)
        },
    }
}

/** Whether the room takes a point at a distance from the sensor and a height above the floor, metres. */
const isInReach = (range, height) => range > NEAREST_M && height <= HIGHEST_M

/**
 * The room: at most `capacity` points, the first one found in each 3 cm cell in the SCANS_TO_ADD-th scan that hits it.
 * A full room replaces the point whose cell was hit longest ago. A point is removed once SCANS_TO_REMOVE scans in a row
 * have seen past it, and its cell then starts again without hits. Of the cells without a point the last `waiting` hit are
 * remembered.
 * @param {{capacity?: number, waiting?: number, saved?: object}} [options] `saved` is what `save` of another room gave,
 *   which the room starts with, all its points new.
 * @returns {{add: function(object, (object|null)=): void, takeRuns: function(): object[], save: function(): object,
 *   compare: function(object): {compared: number, matched: number},
 *   compareMoved: function(object, number[][]): number[], clear: function(): void, count: number, empty: boolean}}
 *   add({count, positions, ranges, reflect, people, floorZ, sensor}, picture) takes a scan: x, y and z of each point in a
 *   frame fixed to the floor with z up, and its distance from the sensor, metres; its reflectivity 0 to 255, or null for a
 *   cloud without; 1 in `people` for the points left out for people; the height of the floor; and x, y and z of the
 *   sensor. Points up to NEAREST_M from the sensor and more than HIGHEST_M above the floor are left out. `picture` is as
 *   createCameraView takes it. The first time the camera sees a cell the cell takes the pixel's colour, and moves
 *   COLOR_SHARE of the way at each later scan. The points that the last scan saw past and those of the next LOOKED_AT
 *   slots are looked at in each scan, with all its returns, also those left out.
 *   takeRuns gives the points that are new, recoloured or removed since the last call, `{first, count, positions, colors}`
 *   for each run of the point slots: x, y and z, and red, green, blue and brightness 0 to 255 of each. Slots at most
 *   RUN_GAP apart are in one run, with the unchanged slots between them, and the runs are in the order of the slots. A slot
 *   whose point was removed has NOWHERE_M for x, y and z and 0 for the colours until another point takes it. positions is
 *   null for a run without a new or removed point. Red, green and blue are 0 until the camera has seen the cell and at
 *   least 1 after that. Brightness is the reflectivity of the point, 255 without.
 *   save gives a copy of the room, longest ago hit first: `positions`, x, y and z of each point; `colors`, red, green,
 *   blue and brightness of each; `cells`, a number for each cell without a point; and `hits`, red, green and blue of each
 *   of those cells and the scans that hit it.
 *   compare takes a scan as add does and leaves the room as it is. `compared` is the number of its points that the room
 *   takes and that are more than COMPARED_FROM_M above the floor, and `matched` that of those at most MATCH_M from a point
 *   of the room.
 *   compareMoved(scan, moves) gives, for each [x, y, turn] of `moves`, the `matched` of the scan's points turned by it about
 *   the sensor and then moved, of every COMPARED_EVERY-th point that compare counts. x and y are in metres and turn, 0 when
 *   left out, in degrees counterclockwise. The points compared are the same for every move.
 *   count is the number of points. empty is whether no cell was hit since the last clear.
 * @throws {RangeError} When `saved` is not whole or does not fit, or there is no memory for the room.
 */
export function createRoomMap({ capacity = ROOM_CAPACITY, waiting = WAITING_CAPACITY, saved = null } = {}) {
    const size = capacity + waiting
    const older = new Int32Array(size)
    const newer = new Int32Array(size)
    const points = createQueue(0, capacity, older, newer)
    const others = createQueue(capacity, size, older, newer)
    const cells = new Float64Array(size)
    const index = createIndex(size, cells)
    const hitIn = new Uint32Array(size)
    const scansHit = new Uint8Array(waiting)
    const colors = new Uint8Array(size * 4)
    const positions = new Float32Array(capacity * 3)
    const changes = createChanges(capacity)
    const sight = createSight()
    /** Scans in a row that saw past each point. */
    const seenPast = new Uint8Array(capacity)
    /** The slots with a count in `seenPast`. */
    let counted = []
    let nextLookedAt = 0
    let scanNumber = 0

    const drop = (slot) => index.remove(slot)

    function startCell(cell) {
        const slot = others.take(drop)
        index.add(slot, cell)
        scansHit[slot - capacity] = 0
        colors.fill(0, slot * 4, slot * 4 + 4)
        return slot
    }

    function addPoint(from, cell) {
        index.remove(from)
        const slot = points.take(drop)
        index.add(slot, cell)
        colors.copyWithin(slot * 4, from * 4, from * 4 + 4)
        others.free(from)
        return slot
    }

    /** Whether the colour changed. */
    function recolor(slot, pixels, at) {
        const c = slot * 4
        const share = colors[c] === 0 ? 1 : COLOR_SHARE
        let changed = false
        for (let i = 0; i < 3; i++) {
            const before = colors[c + i]
            colors[c + i] = Math.max(1, Math.round(before + (pixels[at + i] - before) * share))
            if (colors[c + i] !== before) changed = true
        }
        return changed
    }

    function removePoint(slot) {
        index.remove(slot)
        points.free(slot)
        positions.fill(NOWHERE_M, slot * 3, slot * 3 + 3)
        colors.fill(0, slot * 4, slot * 4 + 4)
        seenPast[slot] = 0
        changes.add(slot, MOVED)
    }

    /**
     * Count a scan that sees past a point whose cell it did not hit, and remove the point after SCANS_TO_REMOVE. Whether
     * it has a count now.
     */
    function look(slot) {
        const at = slot * 3
        if (hitIn[slot] === scanNumber || !sight.isPast(positions[at], positions[at + 1], positions[at + 2])) seenPast[slot] = 0
        else if (++seenPast[slot] === SCANS_TO_REMOVE) removePoint(slot)
        return seenPast[slot] > 0
    }

    /** Look at the points that have a count, and at the next LOOKED_AT slots. */
    function removeSeenPast(scan) {
        sight.take(scan)
        counted = counted.filter((slot) => seenPast[slot] > 0 && look(slot))
        const { used } = points
        for (let left = Math.min(used, LOOKED_AT); left > 0; left--) {
            if (nextLookedAt >= used) nextLookedAt = 0
            const slot = nextLookedAt++
            if (seenPast[slot] === 0 && positions[slot * 3] !== NOWHERE_M && look(slot)) counted.push(slot)
        }
    }

    /** Mark the cells hit by the points of a scan that the room does not take. */
    function markLeftOut({ count, positions: at, ranges, people, floorZ }) {
        for (let i = 0; i < count; i++) {
            if (!people[i] && isInReach(ranges[i], at[i * 3 + 2] - floorZ)) continue
            const cell = cellOf(at[i * 3], at[i * 3 + 1], at[i * 3 + 2])
            const slot = cell >= 0 ? index.find(cell) : NONE
            if (slot !== NONE) hitIn[slot] = scanNumber
        }
    }

    function add(scan, picture = null) {
        const { count, positions: at, ranges, reflect, people, floorZ } = scan
        const pixelOf = picture && createCameraView(picture, scan)
        scanNumber++
        for (let i = 0; i < count; i++) {
            const x = at[i * 3]
            const y = at[i * 3 + 1]
            const z = at[i * 3 + 2]
            if (people[i] || !isInReach(ranges[i], z - floorZ)) continue
            const cell = cellOf(x, y, z)
            if (!(cell >= 0)) continue
            let slot = index.find(cell)
            if (slot === NONE) slot = startCell(cell)
            else if (hitIn[slot] === scanNumber) continue
            hitIn[slot] = scanNumber
            const pixel = pixelOf ? pixelOf(x, y, z) : NONE
            const recolored = pixel !== NONE && recolor(slot, picture.pixels, pixel)
            if (slot < capacity) {
                points.touch(slot)
                if (recolored) changes.add(slot, RECOLORED)
                continue
            }
            if (++scansHit[slot - capacity] < SCANS_TO_ADD) {
                others.touch(slot)
                continue
            }
            slot = addPoint(slot, cell)
            hitIn[slot] = scanNumber
            positions[slot * 3] = x
            positions[slot * 3 + 1] = y
            positions[slot * 3 + 2] = z
            colors[slot * 4 + 3] = reflect ? reflect[i] : EVEN_BRIGHTNESS
            changes.add(slot, MOVED)
        }
        markLeftOut(scan)
        removeSeenPast(scan)
    }

    function takeRuns() {
        const { slots, kinds } = changes.take()
        const runs = []
        for (let i = 0; i < slots.length; i++) {
            const first = slots[i]
            let moved = kinds[i] === MOVED
            while (slots[i + 1] - slots[i] <= RUN_GAP) moved = kinds[++i] === MOVED || moved
            const end = slots[i] + 1
            runs.push({
                first,
                count: end - first,
                positions: moved ? positions.slice(first * 3, end * 3) : null,
                colors: colors.slice(first * 4, end * 4),
            })
        }
        return runs
    }

    function save() {
        const slots = points.slots()
        const cellSlots = others.slots()
        const copy = {
            positions: new Float32Array(slots.length * 3),
            colors: new Uint8Array(slots.length * 4),
            cells: new Float64Array(cellSlots.length),
            hits: new Uint8Array(cellSlots.length * 4),
        }
        slots.forEach((slot, i) => {
            for (let k = 0; k < 3; k++) copy.positions[i * 3 + k] = positions[slot * 3 + k]
            for (let k = 0; k < 4; k++) copy.colors[i * 4 + k] = colors[slot * 4 + k]
        })
        cellSlots.forEach((slot, i) => {
            copy.cells[i] = cells[slot]
            for (let k = 0; k < 3; k++) copy.hits[i * 4 + k] = colors[slot * 4 + k]
            copy.hits[i * 4 + 3] = scansHit[slot - capacity]
        })
        return copy
    }

    function takeCell(queue, cell) {
        if (!(cell >= 0) || index.find(cell) !== NONE) throw new RangeError('saved cell')
        const slot = queue.take(drop)
        index.add(slot, cell)
        return slot
    }

    function load(from) {
        const count = from.colors?.length / 4
        const cellCount = from.cells?.length
        if (!(count <= capacity && cellCount <= waiting) || from.positions?.length !== count * 3 || from.hits?.length !== cellCount * 4) {
            throw new RangeError('saved room')
        }
        positions.set(from.positions)
        colors.set(from.colors)
        for (let i = 0; i < count; i++) {
            changes.add(takeCell(points, cellOf(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])), MOVED)
        }
        for (let i = 0; i < cellCount; i++) {
            const slot = takeCell(others, from.cells[i])
            for (let k = 0; k < 3; k++) colors[slot * 4 + k] = from.hits[i * 4 + k]
            scansHit[slot - capacity] = from.hits[i * 4 + 3]
        }
    }

    function isNearPoint(x, y, z) {
        const cell = cellOf(x, y, z)
        for (const step of MATCH_STEPS) {
            const slot = index.find(cell + step)
            if (slot === NONE || slot >= capacity) continue
            const at = slot * 3
            if ((positions[at] - x) ** 2 + (positions[at + 1] - y) ** 2 + (positions[at + 2] - z) ** 2 <= MATCH_M ** 2) return true
        }
        return false
    }

    function isCompared({ positions: at, ranges, people, floorZ }, i) {
        const height = at[i * 3 + 2] - floorZ
        return !people[i] && height > COMPARED_FROM_M && isInReach(ranges[i], height)
    }

    function compare(scan) {
        const { count, positions: at } = scan
        let compared = 0
        let matched = 0
        for (let i = 0; i < count; i++) {
            if (!isCompared(scan, i)) continue
            compared++
            if (isNearPoint(at[i * 3], at[i * 3 + 1], at[i * 3 + 2])) matched++
        }
        return { compared, matched }
    }

    function compareMoved(scan, moves) {
        const { count, positions: at, sensor: [sensorX, sensorY] } = scan
        const steps = moves.map(([x, y, turn = 0]) => {
            const angle = (turn * Math.PI) / 180
            return { x: sensorX + x, y: sensorY + y, cos: Math.cos(angle), sin: Math.sin(angle) }
        })
        const matched = moves.map(() => 0)
        let compared = 0
        for (let i = 0; i < count; i++) {
            if (!isCompared(scan, i) || compared++ % COMPARED_EVERY !== 0) continue
            const fromX = at[i * 3] - sensorX
            const fromY = at[i * 3 + 1] - sensorY
            steps.forEach(({ x, y, cos, sin }, k) => {
                if (isNearPoint(x + cos * fromX - sin * fromY, y + sin * fromX + cos * fromY, at[i * 3 + 2])) matched[k]++
            })
        }
        return matched
    }

    if (saved) load(saved)

    return {
        add,
        takeRuns,
        save,
        compare,
        compareMoved,
        clear() {
            points.clear()
            others.clear()
            index.clear()
            changes.take()
            seenPast.fill(0)
            counted = []
        },
        get count() {
            return points.count
        },
        get empty() {
            return points.used === 0 && others.used === 0
        },
    }
}

/**
 * When a room no longer fits the frame it was built in.
 * @returns {function({frame: string, mapStamp: (number|null), displayMs: number,
 *   poses: {stampMs: number, p: number[]}[]}): ({reason: string, fromMs: number}|null)}
 *   Takes the name of the grid's frame, the stamp the map began at, null when unknown, the display time, and new
 *   samples of the sensor's place in the frame, metres, oldest first; stamps in ms. Gives why the room must be cleared,
 *   and the stamp from which scans belong to the new one: `frame` for another frame, `mapStamp` for a map that began at
 *   another time, or `poseJump` for a move of more than JUMP_M between two samples; the latest stamp when there is more than one. null while the room stands.
 *   Samples up to the newest one taken are ignored, unless all of them are more than DISCONTINUITY_MS older.
 */
export function createRoomWatch() {
    let frame = null
    let mapStamp = null
    let last = null

    return ({ frame: nextFrame, mapStamp: nextStamp = null, displayMs, poses }) => {
        let cleared = null
        if (nextFrame !== frame) {
            if (frame !== null) cleared = { reason: 'frame', fromMs: displayMs }
            frame = nextFrame
            last = null
        }
        if (nextStamp !== null) {
            if (mapStamp !== null && nextStamp !== mapStamp) cleared ??= { reason: 'mapStamp', fromMs: displayMs }
            mapStamp = nextStamp
        }
        const wentBack = last !== null && poses.length > 0 && last.stampMs - poses.at(-1).stampMs > DISCONTINUITY_MS
        for (const pose of wentBack ? poses : poses.filter(({ stampMs }) => stampMs > (last?.stampMs ?? -Infinity))) {
            const moved = last ? Math.hypot(...pose.p.map((v, i) => v - last.p[i])) : 0
            if (moved > JUMP_M) cleared = { reason: cleared?.reason ?? 'poseJump', fromMs: Math.max(cleared?.fromMs ?? -Infinity, pose.stampMs) }
            last = pose
        }
        return cleared
    }
}
