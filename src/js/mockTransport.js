// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { CODECS } from './navCodec.js'
import { createWorld, STEP_MS } from './navWorld.js'
import { DEFAULT_SCENE, getScene, sceneNames } from './navScenes.js'
import { GOAL_PATH } from './navGoal.js'
import { answerGoalRequest } from './goalRoute.js'
import { answerModeRequest } from './driveMode.js'
import { answerStopRequest } from './operatorStop.js'

export { GOAL_PATH }

/** Simulation speeds the controls accept, as multiples of real time. */
export const SPEEDS = [0.25, 0.5, 1, 2]

const knownScene = (name) => (sceneNames().includes(name) ? name : DEFAULT_SCENE)

/**
 * Transport backed by a simulated world, publishing its messages as CDR bytes.
 * @param {object} [options]
 * @param {string} [options.scene] Scene name; an unknown name gives DEFAULT_SCENE.
 * @param {number} [options.seed] Seed of the world's random generator.
 * @param {number} [options.footprintWidthM] The planner's footprint width in metres in place of the scene's.
 * @param {typeof setInterval} [options.setTimer]
 * @param {typeof clearInterval} [options.clearTimer]
 * @param {number} [options.tickMs] Timer period in ms; each tick advances tickMs * speed of simulated time.
 * @returns {{kind: 'mock',
 *   open: function(string, function(ArrayBuffer): void): function(): void,
 *   request: function(string, string, object=): Promise<{status: number, body: *}>,
 *   now: function(): number,
 *   displayStampMs: function(): (number|null),
 *   truth: function(): object,
 *   castScans: function((function|null)): void,
 *   controls: object}}
 *   open subscribes to a key; the timer runs from the first open to the last close. now is simulated time in
 *   ms, advancing only when steps run and never going back. displayStampMs is the stamp of the latest step in ms,
 *   or null before one. truth is the current world's truth. castScans takes mockCloud's
 *   castScan, after which `fusion/lidar` is published, or null. request answers POST and DELETE on GOAL_PATH: 200
 *   with `{frame_id, x, y, yaw}`, 204, 400 with `{error}` for a body without finite x and y, 405 for another
 *   method and 404 for another path; POST on MODE_PATH as answerModeRequest, setting the mode of the
 *   world's controller; and POST and DELETE on STOP_PATH as answerStopRequest, holding and releasing its stop. controls holds `scene`, `setScene(name)`, `restart()`, `loop`,
 *   `setLoop(on)`, `onRestart(listener)`, `paused`, `pause()`, `resume()`, `stepOnce()`, `speed`, `setSpeed(x)`
 *   (one of SPEEDS), `policy` and `setPolicy(p)`. setScene starts the world again with the named scene and its
 *   policy; restart starts it again with the same scene and policy; with loop on (the default) the world starts
 *   again by itself on the step after its simulated time reaches the scene's loopS. Each keeps subscribers,
 *   speed, loop and pause, calls every onRestart listener with the scene name, and then, when paused, runs one
 *   step. onRestart returns a function that removes the listener.
 */
export function createMockTransport({
    scene = DEFAULT_SCENE,
    seed = 1,
    footprintWidthM,
    setTimer = setInterval,
    clearTimer = clearInterval,
    tickMs = 50,
} = {}) {
    const subscribers = new Map()
    let subscriptionCount = 0
    let timer = null
    let sceneName
    let world
    let policy
    let displayStampMs = null
    let clockMs = 0
    let accumulatorMs = 0
    let paused = false
    let speed = 1
    let loop = true
    let loopMs = Infinity
    let cast = null
    const restartListeners = new Set()

    function load(name, keptPolicy = null) {
        sceneName = knownScene(name)
        const definition = getScene(sceneName)
        world = createWorld(definition, { seed, footprintWidthM })
        policy = keptPolicy ?? { memory: 'hold', holdS: 5, planThroughRemembered: true, ...definition.policy }
        world.setPolicy(policy)
        world.castScans(cast)
        loopMs = definition.loopS * 1000
        displayStampMs = null
        accumulatorMs = 0
    }
    load(scene)

    function restartWith(name, keptPolicy) {
        load(name, keptPolicy)
        for (const listener of [...restartListeners]) listener(sceneName)
    }

    function runStep() {
        const messages = world.step()
        clockMs += STEP_MS
        displayStampMs = world.stampMs
        for (const entry of messages) {
            const { key } = entry
            const listeners = subscribers.get(key)
            if (!listeners || listeners.size === 0) continue
            const bytes = CODECS[key].encode(entry.message).slice().buffer
            for (const onBytes of [...listeners]) onBytes(bytes)
        }
    }

    function advance() {
        if (loop && world.timeMs >= loopMs) restartWith(sceneName, policy)
        runStep()
    }

    function tick() {
        if (paused) return
        accumulatorMs += tickMs * speed
        const steps = Math.floor(accumulatorMs / STEP_MS)
        accumulatorMs -= steps * STEP_MS
        for (let i = 0; i < steps; i++) advance()
    }

    function startAgain(name, keptPolicy) {
        restartWith(name, keptPolicy)
        if (paused) runStep()
    }

    function open(key, onBytes) {
        if (!subscribers.has(key)) subscribers.set(key, new Set())
        const entry = (bytes) => onBytes(bytes)
        subscribers.get(key).add(entry)
        subscriptionCount++
        if (timer === null) timer = setTimer(tick, tickMs)
        let active = true
        return () => {
            if (!active) return
            active = false
            subscribers.get(key).delete(entry)
            subscriptionCount--
            if (subscriptionCount === 0 && timer !== null) {
                clearTimer(timer)
                timer = null
            }
        }
    }

    function route(method, path, body) {
        const planner = { setGoal: (goal) => world.setGoal(goal), clearGoal: () => world.clearGoal() }
        const controller = { setMode: (mode) => world.setMode(mode), setStop: (held) => world.setStop(held) }
        return answerGoalRequest(method, path, body, planner)
            ?? answerModeRequest(method, path, body, controller)
            ?? answerStopRequest(method, path, body, controller)
            ?? { status: 404, body: null }
    }

    const controls = {
        get scene() {
            return sceneName
        },
        setScene(name) {
            startAgain(name, null)
        },
        restart() {
            startAgain(sceneName, policy)
        },
        get loop() {
            return loop
        },
        setLoop(on) {
            loop = Boolean(on)
        },
        onRestart(listener) {
            restartListeners.add(listener)
            return () => restartListeners.delete(listener)
        },
        get paused() {
            return paused
        },
        pause() {
            paused = true
            accumulatorMs = 0
        },
        resume() {
            paused = false
        },
        stepOnce() {
            advance()
        },
        get speed() {
            return speed
        },
        setSpeed(x) {
            if (SPEEDS.includes(x)) speed = x
        },
        get policy() {
            return { ...policy }
        },
        setPolicy(p) {
            policy = { ...policy, ...p }
            world.setPolicy(policy)
        },
    }

    return {
        kind: 'mock',
        open,
        request: (method, path, body) => Promise.resolve(route(method, path, body)),
        now: () => clockMs,
        displayStampMs: () => displayStampMs,
        truth: () => world.truth(),
        castScans(next) {
            cast = next
            world.castScans(cast)
        },
        controls,
    }
}
