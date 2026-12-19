// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { pathLength, ribbonQuads } from './ribbon.js'

const RESAMPLE_M = 0.25
const MAX_START_OFFSET_M = 1.0
const EDGE_STEP_FACTOR = 1.5
const BLOCKED_COST = 99
const COST_PER_STEP_LENGTH = 100
const UNKNOWN_COST = -1
const NEIGHBOURS = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
]

/**
 * Grows blocked cells by a disc.
 * @param {{width: number, height: number, blocked: Uint8Array}} grid Row-major, 1 where blocked.
 * @param {number} radiusCells Disc radius in cells; a cell is marked when its centre is within it.
 * @returns {Uint8Array} New row-major array, 1 where blocked after growing.
 */
export function inflate({ width, height, blocked }, radiusCells) {
    const r = Math.floor(radiusCells)
    const offsets = []
    for (let dr = -r; dr <= r; dr++) {
        for (let dc = -r; dc <= r; dc++) {
            if (dc * dc + dr * dr <= radiusCells * radiusCells) offsets.push([dc, dr])
        }
    }
    const out = new Uint8Array(blocked.length)
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            if (!blocked[row * width + col]) continue
            for (const [dc, dr] of offsets) {
                const c = col + dc
                const rr = row + dr
                if (c >= 0 && rr >= 0 && c < width && rr < height) out[rr * width + c] = 1
            }
        }
    }
    return out
}

function createHeap() {
    const items = []
    const before = (a, b) => a.f < b.f || (a.f === b.f && (a.h < b.h || (a.h === b.h && a.seq < b.seq)))
    return {
        get size() { return items.length },
        push(item) {
            items.push(item)
            let i = items.length - 1
            while (i > 0) {
                const parent = (i - 1) >> 1
                if (!before(items[i], items[parent])) break
                ;[items[i], items[parent]] = [items[parent], items[i]]
                i = parent
            }
        },
        pop() {
            const top = items[0]
            const last = items.pop()
            if (items.length > 0) {
                items[0] = last
                let i = 0
                for (;;) {
                    const l = 2 * i + 1
                    const r = l + 1
                    let best = i
                    if (l < items.length && before(items[l], items[best])) best = l
                    if (r < items.length && before(items[r], items[best])) best = r
                    if (best === i) break
                    ;[items[i], items[best]] = [items[best], items[i]]
                    i = best
                }
            }
            return top
        },
    }
}

function octile(dc, dr) {
    const a = Math.abs(dc)
    const b = Math.abs(dr)
    return Math.max(a, b) + (Math.SQRT2 - 1) * Math.min(a, b)
}

function lineClear(isBlocked, width, from, to) {
    const dc = Math.abs(to.col - from.col)
    const dr = Math.abs(to.row - from.row)
    const sc = Math.sign(to.col - from.col)
    const sr = Math.sign(to.row - from.row)
    let col = from.col
    let row = from.row
    let ic = 0
    let ir = 0
    while (ic < dc || ir < dr) {
        const side = (1 + 2 * ic) * dr - (1 + 2 * ir) * dc
        if (side === 0) {
            if (isBlocked(row * width + col + sc) || isBlocked((row + sr) * width + col)) return false
            col += sc
            row += sr
            ic++
            ir++
        } else if (side < 0) {
            col += sc
            ic++
        } else {
            row += sr
            ir++
        }
        if ((ic < dc || ir < dr) && isBlocked(row * width + col)) return false
    }
    return true
}

function shortcut(cells, sight, width, stepFactor) {
    const factorAt = (idx) => stepFactor?.[idx] ?? 1
    const out = [cells[0]]
    let i = 0
    while (i < cells.length - 1) {
        const highestTo = []
        let highest = 1
        for (let k = i; k < cells.length; k++) {
            highest = Math.max(highest, factorAt(cells[k].row * width + cells[k].col))
            highestTo[k] = highest
        }
        let j = cells.length - 1
        const isBlocked = (idx) => sight[idx] === 1 || factorAt(idx) > highestTo[j]
        while (j > i + 1 && !lineClear(isBlocked, width, cells[i], cells[j])) j--
        out.push(cells[j])
        i = j
    }
    return out
}

