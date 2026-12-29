// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { CONTROLLER_MODE, CONTROLLER_OWNER, CONTROLLER_VERDICT, REASON_CODE, REASON_SUBJECT, ROBOT_MODE } from './vocabulary.js'

/** How long after a change of the path other than a reroute its sentence is shown, milliseconds of scan time. */
export const CHANGE_HOLD_MS = 4000

const SUBJECTS = {
    [REASON_SUBJECT.OBSTACLE]: 'an obstacle',
    [REASON_SUBJECT.SURFACE]: 'rough floor',
    [REASON_SUBJECT.VOID]: 'a drop',
    [REASON_SUBJECT.UNSEEN]: 'unseen floor',
    [REASON_SUBJECT.HIDDEN]: 'hidden floor',
    [REASON_SUBJECT.GRID_EDGE]: 'the map edge',
    [REASON_SUBJECT.SENSOR]: 'the sensor view',
    [REASON_SUBJECT.TARGET]: 'the target',
    [REASON_SUBJECT.PASSAGE]: 'a passage',
}

const NO_LINES = Object.freeze({ text: null, advisory: null })
const NO_CONTROLLER_LINES = Object.freeze({ mode: null, text: null, drives: false, driveMode: null, stopHeld: false })

function subjectOf(reason) {
    return reason.label ? reason.label.replaceAll('_', ' ') : SUBJECTS[reason.subject] ?? null
}

function withSubject(text, joiner, reason) {
    const subject = subjectOf(reason)
    return subject ? `${text} ${joiner} ${subject}` : text
}

function withMetres(text, reason, unit) {
    return Number.isFinite(reason.value) ? `${text}${reason.value.toFixed(1)} m${unit}` : null
}

const CAUSES = {
    [REASON_CODE.GOAL_NOT_FINITE]: () => 'Goal refused: not a valid position',
    [REASON_CODE.GOAL_OUTSIDE_GRID]: () => 'Goal refused: outside the map',
    [REASON_CODE.GOAL_OUTSIDE_VIEW]: () => 'Goal refused: outside the view',
    [REASON_CODE.GOAL_BLOCKED]: (r) => withSubject('Goal blocked', 'by', r),
    [REASON_CODE.GOAL_FRAME_UNKNOWN]: () => 'Goal in an unknown frame',
    [REASON_CODE.GOAL_BEYOND_GRID]: (r) => withMetres('Heading for a goal beyond the map, ', r, ' short') ?? 'Heading for a goal beyond the map',
    [REASON_CODE.AT_STANDOFF]: () => 'At the target',
    [REASON_CODE.PATH_BLOCKED]: (r) => withSubject('Path blocked', 'by', r),
    [REASON_CODE.NO_OPENING]: (r) => (subjectOf(r) ? withSubject('No way through: blocked', 'by', r) : 'No way through'),
    [REASON_CODE.START_BLOCKED]: (r) => withSubject('Blocked where the robot stands', 'by', r),
    [REASON_CODE.VIEW_OBSTRUCTED]: () => 'View obstructed',
    [REASON_CODE.UNSEEN_FLOOR]: () => 'Blocked by unseen floor',
    [REASON_CODE.NO_GRID]: (r) => (Number.isFinite(r.value) ? `Map stale: ${r.value.toFixed(1)} s old` : 'No map'),
    [REASON_CODE.GRID_REFUSED]: () => 'Map not usable',
    [REASON_CODE.COLLISION_PREDICTED]: (r) => withSubject('Collision predicted', 'with', r),
    [REASON_CODE.PASSAGE_CLOSED]: () => 'Waiting at a closed passage',
}

