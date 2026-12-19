// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import test from 'node:test'
import assert from 'node:assert/strict'

import {
    FIELDS, SECTIONS, SERVICES, shownText, formErrors, formWarnings, changedValues, classNames, keptTexts, saveSummary,
} from '../../src/js/navConfig.js'

const STORED = {
    costmap: {
        CELL_SIZE: '0.1', GRID_AHEAD: '20.0', GRID_BEHIND: '1.0', GRID_SIDE: '10.0', MOUNTING_HEIGHT: '1.325',
        GROUND_TOLERANCE: '0.15', HEADROOM: '0.05', RETENTION: '2.0', SHADOW_RETENTION: '30', KEPT_CLASSES: '0',
    },
    planner: {
        ALLOW_UNKNOWN: 'false', FOOTPRINT_RADIUS: '0.05', CLEARANCE_RADIUS: '0.3', VIEW_FOV: '120',
        VIEW_RANGE: '20.0', HIDDEN_COST: '2.0', STOP_WHEN_OBSTRUCTED: 'true', START_FREE_RADIUS: '1.5',
    },
}

const field = (key) => FIELDS.find((f) => f.key === key)
const texts = (changes = {}) => ({ ...Object.fromEntries(FIELDS.map((f) => [f.key, shownText(f, STORED)])), ...changes })

test('every field names a service, a section and a key of its own', () => {
    const sections = new Set(SECTIONS.map((s) => s.id))
    for (const f of FIELDS) {
        assert.ok(SERVICES.includes(f.service), f.key)
        assert.ok(sections.has(f.section), f.key)
        assert.ok(f.label && f.help, f.key)
    }
    assert.equal(new Set(FIELDS.map((f) => f.key)).size, FIELDS.length)
})

test('the mounting height, headroom and robot radius are offered', () => {
    assert.equal(field('MOUNTING_HEIGHT').service, 'costmap')
    assert.equal(field('HEADROOM').service, 'costmap')
    assert.equal(field('FOOTPRINT_RADIUS').service, 'planner')
})

test('the free radius round the robot is offered with the robot', () => {
    assert.equal(field('START_FREE_RADIUS').service, 'planner')
    assert.equal(field('START_FREE_RADIUS').section, field('FOOTPRINT_RADIUS').section)
    assert.equal(formErrors(texts({ START_FREE_RADIUS: '0' }), STORED).START_FREE_RADIUS, undefined)
    assert.equal(formErrors(texts({ START_FREE_RADIUS: '-1' }), STORED).START_FREE_RADIUS, 'Must be 0 or more.')
})

test('a field shows the value stored for its service', () => {
    assert.equal(shownText(field('MOUNTING_HEIGHT'), STORED), '1.325')
    assert.equal(shownText(field('VIEW_RANGE'), STORED), '20.0')
})

test('a field with no stored value shows nothing', () => {
    assert.equal(shownText(field('MOUNTING_HEIGHT'), { costmap: {}, planner: {} }), '')
    assert.equal(shownText(field('MOUNTING_HEIGHT'), {}), '')
})

test('a switch shows true or false for every stored spelling', () => {
    const shown = (value) => shownText(field('ALLOW_UNKNOWN'), { planner: { ALLOW_UNKNOWN: value } })
    assert.deepEqual(['true', 'yes', 'on', '1', 'TRUE'].map(shown), ['true', 'true', 'true', 'true', 'true'])
    assert.deepEqual(['false', 'no', 'off', '0', ''].map(shown), ['false', 'false', 'false', 'false', 'false'])
})

test('the stored values have no errors', () => {
    assert.deepEqual(formErrors(texts(), STORED), {})
})

test('text that is not a number is an error', () => {
    for (const bad of ['abc', '1.2.3', '1,5', 'NaN', 'Infinity', '0x10', '1e']) {
        assert.equal(formErrors(texts({ MOUNTING_HEIGHT: bad }), STORED).MOUNTING_HEIGHT, 'Enter a number.', bad)
    }
})