function search(grid, start, goal) {
    const { width, height, blocked, stepFactor } = grid
    const inside = (c) => c.col >= 0 && c.row >= 0 && c.col < width && c.row < height
    if (!inside(start) || !inside(goal)) return null
    const startIdx = start.row * width + start.col
    const goalIdx = goal.row * width + goal.col
    if (blocked[startIdx]) return null

    const sight = inflate(grid, 1)
    const cost = new Float64Array(width * height).fill(Infinity)
    const came = new Int32Array(width * height).fill(-1)
    const closed = new Uint8Array(width * height)
    const open = createHeap()
    let seq = 0
    let nearestIdx = startIdx
    let nearestDistance = Infinity
    cost[startIdx] = 0
    const h0 = octile(goal.col - start.col, goal.row - start.row)
    open.push({ idx: startIdx, f: h0, h: h0, seq: seq++ })

    while (open.size > 0) {
        const { idx } = open.pop()
        if (closed[idx]) continue
        if (idx === goalIdx) break
        closed[idx] = 1
        const col = idx % width
        const row = (idx - col) / width
        const distance = Math.hypot(goal.col - col, goal.row - row)
        if (distance < nearestDistance) {
            nearestDistance = distance
            nearestIdx = idx
        }
        for (const [dc, dr] of NEIGHBOURS) {
            const c = col + dc
            const r = row + dr
            if (c < 0 || r < 0 || c >= width || r >= height) continue
            const next = r * width + c
            if (blocked[next] || closed[next]) continue
            if (dc !== 0 && dr !== 0 && blocked[row * width + c] && blocked[r * width + col]) continue
            const length = dc !== 0 && dr !== 0 ? Math.SQRT2 : 1
            const g = cost[idx] + length * (sight[next] ? EDGE_STEP_FACTOR : 1) * (stepFactor?.[next] ?? 1)
            if (g >= cost[next]) continue
            cost[next] = g
            came[next] = idx
            const h = octile(goal.col - c, goal.row - r)
            open.push({ idx: next, f: g + h, h, seq: seq++ })
        }
    }
    const reached = goalIdx === startIdx || came[goalIdx] >= 0

    const cells = []
    for (let idx = reached ? goalIdx : nearestIdx; idx !== -1; idx = came[idx]) {
        cells.push({ col: idx % width, row: Math.floor(idx / width) })
    }
    cells.reverse()
    return { cells: shortcut(cells, sight, width, stepFactor), reached }
}

/**
 * A* on the 8-connected grid, then shortcut by line of sight. A diagonal step may not pass
 * between two blocked cells. A step into a free cell with a blocked 4-neighbour costs 1.5 times
 * as much, and a step into any cell is multiplied by the cell's step factor. A shortcut is taken
 * only where every cell it crosses between its two end cells, and the 4-neighbours of those
 * cells, are free, and no cell it crosses has a higher step factor than every cell of the route
 * it replaces.
 * @param {{width: number, height: number, blocked: Uint8Array, stepFactor: (Float32Array|undefined)}} grid
 *   Row-major; blocked is 1 where blocked, stepFactor is at least 1 for each cell and 1 everywhere
 *   when absent.
 * @param {{col: number, row: number}} start
 * @param {{col: number, row: number}} goal
 * @returns {{col: number, row: number}[]|null} Cells from start to goal; null when start or goal
 *   is outside the grid or blocked, or no route exists.
 */
export function findPath(grid, start, goal) {
    const found = search(grid, start, goal)
    return found?.reached ? found.cells : null
}

function resample(points, maxStepM) {
    const out = [points[0]]
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]
        const b = points[i]
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / maxStepM - 1e-9))
        for (let k = 1; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
        out.push(b)
    }
    return out
}

