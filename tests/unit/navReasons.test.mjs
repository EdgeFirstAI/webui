// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { advisoryText, causeText, CHANGE_HOLD_MS, changeText, controllerLines, reasonLines } from '../../src/js/navReasons.js'
import { decodeControllerStatus, decodePlannerStatus, NO_REASON } from '../../src/js/navCodec.js'
import { CONTROLLER_MODE, CONTROLLER_OWNER, CONTROLLER_VERDICT, REASON_CODE, REASON_SUBJECT, ROBOT_MODE } from '../../src/js/vocabulary.js'

const reason = (fields) => ({ ...NO_REASON, ...fields })
const stamp = (ms) => ({ sec: Math.floor(ms / 1000), nanosec: (ms % 1000) * 1e6 })

const status = (fields = {}) => ({
    header: { stamp: stamp(100000), frameId: 'odom' },
    state: 'following',
    cause: NO_REASON,
    lastChange: NO_REASON,
    lastChangeStamp: stamp(0),
    advisories: [],
    ...fields,
})

const payloads = JSON.parse(readFileSync(new URL('./fixtures/statusPayloads.json', import.meta.url), 'utf8'))
const payloadBytes = (name) => Uint8Array.from(payloads[name].hex.match(/../g), (byte) => parseInt(byte, 16)).buffer
const fromService = (name) => decodePlannerStatus(payloadBytes(name))
const fromController = (name) => decodeControllerStatus(payloadBytes(name))

const controller = (state, fields = {}) => ({
    state, mode: CONTROLLER_MODE.DRIVE, robotMode: ROBOT_MODE.AUTO, verdict: CONTROLLER_VERDICT.ADMIT, reason: NO_REASON, ...fields,
})
const controllerText = (state, fields) => controllerLines(state, controller(state, fields)).text

test('no reason has no text', () => {
    assert.equal(causeText(NO_REASON), null)
    assert.equal(changeText(NO_REASON), null)
    assert.equal(advisoryText(NO_REASON), null)
})

test('a code without a sentence has no text', () => {
    assert.equal(causeText(reason({ code: 999 })), null)
    assert.equal(changeText(reason({ code: 999 })), null)
    assert.equal(advisoryText(reason({ code: 999 })), null)
})

test('a reason names its subject by label', () => {
    assert.equal(changeText(reason({ code: 41, subject: 1, label: 'person' })), 'Rerouting around person')
    assert.equal(causeText(reason({ code: 4, subject: 1, label: 'person' })), 'Goal blocked by person')
    assert.equal(causeText(reason({ code: 20, subject: 1, label: 'fork_lift' })), 'Path blocked by fork lift')
})

test('a reason with no label names the kind of subject', () => {
    const cases = {
        1: 'an obstacle', 2: 'rough floor', 3: 'a drop', 4: 'unseen floor', 5: 'hidden floor', 6: 'the map edge',
        7: 'the sensor view', 8: 'the target', 9: 'a passage',
    }
    for (const [subject, text] of Object.entries(cases)) {
        assert.equal(changeText(reason({ code: 41, subject: Number(subject) })), `Rerouting around ${text}`)
    }
})

test('a reason with no label and no subject leaves the subject out', () => {
    assert.equal(changeText(reason({ code: 41 })), 'Rerouting')
    assert.equal(changeText(reason({ code: 44 })), 'Path cut back')
    assert.equal(causeText(reason({ code: 4 })), 'Goal blocked')
    assert.equal(causeText(reason({ code: 20 })), 'Path blocked')
    assert.equal(causeText(reason({ code: 21 })), 'No way through')
    assert.equal(causeText(reason({ code: 22 })), 'Blocked where the robot stands')
    assert.equal(causeText(reason({ code: 27 })), 'Collision predicted')
})