test('an emptied field is an error', () => {
    assert.equal(formErrors(texts({ MOUNTING_HEIGHT: '  ' }), STORED).MOUNTING_HEIGHT, 'Enter a number.')
})

test('a field left empty with nothing stored is not an error', () => {
    const stored = { costmap: { ...STORED.costmap, RETENTION: undefined }, planner: STORED.planner }
    assert.deepEqual(formErrors(texts({ RETENTION: '' }), stored), {})
})

test('a value outside its range is an error that states the range', () => {
    const error = (key, value) => formErrors(texts({ [key]: value }), STORED)[key]
    assert.equal(error('MOUNTING_HEIGHT', '0'), 'Must be more than 0.')
    assert.equal(error('MOUNTING_HEIGHT', '-1'), 'Must be more than 0.')
    assert.equal(error('GRID_BEHIND', '-0.1'), 'Must be 0 or more.')
    assert.equal(error('GRID_BEHIND', '0'), undefined)
    assert.equal(error('VIEW_FOV', '361'), 'Must be more than 0 and at most 360.')
    assert.equal(error('VIEW_FOV', '0'), 'Must be more than 0 and at most 360.')
    assert.equal(error('VIEW_FOV', '360'), undefined)
    assert.equal(error('HIDDEN_COST', '0.5'), 'Must be from 1 to 4.')
    assert.equal(error('HIDDEN_COST', '4.1'), 'Must be from 1 to 4.')
    assert.equal(error('HIDDEN_COST', '4'), undefined)
})

test('the headroom may be negative', () => {
    assert.deepEqual(formErrors(texts({ HEADROOM: '-0.5' }), STORED), {})
})

test('headroom that puts the obstacle limit at or below the ground tolerance is an error', () => {
    const errors = formErrors(texts({ MOUNTING_HEIGHT: '1.0', HEADROOM: '-0.85' }), STORED)
    assert.match(errors.HEADROOM, /0\.15 m/)
    assert.deepEqual(Object.keys(errors), ['HEADROOM'])
    assert.deepEqual(formErrors(texts({ MOUNTING_HEIGHT: '1.0', HEADROOM: '-0.8' }), STORED), {})
})

test('a clearance smaller than the robot radius is an error', () => {
    const errors = formErrors(texts({ FOOTPRINT_RADIUS: '0.4', CLEARANCE_RADIUS: '0.3' }), STORED)
    assert.deepEqual(Object.keys(errors), ['CLEARANCE_RADIUS'])
    assert.match(errors.CLEARANCE_RADIUS, /robot radius/i)
    assert.deepEqual(formErrors(texts({ FOOTPRINT_RADIUS: '0.3', CLEARANCE_RADIUS: '0.3' }), STORED), {})
})

test('a grid with more than 4096 cells along an axis is an error', () => {
    assert.match(formErrors(texts({ GRID_AHEAD: '409', GRID_BEHIND: '1' }), STORED).GRID_AHEAD, /409\.6 m/)
    assert.deepEqual(formErrors(texts({ GRID_AHEAD: '408.6', GRID_BEHIND: '1' }), STORED), {})
    assert.match(formErrors(texts({ GRID_SIDE: '205' }), STORED).GRID_SIDE, /204\.8 m/)
    assert.deepEqual(formErrors(texts({ GRID_SIDE: '204.8' }), STORED), {})
})

test('the cell limit follows the stored cell size', () => {
    const stored = { costmap: { ...STORED.costmap, CELL_SIZE: '0.05' }, planner: STORED.planner }
    assert.match(formErrors(texts({ GRID_SIDE: '103' }), stored).GRID_SIDE, /102\.4 m/)
})

test('a grid reaching less than half a cell ahead is an error', () => {
    assert.match(formErrors(texts({ GRID_AHEAD: '0.04' }), STORED).GRID_AHEAD, /0\.05 m/)
    assert.deepEqual(formErrors(texts({ GRID_AHEAD: '0.05' }), STORED), {})
})