const CHANGES = {
    [REASON_CODE.NEW_GOAL]: () => 'New goal',
    [REASON_CODE.REROUTED]: (r) => withSubject('Rerouting', 'around', r),
    [REASON_CODE.SHORTER_FOUND]: () => 'Shorter path found',
    [REASON_CODE.OPENED]: () => 'Path opened',
    [REASON_CODE.CUT_BACK]: (r) => withSubject('Path cut back', 'at', r),
    [REASON_CODE.GOAL_CLEARED]: () => 'Goal cleared',
    [REASON_CODE.FRAME_CHANGED]: () => 'Map changed: path planned again',
    [REASON_CODE.OFF_PATH]: () => 'Replanned from off the path',
    [REASON_CODE.TARGET_SET]: () => 'Target set',
    [REASON_CODE.PASSAGE_OPENED]: () => 'Passage opened',
}

const ADVISORIES = {
    [REASON_CODE.UNSEEN_AHEAD]: (r) => withMetres('Unseen floor in ', r, '') ?? 'Unseen floor ahead',
}

const ROBOT_MODES = {
    [ROBOT_MODE.UNKNOWN]: 'Robot offline',
    [ROBOT_MODE.MANUAL]: 'Robot in MANUAL',
    [ROBOT_MODE.AUTO]: 'Robot in AUTO',
    [ROBOT_MODE.HOLD]: 'Robot in HOLD',
    [ROBOT_MODE.ESTOP]: 'Robot in E-STOP',
}

const CONTROLLER_STATE_TEXT = {
    following: 'Driving',
    yielding: 'Yielding',
    blocked: 'Stopped',
    arrived: 'Arrived',
    paused: 'Paused',
    holding: 'Holding at the target',
    at_passage: 'Waiting at a passage',
}

const CONTROLLER_REASONS = {
    [REASON_CODE.OBSTACLE_AHEAD]: (r, status) => {
        const verb = status.verdict === CONTROLLER_VERDICT.STOPPED ? 'Stopped' : 'Slowing'
        return `${verb} for ${subjectOf(r) ?? SUBJECTS[REASON_SUBJECT.OBSTACLE]}`
    },
    [REASON_CODE.TURN_BLOCKED]: () => 'Stopped: no room to turn',
    [REASON_CODE.UNSEEN_DIRECTION]: () => 'Stopped: floor ahead not seen',
    [REASON_CODE.DATA_STALE]: () => 'Stopped: no recent obstacle data',
    [REASON_CODE.NO_POSE]: () => 'Paused: no pose',
    [REASON_CODE.BAD_COMMAND]: () => 'Stopped: bad command',
    [REASON_CODE.OPERATOR_STOP]: () => 'Stopped by an operator: set a goal to drive again',
    [REASON_CODE.NO_PROGRESS]: () => 'Gave up: no progress. Set a goal to drive again',
    [REASON_CODE.ARRIVED]: () => 'Arrived',
    [REASON_CODE.NOT_IN_AUTO]: () => 'Paused until the robot is in AUTO',
    [REASON_CODE.MANUAL_OVERRIDE]: () => 'Paused: driven from the transmitter',
    [REASON_CODE.PREVIEW]: () => 'Preview: the path is not driven',
}

const DRIVE_MODE_NAMES = {
    [CONTROLLER_MODE.DRIVE]: 'drive',
    [CONTROLLER_MODE.PREVIEW]: 'preview',
}

const sentence = (table, reason) => table[reason?.code]?.(reason) ?? null

/**
 * Sentence for why the planner is not following a clear path.
 * @param {object} reason A reason as decodePlannerStatus gives it.
 * @returns {string|null} Null for no reason and for a code with no sentence.
 */
export const causeText = (reason) => sentence(CAUSES, reason)

/**
 * Sentence for why the published path changed.
 * @param {object} reason A reason as decodePlannerStatus gives it.
 * @returns {string|null} Null for no reason and for a code with no sentence.
 */
export const changeText = (reason) => sentence(CHANGES, reason)

/**
 * Sentence for something that may affect the path and has not changed it.
 * @param {object} reason A reason as decodePlannerStatus gives it.
 * @returns {string|null} Null for no reason and for a code with no sentence.
 */