test('each cause has its sentence', () => {
    const obstacle = { subject: 1 }
    const cases = [
        [{ code: 1 }, 'Goal refused: not a valid position'],
        [{ code: 2 }, 'Goal refused: outside the map'],
        [{ code: 3 }, 'Goal refused: outside the view'],
        [{ code: 4, ...obstacle }, 'Goal blocked by an obstacle'],
        [{ code: 5 }, 'Goal in an unknown frame'],
        [{ code: 6, value: 10.05 }, 'Heading for a goal beyond the map, 10.1 m short'],
        [{ code: 6 }, 'Heading for a goal beyond the map'],
        [{ code: 7 }, 'At the target'],
        [{ code: 20, ...obstacle }, 'Path blocked by an obstacle'],
        [{ code: 21, ...obstacle }, 'No way through: blocked by an obstacle'],
        [{ code: 22, ...obstacle }, 'Blocked where the robot stands by an obstacle'],
        [{ code: 23, subject: 7 }, 'View obstructed'],
        [{ code: 24, subject: 4 }, 'Blocked by unseen floor'],
        [{ code: 25 }, 'No map'],
        [{ code: 25, value: 2.34 }, 'Map stale: 2.3 s old'],
        [{ code: 26 }, 'Map not usable'],
        [{ code: 27, subject: 1, label: 'person' }, 'Collision predicted with person'],
        [{ code: 28 }, 'Waiting at a closed passage'],
    ]
    for (const [fields, text] of cases) assert.equal(causeText(reason(fields)), text)
})

test('each change of path has its sentence', () => {
    const cases = [
        [{ code: 40 }, 'New goal'],
        [{ code: 41, subject: 1 }, 'Rerouting around an obstacle'],
        [{ code: 42 }, 'Shorter path found'],
        [{ code: 43 }, 'Path opened'],
        [{ code: 44, subject: 1, label: 'chair' }, 'Path cut back at chair'],
        [{ code: 45 }, 'Goal cleared'],
        [{ code: 46 }, 'Map changed: path planned again'],
        [{ code: 47 }, 'Replanned from off the path'],
        [{ code: 49 }, 'Target set'],
        [{ code: 51 }, 'Passage opened'],
    ]
    for (const [fields, text] of cases) assert.equal(changeText(reason(fields)), text)
})

test('a path renewed with no goal and a target that moved have no sentence', () => {
    assert.equal(changeText(reason({ code: 48 })), null)
    assert.equal(changeText(reason({ code: 50 })), null)
})

test('unseen floor ahead gives its distance along the path', () => {
    assert.equal(advisoryText(reason({ code: 69, subject: 4, value: 2.5 })), 'Unseen floor in 2.5 m')
    assert.equal(advisoryText(reason({ code: 69, subject: 4 })), 'Unseen floor ahead')
})

test('a state other than following shows its cause', () => {
    const blocked = status({ state: 'goal_blocked', cause: reason({ code: 4, subject: 1, label: 'person' }) })
    assert.deepEqual(reasonLines('goal_blocked', blocked), { text: 'Goal blocked by person', advisory: null })
})

test('a state other than following ignores the last change', () => {
    const noGoal = status({ state: 'no_goal', lastChange: reason({ code: 45 }), lastChangeStamp: stamp(99900) })
    assert.equal(reasonLines('no_goal', noGoal).text, null)
})

test('following shows the last change while it is recent', () => {
    const opened = (changedMs) => status({ lastChange: reason({ code: 43 }), lastChangeStamp: stamp(changedMs) })
    assert.equal(reasonLines('following', opened(100000)).text, 'Path opened')
    assert.equal(reasonLines('following', opened(100000 - CHANGE_HOLD_MS)).text, 'Path opened')
    assert.equal(reasonLines('following', opened(100000 - CHANGE_HOLD_MS - 100)).text, null)
})

test('following shows a reroute for as long as the status carries it', () => {
    const rerouted = (lastChangeStamp) => status({ lastChange: reason({ code: 41, subject: 1, label: 'person' }), lastChangeStamp })
    for (const changed of [stamp(100000), stamp(100000 - CHANGE_HOLD_MS - 100), stamp(40000), stamp(0), null]) {
        assert.equal(reasonLines('following', rerouted(changed)).text, 'Rerouting around person')
    }
})