test('kept classes are label numbers separated by commas, or nothing', () => {
    const error = (value) => formErrors(texts({ KEPT_CLASSES: value }), STORED).KEPT_CLASSES
    for (const good of ['', '0', '0,2', ' 0 , 2 ', '79']) assert.equal(error(good), undefined, good)
    for (const bad of ['person', '0;2', '-1', '1.5', '0,,2', '65536']) assert.ok(error(bad), bad)
})

test('nothing changed gives nothing to save', () => {
    assert.deepEqual(changedValues(STORED, texts()), {})
})

test('a number written another way is not a change', () => {
    assert.deepEqual(changedValues(STORED, texts({ GRID_AHEAD: '20', VIEW_RANGE: '20.00', SHADOW_RETENTION: '30.0' })), {})
})

test('changed values are grouped by service, as the text entered', () => {
    const changed = changedValues(STORED, texts({ MOUNTING_HEIGHT: ' 1.4 ', FOOTPRINT_RADIUS: '0.25', VIEW_FOV: '90' }))
    assert.deepEqual(changed, { costmap: { MOUNTING_HEIGHT: '1.4' }, planner: { FOOTPRINT_RADIUS: '0.25', VIEW_FOV: '90' } })
})

test('a service with no changed value is left out', () => {
    assert.deepEqual(Object.keys(changedValues(STORED, texts({ HEADROOM: '0.1' }))), ['costmap'])
})

test('a switch stored in another spelling is not a change until it is flipped', () => {
    const stored = { costmap: STORED.costmap, planner: { ...STORED.planner, ALLOW_UNKNOWN: 'no', STOP_WHEN_OBSTRUCTED: 'on' } }
    const shown = { ...texts(), ALLOW_UNKNOWN: 'false', STOP_WHEN_OBSTRUCTED: 'true' }
    assert.deepEqual(changedValues(stored, shown), {})
    assert.deepEqual(changedValues(stored, { ...shown, ALLOW_UNKNOWN: 'true' }), { planner: { ALLOW_UNKNOWN: 'true' } })
})

test('kept classes are saved without spaces, and the same list is not a change', () => {
    assert.deepEqual(changedValues(STORED, texts({ KEPT_CLASSES: ' 0 ' })), {})
    assert.deepEqual(changedValues(STORED, texts({ KEPT_CLASSES: '0, 2' })), { costmap: { KEPT_CLASSES: '0,2' } })
    assert.deepEqual(changedValues(STORED, texts({ KEPT_CLASSES: '' })), { costmap: { KEPT_CLASSES: '' } })
})

test('a field left empty with nothing stored is not saved', () => {
    const stored = { costmap: { ...STORED.costmap, RETENTION: undefined }, planner: STORED.planner }
    assert.deepEqual(changedValues(stored, texts({ RETENTION: '' })), {})
    assert.deepEqual(changedValues(stored, texts({ RETENTION: '3' })), { costmap: { RETENTION: '3' } })
})

test('kept classes are named from the model labels', () => {
    const labels = ['person', 'bicycle', 'car']
    assert.equal(classNames('0', labels), 'person')
    assert.equal(classNames('0, 2', labels), 'person, car')
    assert.equal(classNames('0,7', labels), 'person, 7')
    assert.equal(classNames('', labels), 'every class')
    assert.equal(classNames('0', []), '0')
    assert.equal(classNames('x', labels), '')
})

test('the stored values have no warnings', () => {
    assert.deepEqual(formWarnings(texts(), STORED), {})
})

test('a robot radius under half a cell warns that it acts as one cell', () => {
    assert.match(formWarnings(texts({ FOOTPRINT_RADIUS: '0.04' }), STORED).FOOTPRINT_RADIUS, /0\.05 m/)
    assert.equal(formWarnings(texts({ FOOTPRINT_RADIUS: '0.05' }), STORED).FOOTPRINT_RADIUS, undefined)
})

