// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Settings of the costmap and planner services offered on the Navigation
// Settings page: the fields, the checks on entered text and the values to
// save. No DOM dependency.

/** Services whose settings the page reads and writes. */
export const SERVICES = Object.freeze(['costmap', 'planner'])

/** Sections of the page, in the order shown. */
export const SECTIONS = Object.freeze([
    { id: 'mounting', title: 'Mounting' },
    { id: 'robot', title: 'Robot' },
    { id: 'map', title: 'Map' },
    { id: 'planning', title: 'Planning' },
])

const MAX_CELLS = 4096
const DEFAULT_CELL_SIZE_M = 0.1
const DEFAULT_GROUND_TOLERANCE_M = 0.15
const MAX_CLASS = 65535

/**
 * Fields of the page, in the order shown. `kind` is 'number', 'flag' or
 * 'classes'. A number's range is `min` to `max`, either of them optional;
 * `above` is a lower bound the value must exceed; `fallback` is the value
 * the service uses when none is stored.
 */
export const FIELDS = Object.freeze([
    {
        key: 'MOUNTING_HEIGHT', service: 'costmap', section: 'mounting', kind: 'number', fallback: 1, unit: 'm', above: 0,
        label: 'Height above the floor',
        help: 'Height of the sensor above the floor, measured to the middle of the camera lens.',
    },
    {
        key: 'HEADROOM', service: 'costmap', section: 'mounting', kind: 'number', fallback: 1, unit: 'm',
        label: 'Headroom',
        help: 'Clearance needed above the sensor. Anything higher than this above the sensor, such as a ceiling '
            + 'or a door frame, is ignored; anything lower blocks the way. A negative value puts the limit below '
            + 'the sensor.',
    },
    {
        key: 'FOOTPRINT_RADIUS', service: 'planner', section: 'robot', kind: 'number', fallback: 0.3, unit: 'm', above: 0,
        label: 'Robot radius',
        help: 'Half the robot\'s width. The path never passes closer than this to an obstacle.',
    },
    {
        key: 'CLEARANCE_RADIUS', service: 'planner', section: 'robot', kind: 'number', fallback: 1, unit: 'm', above: 0,
        label: 'Preferred distance from obstacles',
        help: 'Measured from the middle of the robot, like the robot radius. The path keeps this far away where '
            + 'there is room and goes closer, down to the robot radius, where there is not.',
    },
    {
        key: 'START_FREE_RADIUS', service: 'planner', section: 'robot', kind: 'number', fallback: 1, unit: 'm', min: 0,
        label: 'Free radius round the robot',
        help: 'Radius round the robot where floor the sensor cannot see is treated as free. Obstacles seen inside '
            + 'it still block.',
    },
    {
        key: 'GRID_AHEAD', service: 'costmap', section: 'map', kind: 'number', fallback: 20, unit: 'm', above: 0,
        label: 'Map reach ahead',
        help: 'How far the map reaches in front of the robot.',
    },
    {
        key: 'GRID_BEHIND', service: 'costmap', section: 'map', kind: 'number', fallback: 1, unit: 'm', min: 0,
        label: 'Map reach behind',
        help: 'How far the map reaches behind the robot.',
    },
    {
        key: 'GRID_SIDE', service: 'costmap', section: 'map', kind: 'number', fallback: 10, unit: 'm', above: 0,
        label: 'Map reach to each side',
        help: 'How far the map reaches to the left and to the right of the robot.',
    },
    {
        key: 'RETENTION', service: 'costmap', section: 'map', kind: 'number', fallback: 2, unit: 's', above: 0,
        label: 'Memory of unseen floor',
        help: 'How long the map remembers a spot it can no longer see.',
    },
    {
        key: 'SHADOW_RETENTION', service: 'costmap', section: 'map', kind: 'number', fallback: 0, unit: 's', min: 0,
        label: 'Memory of floor behind obstacles',
        help: 'How long floor hidden behind an obstacle, such as a person, stays usable before it becomes unknown. '
            + '0 turns this off.',
    },
    {
        key: 'KEPT_CLASSES', service: 'costmap', section: 'map', kind: 'classes',
        label: 'Classes shown as moving objects',
        help: 'Which detected objects are shown as moving objects, not as part of the room: label numbers of the '
            + 'vision model separated by commas, such as 0 for the first label. Empty keeps every class.',
    },
    {
        key: 'VIEW_RANGE', service: 'planner', section: 'planning', kind: 'number', fallback: 10, unit: 'm', above: 0,
        label: 'Goal range',
        help: 'Farthest distance at which the floor counts as seen. Goals farther away are refused.',
    },
    {
        key: 'VIEW_FOV', service: 'planner', section: 'planning', kind: 'number', fallback: 120, unit: '°', above: 0, max: 360,
        label: 'Field of view',
        help: 'Angle of the wedge of floor the sensor sees, centred straight ahead. Goals outside it are refused.',
    },
    {
        key: 'HIDDEN_COST', service: 'planner', section: 'planning', kind: 'number', fallback: 4, min: 1, max: 4,
        label: 'Avoidance of hidden floor',
        help: 'How strongly the path avoids floor that has been hidden for a while: 1 treats it like open floor, '
            + '4 avoids it most.',
    },
    {
        key: 'ALLOW_UNKNOWN', service: 'planner', section: 'planning', kind: 'flag',
        label: 'Cross unseen floor',
        help: 'Lets the path cross floor that has not been seen.',
    },
    {
        key: 'STOP_WHEN_OBSTRUCTED', service: 'planner', section: 'planning', kind: 'flag',
        label: 'Stop when the sensor is blocked',
        help: 'Withdraws the path while the sensor\'s view is blocked.',
    },
])