test('following ignores a change stamped after the status or with no stamp', () => {
    const change = reason({ code: 43 })
    assert.equal(reasonLines('following', status({ lastChange: change, lastChangeStamp: stamp(100500) })).text, null)
    assert.equal(reasonLines('following', status({ lastChange: change, lastChangeStamp: null })).text, null)
})

test('following ignores its cause', () => {
    assert.equal(reasonLines('following', status({ cause: reason({ code: 20, subject: 1 }) })).text, null)
})

test('the first advisory with a sentence is the advisory line', () => {
    const withAdvisories = status({ advisories: [reason({ code: 63 }), reason({ code: 69, value: 3 }), reason({ code: 69, value: 9 })] })
    assert.equal(reasonLines('following', withAdvisories).advisory, 'Unseen floor in 3.0 m')
})

test('a planner without data or with stale data has no reason lines', () => {
    const blocked = status({ state: 'goal_blocked', cause: reason({ code: 4 }), advisories: [reason({ code: 69 })] })
    for (const state of ['stale', 'no_data']) assert.deepEqual(reasonLines(state, blocked), { text: null, advisory: null })
    assert.deepEqual(reasonLines('no_data', null), { text: null, advisory: null })
    assert.deepEqual(reasonLines('following', undefined), { text: null, advisory: null })
})

test('a status without reasons has no reason lines', () => {
    const plain = { header: { stamp: stamp(100000), frameId: 'odom' }, state: 'no_path' }
    assert.deepEqual(reasonLines('no_path', plain), { text: null, advisory: null })
})

test('payloads from the planner service give their sentences', () => {
    const cases = {
        planner_replanning_blocked: ['replanning', 'Path blocked by person', null],
        planner_goal_refused: ['goal_refused', 'Goal refused: outside the view', null],
        planner_no_opening: ['no_path', 'No way through: blocked by an obstacle', null],
        planner_goal_blocked_person: ['goal_blocked', 'Goal blocked by person', null],
        planner_goal_beyond_grid: ['goal_blocked', 'Heading for a goal beyond the map, 10.1 m short', 'Unseen floor in 15.4 m'],
        planner_view_obstructed: ['no_path', 'View obstructed', null],
        planner_unseen_ahead: ['following', 'Path opened', 'Unseen floor in 2.5 m'],
    }
    for (const [name, [state, text, advisory]] of Object.entries(cases)) {
        const decoded = fromService(name)
        assert.equal(decoded.state, state, name)
        assert.deepEqual(reasonLines(decoded.state, decoded), { text, advisory }, name)
    }
})

test('the rerouted payload from the planner service reads as rerouting around person just after the change', () => {
    const decoded = fromService('planner_rerouted')
    const changed = { ...decoded, header: { ...decoded.header, stamp: decoded.lastChangeStamp } }
    assert.equal(reasonLines('following', changed).text, 'Rerouting around person')
})

test('no controller status gives no controller lines', () => {
    const none = { mode: null, text: null, drives: false, driveMode: null, stopHeld: false }
    assert.deepEqual(controllerLines('no_data', null), none)
    assert.deepEqual(controllerLines('no_data', controller('following')), none)
})

test('a stale controller status says the controller is not responding', () => {
    assert.deepEqual(
        controllerLines('stale', controller('following')),
        { mode: null, text: 'Controller not responding', drives: false, driveMode: null, stopHeld: false },
    )
})

test('the robot mode has a line of its own', () => {
    const mode = (robotMode) => controllerLines('idle', controller('idle', { robotMode })).mode
    assert.equal(mode(ROBOT_MODE.UNKNOWN), 'Robot offline')
    assert.equal(mode(ROBOT_MODE.MANUAL), 'Robot in MANUAL')
    assert.equal(mode(ROBOT_MODE.AUTO), 'Robot in AUTO')
    assert.equal(mode(ROBOT_MODE.HOLD), 'Robot in HOLD')
    assert.equal(mode(ROBOT_MODE.ESTOP), 'Robot in E-STOP')
    assert.equal(mode(200), null)
})