test('memory behind obstacles no longer than the memory of unseen floor warns that it has no effect', () => {
    const warning = (shadow, retention) => formWarnings(texts({ SHADOW_RETENTION: shadow, RETENTION: retention }), STORED).SHADOW_RETENTION
    assert.match(warning('2', '2'), /no effect/)
    assert.match(warning('1', '2'), /no effect/)
    assert.equal(warning('2.5', '2'), undefined)
    assert.equal(warning('0', '2'), undefined)
})

test('a goal range beyond the reach of the map warns', () => {
    assert.match(formWarnings(texts({ VIEW_RANGE: '25' }), STORED).VIEW_RANGE, /20 m/)
    assert.equal(formWarnings(texts({ VIEW_RANGE: '20' }), STORED).VIEW_RANGE, undefined)
    assert.match(formWarnings(texts({ GRID_AHEAD: '10' }), STORED).VIEW_RANGE, /10 m/)
})

test('a field in error has no warning', () => {
    assert.deepEqual(formWarnings(texts({ VIEW_RANGE: 'far', FOOTPRINT_RADIUS: '0', SHADOW_RETENTION: '-1' }), STORED), {})
})

test('a goal range is not compared with the map when a service has no settings', () => {
    assert.deepEqual(formWarnings({ VIEW_RANGE: '25' }, { costmap: {}, planner: STORED.planner }), {})
})

test('with nothing changed there is nothing to save', () => {
    assert.deepEqual(saveSummary({}, {}), { ready: false, button: 'No changes', note: '' })
})

test('errors come before saving', () => {
    const one = saveSummary({ HEADROOM: 'x' }, { costmap: { HEADROOM: 'x' } })
    assert.deepEqual([one.ready, one.button], [false, 'Fix 1 value to save'])
    assert.equal(saveSummary({ HEADROOM: 'x', VIEW_FOV: 'y' }, {}).button, 'Fix 2 values to save')
})

test('the save button counts the changes', () => {
    assert.equal(saveSummary({}, { costmap: { HEADROOM: '0.1' } }).button, 'Save 1 change')
    const two = saveSummary({}, { costmap: { HEADROOM: '0.1' }, planner: { VIEW_FOV: '90' } })
    assert.deepEqual([two.ready, two.button], [true, 'Save 2 changes'])
})

test('the note says which service restarts and what that loses', () => {
    const costmap = saveSummary({}, { costmap: { HEADROOM: '0.1' } }).note
    assert.match(costmap, /costmap/)
    assert.match(costmap, /map/)
    assert.doesNotMatch(costmap, /goal/)
    const planner = saveSummary({}, { planner: { VIEW_FOV: '90' } }).note
    assert.match(planner, /planner/)
    assert.match(planner, /goal/)
    assert.doesNotMatch(planner, /costmap/)
    const both = saveSummary({}, { costmap: { HEADROOM: '0.1' }, planner: { VIEW_FOV: '90' } }).note
    assert.match(both, /costmap/)
    assert.match(both, /goal/)
})

test('a field with no entered text is not a change', () => {
    const stored = { costmap: STORED.costmap, planner: {} }
    const costmapOnly = Object.fromEntries(FIELDS.filter((f) => f.service === 'costmap').map((f) => [f.key, shownText(f, stored)]))
    assert.deepEqual(changedValues(stored, costmapOnly), {})
    assert.deepEqual(formErrors(costmapOnly, stored), {})
})

const without = (service, ...keys) => {
    const rest = { ...STORED[service] }
    for (const key of keys) delete rest[key]
    return { ...STORED, [service]: rest }
}

