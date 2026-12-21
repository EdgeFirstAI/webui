// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** How long after a change of the path other than a reroute its sentence is shown, milliseconds of scan time. */
export const CHANGE_HOLD_MS = 4000

const REROUTED = 41

const SUBJECTS = {
    1: 'an obstacle',
    2: 'rough floor',
    3: 'a drop',
    4: 'unseen floor',
    5: 'hidden floor',
    6: 'the map edge',
    7: 'the sensor view',
    8: 'the target',
    9: 'a passage',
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
    1: () => 'Goal refused: not a valid position',
    2: () => 'Goal refused: outside the map',
    3: () => 'Goal refused: outside the view',
    4: (r) => withSubject('Goal blocked', 'by', r),
    5: () => 'Goal in an unknown frame',
    6: (r) => withMetres('Heading for a goal beyond the map, ', r, ' short') ?? 'Heading for a goal beyond the map',
    7: () => 'At the target',
    20: (r) => withSubject('Path blocked', 'by', r),
    21: (r) => (subjectOf(r) ? withSubject('No way through: blocked', 'by', r) : 'No way through'),
    22: (r) => withSubject('Blocked where the robot stands', 'by', r),
    23: () => 'View obstructed',
    24: () => 'Blocked by unseen floor',
    25: () => 'No map yet',
    26: () => 'Map not usable',
    27: (r) => withSubject('Collision predicted', 'with', r),
    28: () => 'Waiting at a closed passage',
}

const CHANGES = {
    40: () => 'New goal',
    41: (r) => withSubject('Rerouting', 'around', r),
    42: () => 'Shorter path found',
    43: () => 'Path opened',
    44: (r) => withSubject('Path cut back', 'at', r),
    45: () => 'Goal cleared',
    46: () => 'Map changed: path planned again',
    47: () => 'Replanned from off the path',
    49: () => 'Target set',
    51: () => 'Passage opened',
}

const ADVISORIES = {
    69: (r) => withMetres('Unseen floor in ', r, '') ?? 'Unseen floor ahead',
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
    if (status.lastChange?.code === REROUTED) return changeText(status.lastChange)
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