test('a controller state without a reason reads as the state', () => {
    assert.equal(controllerText('idle'), null)
    assert.equal(controllerText('unknown'), null)
    assert.equal(controllerText('following'), 'Driving')
    assert.equal(controllerText('yielding'), 'Yielding')
    assert.equal(controllerText('blocked'), 'Stopped')
    assert.equal(controllerText('arrived'), 'Arrived')
    assert.equal(controllerText('paused'), 'Paused')
    assert.equal(controllerText('holding'), 'Holding at the target')
    assert.equal(controllerText('at_passage'), 'Waiting at a passage')
})

test('a controller reason reads as its sentence', () => {
    const text = (code, fields = {}) => controllerText('blocked', { ...fields, reason: reason({ code, ...fields.reason }) })
    assert.equal(text(REASON_CODE.TURN_BLOCKED), 'Stopped: no room to turn')
    assert.equal(text(REASON_CODE.UNSEEN_DIRECTION), 'Stopped: floor ahead not seen')
    assert.equal(text(REASON_CODE.DATA_STALE), 'Stopped: no recent obstacle data')
    assert.equal(text(REASON_CODE.NO_POSE), 'Paused: no pose')
    assert.equal(text(REASON_CODE.BAD_COMMAND), 'Stopped: bad command')
    assert.equal(text(REASON_CODE.OPERATOR_STOP), 'Stopped by an operator: set a goal to drive again')
    assert.equal(controllerText('idle', { owner: CONTROLLER_OWNER.OPERATOR_STOP, reason: reason({ code: REASON_CODE.OPERATOR_STOP }) }), 'Stop held by an operator')
    assert.equal(text(REASON_CODE.NO_PROGRESS), 'Gave up: no progress. Set a goal to drive again')
    assert.equal(text(REASON_CODE.ARRIVED), 'Arrived')
    assert.equal(text(REASON_CODE.NOT_IN_AUTO), 'Paused until the robot is in AUTO')
    assert.equal(text(REASON_CODE.MANUAL_OVERRIDE), 'Paused: driven from the transmitter')
})

test('an obstacle ahead reads as slowing or stopped by the verdict and names the obstacle', () => {
    const text = (verdict, fields) => controllerText('following', { verdict, reason: reason({ code: REASON_CODE.OBSTACLE_AHEAD, ...fields }) })
    assert.equal(text(CONTROLLER_VERDICT.SLOWED, { subject: REASON_SUBJECT.OBSTACLE }), 'Slowing for an obstacle')
    assert.equal(text(CONTROLLER_VERDICT.STOPPED, { subject: REASON_SUBJECT.OBSTACLE }), 'Stopped for an obstacle')
    assert.equal(text(CONTROLLER_VERDICT.STOPPED, { subject: REASON_SUBJECT.OBSTACLE, label: 'person' }), 'Stopped for person')
    assert.equal(text(CONTROLLER_VERDICT.SLOWED, {}), 'Slowing for an obstacle')
})

test('a cause of the planner in the controller status reads as no path to follow', () => {
    for (const code of [REASON_CODE.PATH_BLOCKED, REASON_CODE.NO_OPENING, REASON_CODE.START_BLOCKED, REASON_CODE.NO_GRID]) {
        assert.equal(controllerText('blocked', { reason: reason({ code }) }), 'Stopped: no path to follow')
    }
})

test('a controller reason without a sentence reads as the state', () => {
    assert.equal(controllerText('following', { reason: reason({ code: REASON_CODE.SPEED_CAPPED }) }), 'Driving')
    assert.equal(controllerText('paused', { reason: reason({ code: 999 }) }), 'Paused')
})