const TRUE_SPELLINGS = new Set(['true', 'yes', 'on', '1'])
const NUMBER_TEXT = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

function storedText(field, stored) {
    const value = stored?.[field.service]?.[field.key]
    return value == null ? '' : String(value)
}

function numberOf(text) {
    const trimmed = String(text ?? '').trim()
    return NUMBER_TEXT.test(trimmed) ? Number(trimmed) : null
}

function classList(text) {
    const trimmed = String(text ?? '').trim()
    if (trimmed === '') return []
    const parts = trimmed.split(',').map((part) => part.trim())
    if (!parts.every((part) => /^\d+$/.test(part) && Number(part) <= MAX_CLASS)) return null
    return parts.map(Number)
}

/**
 * Text a field shows for the stored settings.
 * @param {object} field - One of FIELDS.
 * @param {Object<string, Object<string, string>>} stored - Settings of each service, by service name.
 * @returns {string} The stored text; 'true' or 'false' for a flag; '' when nothing is stored.
 */
export function shownText(field, stored) {
    const text = storedText(field, stored)
    if (field.kind === 'flag') return String(TRUE_SPELLINGS.has(text.trim().toLowerCase()))
    return text
}

function rangeText(field) {
    const { above, min, max } = field
    if (above != null && max != null) return `Must be more than ${above} and at most ${max}.`
    if (above != null) return `Must be more than ${above}.`
    if (min != null && max != null) return `Must be from ${min} to ${max}.`
    if (min != null) return `Must be ${min} or more.`
    return `Must be at most ${max}.`
}

function numberError(field, value) {
    const { above, min, max } = field
    const outside = (above != null && value <= above) || (min != null && value < min) || (max != null && value > max)
    return outside ? rangeText(field) : null
}

function metres(value) {
    return `${Number(value.toFixed(3))} m`
}

function untouched(field, texts, stored) {
    return String(texts[field.key] ?? '').trim() === '' && storedText(field, stored).trim() === ''
}

const hasSettings = (service, stored) => Object.keys(stored?.[service] ?? {}).length > 0

