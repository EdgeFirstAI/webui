// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

const DASH = '–'

const known = (v) => typeof v === 'number' && Number.isFinite(v)
const fixed = (v, digits, unit) => (known(v) ? `${v.toFixed(digits)}${unit}` : DASH)
const count = (v) => (known(v) ? String(v) : DASH)

/**
 * Text of the dynamic obstacle list rows.
 * @param {{label: string, distance: number, speed: (number|null)}[]} obstacles Distance in metres, speed in m/s.
 * @returns {{label: string, distance: string, speed: string}[]} Distance and speed to one decimal with their
 *   units; speed is a dash when null.
 */
export function obstacleRows(obstacles) {
    return obstacles.map((o) => ({
        label: o.label,
        distance: fixed(o.distance, 1, ' m'),
        speed: fixed(o.speed, 1, ' m/s'),
    }))
}

/**
 * Text of the figures panel rows: message rates, grid geometry, planner state, status counters, dropped
 * messages, grid shares and the page's frame rate. A dash stands for a figure not yet known.
 * @param {object} opts
 * @param {{grid: (object|null), plannerState: string, status: (object|null), costmapStatus: (object|null),
 *   shares: ({seen: number, remembered: number, never: number}|null)}} opts.viewModel From navState's view.
 * @param {{grid: (number|null), plan: (number|null)}} opts.rates Messages per second of the grid and the plan.
 * @param {number|null} opts.fps Frames drawn per second.
 * @param {Object<string, number>} [opts.dropped] Messages that did not decode, per key; the row shows their total.
 * @returns {{name: string, value: string}[]}
 */
export function figureRows({ viewModel, rates, fps, dropped = {} }) {
    const info = viewModel.grid?.info
    const status = viewModel.status ?? {}
    const costmap = viewModel.costmapStatus ?? {}
    const share = (name) => (viewModel.shares ? fixed(viewModel.shares[name] * 100, 1, ' %') : DASH)
    return [
        { name: 'Grid rate', value: fixed(rates.grid, 1, ' Hz') },
        { name: 'Plan rate', value: fixed(rates.plan, 1, ' Hz') },
        { name: 'Grid size', value: info ? `${info.width} × ${info.height} cells` : DASH },
        { name: 'Cell size', value: fixed(info?.resolution, 2, ' m') },
        { name: 'Planner state', value: viewModel.plannerState ? viewModel.plannerState.replaceAll('_', ' ') : DASH },
        { name: 'Plans', value: count(status.plans) },
        { name: 'Failed checks', value: count(status.failedChecks) },
        { name: 'Scans processed', value: count(costmap.scansProcessed) },
        { name: 'Scans skipped', value: count(costmap.scansSkipped) },
        { name: 'Class misses', value: count(costmap.classMisses) },
        { name: 'Dropped', value: String(Object.values(dropped).reduce((a, b) => a + b, 0)) },
        { name: 'Seen', value: share('seen') },
        { name: 'Remembered', value: share('remembered') },
        { name: 'Never seen', value: share('never') },
        { name: 'Frame rate', value: fixed(fps, 0, ' fps') },
    ]
}

/**
 * Frame rate meter.
 * @param {number} [windowMs] Width of the window frames are counted over, in ms.
 * @returns {function(number): (number|null)} Takes the time of each frame in ms and returns frames per second over
 *   the window, or null while fewer than two frames lie in it.
 */
export function createFrameRate(windowMs = 1000) {
    const times = []
    return (timeMs) => {
        times.push(timeMs)
        while (times[0] <= timeMs - windowMs) times.shift()
        if (times.length < 2) return null
        return ((times.length - 1) * 1000) / (timeMs - times[0])
    }
}

function setText(element, text) {
    if (element.textContent !== text) element.textContent = text
}

function cell(row, tag, className) {
    const element = document.createElement(tag)
    if (className) element.className = className
    row.append(element)
    return element
}

/**
 * Build the dynamic obstacle list in `container`.
 * @param {HTMLElement} container Emptied and filled once.
 * @returns {function({label: string, distance: number, speed: (number|null)}[]): void} Shows the given obstacles,
 *   one row each, or "None".
 */
export function createObstacleList(container) {
    container.replaceChildren()
    const none = document.createElement('p')
    none.className = 'nav-list-none'
    none.textContent = 'None'
    const table = document.createElement('table')
    table.className = 'nav-table'
    const head = cell(cell(table, 'thead'), 'tr')
    cell(head, 'th').textContent = 'Class'
    cell(head, 'th', 'nav-num').textContent = 'Distance'
    cell(head, 'th', 'nav-num').textContent = 'Speed'
    const body = cell(table, 'tbody')
    container.append(none, table)
    const rows = []

    return (obstacles) => {
        const texts = obstacleRows(obstacles)
        while (rows.length < texts.length) {
            const tr = cell(body, 'tr')
            rows.push({ tr, label: cell(tr, 'td'), distance: cell(tr, 'td', 'nav-num'), speed: cell(tr, 'td', 'nav-num') })
        }
        while (rows.length > texts.length) rows.pop().tr.remove()
        texts.forEach((text, i) => {
            setText(rows[i].label, text.label)
            setText(rows[i].distance, text.distance)
            setText(rows[i].speed, text.speed)
        })
        none.hidden = texts.length > 0
        table.hidden = texts.length === 0
    }
}

/**
 * Build the figures panel in `container`.
 * @param {HTMLElement} container Emptied and filled once.
 * @returns {function({viewModel: object, rates: object, fps: (number|null), dropped: object}): void} Shows the
 *   figureRows of its argument.
 */
export function createFiguresPanel(container) {
    container.replaceChildren()
    const table = document.createElement('table')
    table.className = 'nav-table'
    const body = document.createElement('tbody')
    table.append(body)
    const timing = document.createElement('p')
    timing.className = 'nav-figures-note'
    timing.textContent = 'Timing not available'
    container.append(table, timing)
    const values = new Map()

    return (opts) => {
        for (const { name, value } of figureRows(opts)) {
            let element = values.get(name)
            if (!element) {
                const tr = cell(body, 'tr')
                cell(tr, 'th').textContent = name
                element = cell(tr, 'td', 'nav-num')
                values.set(name, element)
            }
            setText(element, value)
        }
    }
}
