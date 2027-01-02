// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { checkGoal } from './goalCheck.js'
import { viewWedge } from './mapGeometry.js'

/** Route that sets (POST) and clears (DELETE) the navigation goal. */
export const GOAL_PATH = '/api/navigation/goal'

/** Distance in CSS pixels a pointer may move between press and release and still count as a click. */
export const CLICK_SLOP_PX = 6

const REFUSALS = {
    no_map: 'No map yet',
    no_pose: 'Module position unknown',
    outside_grid: 'Outside the map',
    outside_view: "Outside the sensors' view",
    no_camera: 'No camera view',
    no_floor: 'Not on the floor',
    not_sent: 'Goal not sent',
}

/**
 * Position of a pointer event in a canvas's backing store.
 * @param {number} clientX CSS pixels.
 * @param {number} clientY CSS pixels.
 * @param {{left: number, top: number, width: number, height: number}} rect The canvas's bounding box, CSS pixels.
 * @param {number} canvasWidth Backing-store width in pixels.
 * @param {number} canvasHeight Backing-store height in pixels.
 * @returns {{px: number, py: number}} Backing-store pixels.
 */
export function canvasPoint(clientX, clientY, rect, canvasWidth, canvasHeight) {
    return {
        px: ((clientX - rect.left) * canvasWidth) / rect.width,
        py: ((clientY - rect.top) * canvasHeight) / rect.height,
    }
}

/**
 * Whether a press and its release make a click.
 * @param {{x: number, y: number}|null} down Press position, CSS pixels; null when there was none.
 * @param {{x: number, y: number}} up Release position, CSS pixels.
 * @param {number} [slopPx] Largest movement allowed, CSS pixels.
 * @returns {boolean}
 */
export function isClick(down, up, slopPx = CLICK_SLOP_PX) {
    return down !== null && Math.hypot(up.x - down.x, up.y - down.y) <= slopPx
}

/**
 * Whether a clicked point can be sent as a goal. Checks, in order: a map, the module pose, for a path view click
 * a camera, for a path or 3D view click a floor point, then the grid and the view wedge.
 * @param {{x: number, y: number}|null} point Metres in the grid's frame; null when the click has no point.
 * @param {{settings: object, gridInfoFrame: (object|null), pose: ({x: number, y: number, yaw: number}|null),
 *   view?: ('map'|'path'|'scene'), camera?: boolean}} opts settings as for viewWedge; gridInfoFrame a gridFrame result;
 *   view is the view clicked ('map' by default); camera is whether the path view has a camera placed in the grid's
 *   frame (true by default).
 * @returns {{ok: true}|{ok: false, reason: 'no_map'|'no_pose'|'no_camera'|'no_floor'|'outside_grid'|'outside_view'}}
 *   A map click with no point is refused as 'no_map'.
 */
export function checkGoalClick(point, { settings, gridInfoFrame, pose, view = 'map', camera = true }) {
    if (!gridInfoFrame) return { ok: false, reason: 'no_map' }
    if (!pose) return { ok: false, reason: 'no_pose' }
    if (view === 'path' && !camera) return { ok: false, reason: 'no_camera' }
    if (!point) return { ok: false, reason: view === 'map' ? 'no_map' : 'no_floor' }
    return checkGoal(point, { grid: gridInfoFrame, wedge: viewWedge(settings, gridInfoFrame, pose) })
}

/**
 * The goal a click on a view asks for.
 * @param {{view: ('map'|'path'|'scene'), x: number, y: number,
 *   drawn: ({toWorld: function(number, number): {x: number, y: number}}|
 *   {floorAt: function(number, number): ({x: number, y: number}|null), module?: (object|null)}|null)}} click Canvas position in the units
 *   the view was drawn in; drawn is what drawMap (view 'map'), drawPath (view 'path') or the 3D view's
 *   draw (view 'scene') returned for that view. Its module, when it has one, is the pose the click is checked from
 *   in place of the view model's.
 * @param {{viewModel: (object|null), settings: object}} context The view model the view was drawn from; settings as
 *   for viewWedge.
 * @returns {{ok: true, goal: {frameId: string, x: number, y: number}}|{ok: false, reason: string}} goal is the
 *   requestGoal argument, metres in the grid's frame; reason is a checkGoalClick reason.
 */
export function goalFromClick({ view, x, y, drawn }, { viewModel, settings }) {
    let point = null
    if (drawn) point = view === 'map' ? drawn.toWorld(x, y) : drawn.floorAt(x, y)
    const check = checkGoalClick(point, {
        settings,
        gridInfoFrame: viewModel?.gridInfoFrame ?? null,
        pose: (drawn?.module === undefined ? viewModel?.module : drawn.module) ?? null,
        view,
        camera: drawn !== null,
    })
    if (!check.ok) return check
    return { ok: true, goal: { frameId: viewModel.grid.header.frameId, x: point.x, y: point.y } }
}

/**
 * Toast text of a goal refusal.
 * @param {string} reason A checkGoalClick reason.
 * @returns {string}
 */
export function refusalText(reason) {
    return REFUSALS[reason] ?? 'Goal refused'
}

async function succeeds(send) {
    try {
        const reply = await send()
        return reply?.status >= 200 && reply.status <= 299
    } catch {
        return false
    }
}

/**
 * Send a goal with yaw 0.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @param {{frameId: string, x: number, y: number}} goal Metres in frameId.
 * @returns {Promise<boolean>} true on a 2xx status; false on any other status, a rejection or a throw.
 */
export function requestGoal(source, { frameId, x, y }) {
    return succeeds(() => source.request('POST', GOAL_PATH, { frame_id: frameId, x, y, yaw: 0 }))
}

async function sent(source, goal) {
    return (await requestGoal(source, goal)) ? { ok: true } : { ok: false, reason: 'not_sent' }
}

/**
 * Send the goal a click asks for, when goalFromClick accepts it.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @param {object} click As for goalFromClick.
 * @param {object} context As for goalFromClick.
 * @returns {Promise<{ok: true}|{ok: false, reason: string}>} reason is a checkGoalClick reason, with no request
 *   made, or 'not_sent' when the request did not succeed.
 */
export async function sendGoalClick(source, click, context) {
    const decision = goalFromClick(click, context)
    if (!decision.ok) return decision
    return sent(source, decision.goal)
}

/**
 * Clear the goal.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @returns {Promise<boolean>} true on a 2xx status; false on any other status, a rejection or a throw.
 */
export function clearGoal(source) {
    return succeeds(() => source.request('DELETE', GOAL_PATH))
}

/**
 * Goal requests made one at a time, in the order they are asked for.
 * @param {{request: function(string, string, object=): Promise<{status: number}>}} source
 * @returns {{send: function(object, object): Promise<{ok: true}|{ok: false, reason: string}>,
 *   clear: function(): Promise<boolean>}} send(click, context) answers as sendGoalClick and checks the click when
 *   it is called; clear answers as clearGoal. Each request is made once every earlier one has been answered.
 */
export function createGoalRequests(source) {
    let last = Promise.resolve()
    const inOrder = (request) => {
        const answer = last.then(request)
        last = answer.catch(() => {})
        return answer
    }
    return {
        send(click, context) {
            const decision = goalFromClick(click, context)
            if (!decision.ok) return Promise.resolve(decision)
            return inOrder(() => sent(source, decision.goal))
        },
        clear: () => inOrder(() => clearGoal(source)),
    }
}