function nearestIndex(points, p) {
    let best = 0
    let bestDist = Infinity
    points.forEach((q, i) => {
        const d = Math.hypot(q.x - p.x, q.y - p.y)
        if (d < bestDist) {
            best = i
            bestDist = d
        }
    })
    return { index: best, distance: bestDist }
}

function anchorPath(path, index, start) {
    const rest = index < path.length - 1 ? path.slice(index + 1) : [path[index]]
    const head = { x: start.x, y: start.y }
    return [head, ...resample([head, rest[0]], RESAMPLE_M).slice(1), ...rest.slice(1)]
}

function outline(path, widthM) {
    const quads = ribbonQuads(path, widthM)
    if (quads.length === 0) return []
    const left = [quads[0][0], ...quads.map((q) => q[1])]
    const right = [quads[quads.length - 1][2], ...quads.map((q) => q[3]).reverse()]
    return [...left, ...right]
}

function blockedCells(grid, remembered, planThroughRemembered) {
    const { data } = grid
    const blocked = new Uint8Array(data.length)
    for (let i = 0; i < data.length; i++) {
        const v = data[i]
        if (v >= BLOCKED_COST || v === UNKNOWN_COST || (!planThroughRemembered && remembered && remembered[i])) {
            blocked[i] = 1
        }
    }
    return blocked
}

function stepFactors({ data }) {
    const factors = new Float32Array(data.length).fill(1)
    for (let i = 0; i < data.length; i++) {
        if (data[i] > 0 && data[i] < BLOCKED_COST) factors[i] += data[i] / COST_PER_STEP_LENGTH
    }
    return factors
}

const result = (state, reason = '') => ({ state, reason, path: [], corridor: [], clearLength: 0 })
const copyPoints = (points) => points.map((p) => ({ x: p.x, y: p.y }))
const copyOutput = (output) => ({ ...output, path: copyPoints(output.path), corridor: copyPoints(output.corridor) })

/**
 * Simulated planner that keeps one plan per goal and replans when its path is blocked.
 * @param {object} opts
 * @param {number} [opts.footprintWidthM=0.6] Footprint width in metres; obstacles grow by half of it.
 * @param {number} [opts.minGoalDistanceM=0.6] Goals closer than this to the start are refused, in metres.
 * @param {number} [opts.planningUpdates=0] Updates a newly accepted goal reports 'planning' before its first plan.
 * @param {number} [opts.replanningUpdates=0] Further updates a blocked plan reports 'replanning' after the update
 *   that finds it blocked, before it is planned again.
 * @returns {{update: function(object): object, reset: function(): void}}
 *   update({grid, frame, remembered, planThroughRemembered, start, goal}) takes a decoded
 *   OccupancyGrid, its gridFrame, a row-major Uint8Array (1 where remembered) or null, whether
 *   remembered cells may be planned through, and start and goal points in the grid's frame in
 *   metres (goal may be null). A cell of cost 1 to 98 is free, and a step into it is longer by
 *   cost / 100 of its length when a path is chosen. It returns {state, reason, path, corridor, clearLength}: state is one
 *   of 'no_goal', 'goal_refused', 'goal_blocked', 'planning', 'valid', 'replanning', 'no_path'; reason
 *   is set for 'goal_refused'; path is points at most 0.25 m apart; corridor is the closed outline of
 *   the path swept by the footprint width; clearLength is in metres. 'planning' has an empty path.
 *   'goal_blocked' (the goal's cell is not free) and 'no_path' (no route reaches the goal) return a
 *   path from start to the centre of the reachable cell nearest the goal, planned again on every
 *   update and empty when that cell is the start's.
 *   A kept plan starts at start and continues from its point nearest to start; it is planned again
 *   when start is more than 1 m from every point of it. 'replanning' returns the kept plan and the
 *   length of its clear part; when the blockage clears before the plan is replaced, the kept plan is
 *   'valid' again. Whether a goal is outside the map or too close is decided on the first update
 *   after the goal is set or changed, and holds until it changes or is cleared. Returned arrays are
 *   copies. reset() forgets the current goal and plan.
 */