export const advisoryText = (reason) => sentence(ADVISORIES, reason)

const msOf = (time) => time.sec * 1000 + time.nanosec / 1e6

function shownChange(status) {
    if (status.lastChange?.code === REASON_CODE.REROUTED) return changeText(status.lastChange)
    if (!status.lastChangeStamp) return null
    const age = msOf(status.header.stamp) - msOf(status.lastChangeStamp)
    return age >= 0 && age <= CHANGE_HOLD_MS ? changeText(status.lastChange) : null
}

/**
 * The planner's reasons as lines for the Navigation page.
 * @param {string} plannerState The view model's planner state.
 * @param {object|null|undefined} status The planner status as decodePlannerStatus gives it.
 * @returns {{text: (string|null), advisory: (string|null)}} `text` is the sentence of the cause in a state other
 *   than 'following'. In 'following' it is the sentence of the last change of the path: of a reroute for as long
 *   as the status carries it, of any other change while the status is stamped at most CHANGE_HOLD_MS after it.
 *   `advisory` is the sentence of the first advisory that has one.
 *   Both are null without a status and when the state is 'stale' or 'no_data'.
 */
export function reasonLines(plannerState, status) {
    if (!status || plannerState === 'stale' || plannerState === 'no_data') return NO_LINES
    const text = plannerState === 'following' ? shownChange(status) : causeText(status.cause)
    let advisory = null
    for (const reason of status.advisories ?? []) {
        advisory = advisoryText(reason)
        if (advisory) break
    }
    return { text, advisory }
}

function controllerReasonText(status) {
    const reason = status.reason
    if (!reason) return null
    if (reason.code in CAUSES) return 'Stopped: no path to follow'
    return CONTROLLER_REASONS[reason.code]?.(reason, status) ?? null
}

/**
 * The controller's status as lines for the Navigation page.
 * @param {string} controllerState The view model's controller state.
 * @param {object|null|undefined} status The controller status as decodeControllerStatus gives it.
 * @returns {{mode: (string|null), text: (string|null), drives: boolean, driveMode: (string|null), stopHeld: boolean}} `mode` names the mode of the robot's
 *   motion controller, null for a code with no name. `stopHeld` is true while the operator's stop owns the
 *   command. `text` says the stop is held while it is; otherwise it is the sentence of the status's reason: of a
 *   controller reason its own, of a cause of the planner that there is no path to follow. For no reason and for
 *   a code with no sentence it is 'Preview' while the controller is in its preview mode, otherwise the state in
 *   words, null when the state is 'idle' or 'unknown'. `drives` is true when the controller publishes the
 *   robot's commands, the robot is in its automatic mode and the stop is not held. `driveMode` is the
 *   DRIVE_MODES entry of the controller's mode, null for another mode. Without a status or when the state is
 *   'no_data' every line and `driveMode` are null and `drives` and `stopHeld` false; when the state is 'stale'
 *   the same holds but `text` says the controller is not responding.
 */
export function controllerLines(controllerState, status) {
    if (!status || controllerState === 'no_data') return NO_CONTROLLER_LINES
    if (controllerState === 'stale') return { ...NO_CONTROLLER_LINES, text: 'Controller not responding' }
    const preview = status.mode === CONTROLLER_MODE.PREVIEW
    const stopHeld = status.owner === CONTROLLER_OWNER.OPERATOR_STOP
    const text = controllerReasonText(status) ?? (preview ? 'Preview' : CONTROLLER_STATE_TEXT[controllerState] ?? null)
    return {
        mode: ROBOT_MODES[status.robotMode] ?? null,
        text: stopHeld ? 'Stop held by an operator' : text,
        drives: !stopHeld && status.mode === CONTROLLER_MODE.DRIVE && status.robotMode === ROBOT_MODE.AUTO,
        driveMode: DRIVE_MODE_NAMES[status.mode] ?? null,
        stopHeld,
    }
}