test('a number may be written with an exponent', () => {
    assert.deepEqual(formErrors(texts({ GRID_AHEAD: '2e1', HEADROOM: '5E-2', RETENTION: '.2e+1' }), STORED), {})
    assert.deepEqual(changedValues(STORED, texts({ GRID_AHEAD: '2e1' })), {})
    assert.equal(formErrors(texts({ GRID_AHEAD: '2e' }), STORED).GRID_AHEAD, 'Enter a number.')
})

test('the cell limit follows a cell size stored with an exponent', () => {
    const fine = { ...STORED, costmap: { ...STORED.costmap, CELL_SIZE: '1e-2' } }
    assert.equal(formErrors(texts({ GRID_SIDE: '30' }), fine).GRID_SIDE, 'Must be at most 20.48 m.')
})

test('a number too large for the services is an error', () => {
    for (const text of ['9'.repeat(309), '1e39', '-1e39']) {
        assert.equal(formErrors(texts({ HEADROOM: text }), STORED).HEADROOM, 'The number is too large.', text)
    }
    assert.equal(formErrors(texts({ HEADROOM: '3e38' }), STORED).HEADROOM, undefined)
})

test('a field with nothing stored is checked against the others at the value the service uses', () => {
    const noBehind = without('costmap', 'GRID_BEHIND')
    assert.deepEqual(formErrors(texts({ GRID_BEHIND: '' }), noBehind), {})
    assert.equal(
        formErrors(texts({ GRID_BEHIND: '', GRID_AHEAD: '409' }), noBehind).GRID_AHEAD,
        'The reach ahead plus the reach behind must be at most 409.6 m.',
    )
    const noClearance = without('planner', 'CLEARANCE_RADIUS')
    assert.equal(formErrors(texts({ CLEARANCE_RADIUS: '', FOOTPRINT_RADIUS: '1' }), noClearance).CLEARANCE_RADIUS, undefined)
    assert.equal(
        formErrors(texts({ CLEARANCE_RADIUS: '', FOOTPRINT_RADIUS: '1.5' }), noClearance).CLEARANCE_RADIUS,
        'Must be no less than the robot radius.',
    )
    const noHeight = without('costmap', 'MOUNTING_HEIGHT')
    assert.equal(
        formErrors(texts({ MOUNTING_HEIGHT: '', HEADROOM: '-0.9' }), noHeight).HEADROOM,
        'The height above the floor plus the headroom must be more than 0.15 m.',
    )
})

test('a goal range is compared with the reach the service uses when none is stored', () => {
    const noAhead = without('costmap', 'GRID_AHEAD')
    assert.match(formWarnings(texts({ GRID_AHEAD: '', VIEW_RANGE: '25' }), noAhead).VIEW_RANGE, /only 20 m ahead/)
})

test('every number field has the value the service uses when none is stored', () => {
    for (const f of FIELDS.filter((f) => f.kind === 'number')) assert.equal(typeof f.fallback, 'number', f.key)
    assert.deepEqual(formErrors(texts(), { costmap: { CELL_SIZE: '0.1' }, planner: { RATE: '5' } }), {})
})

test('the text entered for a service whose save failed is kept', () => {
    const entered = texts({ MOUNTING_HEIGHT: '1.4', FOOTPRINT_RADIUS: '0.4' })
    const kept = keptTexts(entered, ['planner'])
    assert.equal(kept.FOOTPRINT_RADIUS, '0.4')
    assert.equal(kept.VIEW_FOV, '120')
    assert.equal('MOUNTING_HEIGHT' in kept, false)
    assert.deepEqual(keptTexts(entered, []), {})
})

test('a number too small for the services to tell from zero is an error', () => {
    assert.equal(formErrors(texts({ RETENTION: '1e-50' }), STORED).RETENTION, 'The number is too small.')
    assert.equal(formErrors(texts({ SHADOW_RETENTION: '0' }), STORED).SHADOW_RETENTION, undefined)
    assert.equal(formErrors(texts({ RETENTION: '1e-30' }), STORED).RETENTION, undefined)
})