test('the robot drives to a goal only in drive mode with the robot in AUTO', () => {
    const drives = (fields) => controllerLines('idle', controller('idle', fields)).drives
    assert.equal(drives({}), true)
    assert.equal(drives({ mode: CONTROLLER_MODE.WATCH }), false)
    assert.equal(drives({ robotMode: ROBOT_MODE.MANUAL }), false)
    assert.equal(drives({ robotMode: ROBOT_MODE.UNKNOWN }), false)
    assert.equal(controllerLines('stale', controller('idle')).drives, false)
})

test('payloads from the controller service give their lines', () => {
    const cases = {
        controller_idle: ['Robot in AUTO', null, true],
        controller_following: ['Robot in AUTO', 'Driving', true],
        controller_stopped_obstacle: ['Robot in AUTO', 'Stopped for an obstacle', true],
        controller_operator_stop: ['Robot in HOLD', 'Stop held by an operator', false, true],
        controller_blocked_no_path: ['Robot in AUTO', 'Stopped: no path to follow', true],
        controller_no_progress: ['Robot in AUTO', 'Gave up: no progress. Set a goal to drive again', true],
        controller_arrived: ['Robot in AUTO', 'Arrived', true],
        controller_robot_offline: ['Robot offline', null, false],
    }
    for (const [name, [mode, text, drives, stopHeld = false]] of Object.entries(cases)) {
        const decoded = fromController(name)
        assert.deepEqual(controllerLines(decoded.state, decoded), { mode, text, drives, driveMode: 'drive', stopHeld }, name)
    }
})

test('the drive mode follows the mode of the controller', () => {
    const driveMode = (mode) => controllerLines('idle', controller('idle', { mode })).driveMode
    assert.equal(driveMode(CONTROLLER_MODE.DRIVE), 'drive')
    assert.equal(driveMode(CONTROLLER_MODE.PREVIEW), 'preview')
    assert.equal(driveMode(CONTROLLER_MODE.WATCH), null)
    assert.equal(driveMode(CONTROLLER_MODE.UNKNOWN), null)
})

test('a controller in preview says so, with a goal held and without one', () => {
    const preview = (fields) => controllerLines('idle', controller('idle', { mode: CONTROLLER_MODE.PREVIEW, ...fields }))
    assert.deepEqual(preview({}), { mode: 'Robot in AUTO', text: 'Preview', drives: false, driveMode: 'preview', stopHeld: false })
    assert.equal(preview({ reason: reason({ code: REASON_CODE.PREVIEW }) }).text, 'Preview: the path is not driven')
    assert.equal(preview({ reason: reason({ code: REASON_CODE.OPERATOR_STOP }) }).text, 'Stopped by an operator: set a goal to drive again')
})

test('the stop is held while the operator stop owns the command', () => {
    const stopHeld = (owner) => controllerLines('idle', controller('idle', { owner })).stopHeld
    assert.equal(stopHeld(CONTROLLER_OWNER.OPERATOR_STOP), true)
    assert.equal(stopHeld(CONTROLLER_OWNER.NONE), false)
    assert.equal(stopHeld(CONTROLLER_OWNER.NAVIGATION), false)
    assert.equal(stopHeld(undefined), false)
    assert.equal(controllerLines('stale', controller('idle', { owner: CONTROLLER_OWNER.OPERATOR_STOP })).stopHeld, false)
    assert.equal(controllerLines('idle', controller('idle', { owner: CONTROLLER_OWNER.OPERATOR_STOP })).drives, false)
})

test('a held stop reads as held without a reason and in preview', () => {
    const held = (fields) => controllerLines('idle', controller('idle', { owner: CONTROLLER_OWNER.OPERATOR_STOP, ...fields })).text
    assert.equal(held({}), 'Stop held by an operator')
    assert.equal(held({ mode: CONTROLLER_MODE.PREVIEW, reason: reason({ code: REASON_CODE.PREVIEW }) }), 'Stop held by an operator')
})