function checked(texts, stored) {
    const errors = {}
    const values = {}
    for (const field of FIELDS) {
        if (field.kind === 'classes') {
            if (classList(texts[field.key]) === null) {
                errors[field.key] = `Enter label numbers from 0 to ${MAX_CLASS} separated by commas, or nothing.`
            }
            continue
        }
        if (field.kind !== 'number') continue
        if (untouched(field, texts, stored)) {
            if (hasSettings(field.service, stored)) values[field.key] = field.fallback
            continue
        }
        const value = numberOf(texts[field.key])
        if (value === null) {
            errors[field.key] = 'Enter a number.'
            continue
        }
        if (!Number.isFinite(Math.fround(value))) {
            errors[field.key] = 'The number is too large.'
            continue
        }
        if (value !== 0 && Math.fround(value) === 0) {
            errors[field.key] = 'The number is too small.'
            continue
        }
        const error = numberError(field, value)
        if (error) errors[field.key] = error
        else values[field.key] = value
    }
    const costmap = stored?.costmap ?? {}
    const cell = numberOf(costmap.CELL_SIZE) ?? DEFAULT_CELL_SIZE_M
    const tolerance = numberOf(costmap.GROUND_TOLERANCE) ?? DEFAULT_GROUND_TOLERANCE_M
    const settled = (...keys) => keys.every((key) => values[key] != null)
    return { errors, values, cell, tolerance, settled }
}

/**
 * Errors in the text entered on the page.
 * @param {Object<string, string>} texts - Entered text by field key.
 * @param {Object<string, Object<string, string>>} stored - Settings of each service, by service name.
 * @returns {Object<string, string>} One sentence per field in error, by field key; empty when the
 *   values can be saved. A number field left empty with nothing stored is not an error, and is
 *   checked against the other fields at its `fallback` when its service has settings.
 */
export function formErrors(texts, stored) {
    const { errors, values, cell, tolerance, settled } = checked(texts, stored)
    const longest = MAX_CELLS * cell

    if (settled('MOUNTING_HEIGHT', 'HEADROOM') && !(values.MOUNTING_HEIGHT + values.HEADROOM > tolerance + 1e-9)) {
        errors.HEADROOM = `The height above the floor plus the headroom must be more than ${metres(tolerance)}.`
    }
    if (settled('FOOTPRINT_RADIUS', 'CLEARANCE_RADIUS') && values.CLEARANCE_RADIUS < values.FOOTPRINT_RADIUS) {
        errors.CLEARANCE_RADIUS = 'Must be no less than the robot radius.'
    }
    if (settled('GRID_AHEAD') && values.GRID_AHEAD < cell / 2 - 1e-9) {
        errors.GRID_AHEAD = `Must be at least ${metres(cell / 2)}.`
    } else if (settled('GRID_AHEAD', 'GRID_BEHIND') && values.GRID_AHEAD + values.GRID_BEHIND > longest + 1e-9) {
        errors.GRID_AHEAD = `The reach ahead plus the reach behind must be at most ${metres(longest)}.`
    }
    if (settled('GRID_SIDE') && values.GRID_SIDE * 2 > longest + 1e-9) {
        errors.GRID_SIDE = `Must be at most ${metres(longest / 2)}.`
    }
    return errors
}

/**
 * Warnings about entered values that the services accept.
 * @param {Object<string, string>} texts - Entered text by field key.
 * @param {Object<string, Object<string, string>>} stored - Settings of each service, by service name.
 * @returns {Object<string, string>} One sentence per field with a warning, by field key. A field in
 *   error has none.
 */
export function formWarnings(texts, stored) {
    const { values, cell, settled } = checked(texts, stored)
    const warnings = {}
    if (settled('FOOTPRINT_RADIUS') && values.FOOTPRINT_RADIUS < cell / 2 - 1e-9) {
        warnings.FOOTPRINT_RADIUS = `Smaller than half a map cell (${metres(cell / 2)}), so it acts as one cell.`
    }
    if (settled('SHADOW_RETENTION', 'RETENTION') && values.SHADOW_RETENTION > 0
        && values.SHADOW_RETENTION <= values.RETENTION) {
        warnings.SHADOW_RETENTION = 'Has no effect unless it is longer than the memory of unseen floor.'
    }
    if (settled('VIEW_RANGE', 'GRID_AHEAD') && values.VIEW_RANGE > values.GRID_AHEAD + 1e-9) {
        warnings.VIEW_RANGE = `The map reaches only ${metres(values.GRID_AHEAD)} ahead, so no path reaches a goal beyond that.`
    }
    return warnings
}