export function createPlanner({ footprintWidthM = 0.6, minGoalDistanceM = 0.6, planningUpdates = 0, replanningUpdates = 0 } = {}) {
    let plan = null
    let goalSeen = null
    let refusal = null
    let planningLeft = 0
    let replanningLeft = null

    const withPath = (path) => ({
        path,
        output: { state: 'valid', reason: '', path, corridor: outline(path, footprintWidthM), clearLength: pathLength(path) },
    })
    const drop = (state, reason) => {
        plan = null
        replanningLeft = null
        return result(state, reason)
    }

    function update({ grid, frame, remembered, planThroughRemembered, start, goal }) {
        if (!goal) {
            goalSeen = null
            return drop('no_goal')
        }
        if (!goalSeen || goalSeen.x !== goal.x || goalSeen.y !== goal.y) {
            plan = null
            goalSeen = { x: goal.x, y: goal.y }
            replanningLeft = null
            if (!frame.contains(goal.x, goal.y)) refusal = 'outside the map'
            else if (Math.hypot(goal.x - start.x, goal.y - start.y) < minGoalDistanceM) refusal = 'too close'
            else refusal = null
            planningLeft = refusal ? 0 : planningUpdates
        }
        if (refusal) return result('goal_refused', refusal)
        if (planningLeft > 0) {
            planningLeft--
            return result('planning')
        }

        const { width, height } = frame
        const blocked = blockedCells(grid, remembered, planThroughRemembered)
        const goalCell = frame.pointToCell(goal.x, goal.y)
        if (!goalCell) return drop('no_path')
        const goalBlocked = blocked[goalCell.row * width + goalCell.col] === 1
        if (goalBlocked) {
            plan = null
            replanningLeft = null
        }

        const radiusCells = Math.ceil(footprintWidthM / 2 / frame.resolution - 1e-9)
        const inflated = inflate({ width, height, blocked }, radiusCells)
        const startCell = frame.pointToCell(start.x, start.y)
        if (startCell) inflated[startCell.row * width + startCell.col] = 0

        if (plan) {
            const nearest = nearestIndex(plan.path, start)
            plan = nearest.distance > MAX_START_OFFSET_M ? null : withPath(anchorPath(plan.path, nearest.index, start))
        }

        if (plan) {
            const isBlocked = (p) => {
                const cell = frame.pointToCell(p.x, p.y)
                return !cell || inflated[cell.row * width + cell.col] === 1
            }
            const firstBlocked = plan.path.findIndex(isBlocked)
            if (firstBlocked < 0) {
                replanningLeft = null
                return copyOutput(plan.output)
            }
            const output = { ...plan.output, state: 'replanning', clearLength: pathLength(plan.path.slice(0, firstBlocked)) }
            replanningLeft = replanningLeft === null ? replanningUpdates : replanningLeft - 1
            if (replanningLeft >= 0) return copyOutput(output)
        }
        plan = null
        replanningLeft = null

        const found = startCell && search({ width, height, blocked: inflated, stepFactor: stepFactors(grid) }, startCell, goalCell)
        const cells = found ? found.cells : []
        const head = { x: start.x, y: start.y }
        if (!found?.reached) {
            const state = goalBlocked ? 'goal_blocked' : 'no_path'
            if (cells.length < 2) return result(state)
            const short = withPath(resample([head, ...cells.slice(1).map((c) => frame.cellToPoint(c.col, c.row))], RESAMPLE_M))
            return copyOutput({ ...short.output, state })
        }
        const points = [head, ...cells.slice(1, -1).map((c) => frame.cellToPoint(c.col, c.row)), { x: goal.x, y: goal.y }]
        plan = withPath(resample(points, RESAMPLE_M))
        return copyOutput(plan.output)
    }

    return {
        update,
        reset() {
            plan = null
            goalSeen = null
            refusal = null
            planningLeft = 0
            replanningLeft = null
        },
    }
}
