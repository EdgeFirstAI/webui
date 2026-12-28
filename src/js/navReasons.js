// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { REASON_CODE, REASON_SUBJECT } from './vocabulary.js'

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