function savedText(field, text) {
    if (field.kind === 'classes') return (classList(text) ?? []).join(',')
    return String(text ?? '').trim()
}

function sameValue(field, stored, entered) {
    if (field.kind === 'flag') return shownText(field, stored) === entered
    if (field.kind === 'classes') return savedText(field, storedText(field, stored)) === entered
    const before = storedText(field, stored).trim()
    if (before === entered) return true
    const a = numberOf(before)
    const b = numberOf(entered)
    return a !== null && b !== null && a === b
}

/**
 * Values to save: those whose entered text differs from the stored setting.
 * @param {Object<string, Object<string, string>>} stored - Settings of each service, by service name.
 * @param {Object<string, string>} texts - Entered text by field key, free of errors. A field with no
 *   entry is left alone.
 * @returns {Object<string, Object<string, string>>} Changed values by service name, then by key; a
 *   service with no change is absent. A number written another way is not a change.
 */
export function changedValues(stored, texts) {
    const changed = {}
    for (const field of FIELDS) {
        if (texts[field.key] == null) continue
        const entered = savedText(field, texts[field.key])
        if (sameValue(field, stored, entered)) continue
        changed[field.service] ??= {}
        changed[field.service][field.key] = entered
    }
    return changed
}

/**
 * Entered text to put back after the stored settings are read again.
 * @param {Object<string, string>} texts - Entered text by field key.
 * @param {string[]} failed - Names of the services whose save did not succeed.
 * @returns {Object<string, string>} The entered text of those services' fields, by field key.
 */
export function keptTexts(texts, failed) {
    const kept = {}
    for (const field of FIELDS) {
        if (failed.includes(field.service) && texts[field.key] != null) kept[field.key] = texts[field.key]
    }
    return kept
}

/**
 * Names of a list of kept classes.
 * @param {string} text - Label numbers separated by commas.
 * @param {string[]} labels - Labels of the vision model, by label number.
 * @returns {string} The labels separated by commas, a number standing for a label that is not known;
 *   'every class' for an empty list; '' when the text is not a list of label numbers.
 */
export function classNames(text, labels) {
    const list = classList(text)
    if (list === null) return ''
    if (list.length === 0) return 'every class'
    return list.map((index) => labels?.[index] ?? String(index)).join(', ')
}

const RESTART_LOSSES = { costmap: 'the map starts again from nothing', planner: 'the goal is cleared' }

/**
 * State of the save button for the entered values.
 * @param {Object<string, string>} errors - Errors by field key, from formErrors.
 * @param {Object<string, Object<string, string>>} changed - Values to save, from changedValues.
 * @returns {{ready: boolean, button: string, note: string}} Whether the values can be saved, the text of
 *   the button, and a sentence naming the services a save restarts and what each restart loses; the
 *   sentence is '' when nothing can be saved.
 */
export function saveSummary(errors, changed) {
    const wrong = Object.keys(errors).length
    if (wrong > 0) return { ready: false, button: `Fix ${wrong} value${wrong > 1 ? 's' : ''} to save`, note: '' }
    const services = SERVICES.filter((service) => changed[service])
    const count = services.reduce((sum, service) => sum + Object.keys(changed[service]).length, 0)
    if (count === 0) return { ready: false, button: 'No changes', note: '' }
    const note = `Saving restarts ${services.join(' and ')}: ${services.map((s) => RESTART_LOSSES[s]).join(' and ')}.`
    return { ready: true, button: `Save ${count} change${count > 1 ? 's' : ''}`, note }
}
