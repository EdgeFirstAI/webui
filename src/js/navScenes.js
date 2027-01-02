// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

export const DEFAULT_SCENE = 'crossing'

const LOOP_AFTER_CHECK_S = 3

const PERSON = 0
const BOX = 2
const UNLABELLED = 255

const GOAL = { x: 10, y: 0 }
const deg = (d) => (d * Math.PI) / 180

const person = (waypoints, extra = {}) => ({
    classId: PERSON, radius: 0.3, speed: 1, waypoints, loop: false, ...extra,
})
const standing = (x, y, extra = {}) => person([{ x, y }], { speed: 0, static: true, ...extra })
const box = (x, y, extra = {}) => ({
    classId: BOX, radius: 0.4, heightM: 0.6, speed: 0, waypoints: [{ x, y }], loop: false, static: true, ...extra,
})

/** Something the camera has no label for. */
const thing = (x, y, radius, heightM) => ({ classId: UNLABELLED, radius, heightM, speed: 0, waypoints: [{ x, y }], loop: false, static: true })
const chair = (x, y) => [thing(x, y, 0.24, 0.45), thing(x + 0.2, y, 0.06, 0.9)]
const wall = (x, fromY, toY) => Array.from({ length: Math.round((toY - fromY) / 0.12) + 1 }, (_, i) => thing(x, fromY + i * 0.12, 0.1, 2.4))

/** A line of people across the floor at x, each waiting waitS at its y in `from`, then walking to its y in `to`. */
const line = (x, from, to, waitS = 0) => from.map((y, i) => person(
    [{ x, y, waitS }, { x, y: to[i] }],
    { speed: 0.5 },
))

const symmetric = (ys) => [...ys.map((y) => -y).reverse(), ...ys]

const WALL_COLORS = [['#b5533c', '#d9a441'], ['#3f7d58', '#c8c2ae'], ['#4a6fa5', '#d8d3c4'], ['#8a5a83', '#cdb38b']]

/** A room 2.4 m high, its four walls each in two colours. */
function roomWalls(fromX, toX, fromY, toY) {
    const corners = [{ x: fromX, y: toY }, { x: toX, y: toY }, { x: toX, y: fromY }, { x: fromX, y: fromY }]
    return corners.map((from, i) => ({ from, to: corners[(i + 1) % corners.length], heightM: 2.4, colors: WALL_COLORS[i] }))
}

const inRoom = (extra) => base({
    gridFrameId: 'odom',
    walls: roomWalls(-1.5, 8.5, -3, 3),
    goal: { x: 7, y: 0 },
    ...extra,
})

function base(extra) {
    return {
        grid: { resolution: 0.1, width: 200, height: 200, originX: -2, originY: -10 },
        gridFrameId: 'base_footprint',
        sensor: { fovRad: deg(120), rangeM: 18 },
        camera: {
            width: 1920, height: 1080, fx: 1000, fy: 1000, cx: 960, cy: 540,
            heightM: 1.5, pitchRad: deg(15), d: [0, 0, 0, 0, 0],
        },
        people: [],
        robot: null,
        goal: { ...GOAL },
        events: [],
        policy: { memory: 'hold', holdS: 5, planThroughRemembered: true },
        ...extra,
    }
}

const crossing = () => base({
    title: 'Person crossing the plan',
    checkS: 10,
    people: [person([{ x: 5, y: -4 }, { x: 5, y: 4 }])],
})

const SCENES = {
    empty: () => base({ title: 'Empty floor', checkS: 5 }),
    crossing,
    standing: () => base({
        title: 'Person standing on the plan',
        checkS: 12,
        people: [person([{ x: 5, y: 3 }, { x: 5, y: 0, waitS: 5 }, { x: 5, y: -3 }])],
    }),
    gap: () => base({
        title: 'Two people leaving a gap',
        checkS: 5,
        people: [standing(5, -1.05), standing(5, 1.05)],
    }),
    closing: () => base({
        title: 'Group closing the gap',
        checkS: 12,
        people: line(2.5, symmetric([0.9, 2.7]), symmetric([0.5, 1.5])),
    }),
    parting: () => base({
        title: 'Group parting',
        checkS: 12,
        people: line(2.5, symmetric([0.5, 1.5]), symmetric([0.9, 2.7]), 2),
    }),
    'goal-blocked': () => base({
        title: 'Person walking onto the goal',
        checkS: 10,
        people: [person([{ x: 10, y: 4 }, { x: 10, y: 0 }])],
    }),
    stale: () => base({
        title: 'Planner stops publishing',
        checkS: 10,
        people: [person([{ x: 5, y: -4 }, { x: 5, y: 4 }])],
        events: [{ atS: 5, type: 'stopPlanner' }],
    }),
    replanning: () => base({
        title: 'Box placed on the plan',
        checkS: 8,
        people: [box(5, 0, { startS: 4 })],
    }),
    'shadow-crossing': () => base({
        title: 'Person crossing near the module',
        checkS: 8,
        people: [person([{ x: 2, y: -3 }, { x: 2, y: 3 }], { speed: 1.5 })],
    }),
    'shadow-goal': () => base({
        title: 'Goal behind a standing person',
        checkS: 10,
        goal: { x: 8, y: 0 },
        policy: { memory: 'forget', holdS: 5, planThroughRemembered: true },
        people: [person([{ x: 5, y: 3 }, { x: 5, y: 0 }], { radius: 0.4 })],
    }),
    robot: () => base({
        title: 'Robot driving past a box',
        checkS: 10,
        gridFrameId: 'odom',
        robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 8, y: 0 }] },
        people: [box(4, 0.8)],
    }),
    turning: () => base({
        title: 'Robot turning a corner',
        checkS: 14,
        gridFrameId: 'odom',
        robot: { speed: 1, waypoints: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 5 }, { x: 12, y: 5 }] },
        goal: { x: 14, y: 5 },
        people: [box(9, 1.5)],
    }),
    chair: () => base({
        title: 'Person beside a chair',
        checkS: 5,
        people: [standing(4, 0.8, { radius: 0.22 }), ...chair(4, 0.25)],
    }),
    wall: () => base({
        title: 'Person in front of a wall',
        checkS: 5,
        goal: { x: 3.5, y: -2 },
        people: [standing(4, 0, { radius: 0.22 }), ...wall(4.65, -1.5, 1.5)],
    }),
    pair: () => base({
        title: 'Two people 0.6 m apart',
        checkS: 5,
        people: [standing(4, 1.1, { radius: 0.2 }), standing(4, 0.5, { radius: 0.2, heightM: 1.6 })],
    }),
    missed: () => base({
        title: 'Person the camera misses for a second',
        checkS: 8,
        gridFrameId: 'odom',
        robot: { speed: 0.3, waypoints: [{ x: 0, y: 0 }, { x: 4, y: 0 }] },
        people: [person([{ x: 5, y: -2 }, { x: 5, y: 3 }], { speed: 0.6, radius: 0.22, missedS: [[3, 4], [6, 7]] })],
    }),
    room: () => inRoom({
        title: 'Robot driving through a room',
        checkS: 13,
        robot: { speed: 0.5, waypoints: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: -1.5 }, { x: 0, y: -1.5 }] },
        people: [box(5.5, 1.6)],
    }),
    'room-person': () => inRoom({
        title: 'Person walking through a room',
        checkS: 12,
        robot: { speed: 0.2, waypoints: [{ x: 0, y: 0 }, { x: 2, y: 0 }] },
        people: [person([{ x: 5, y: -2.4 }, { x: 5, y: 2.4 }], { speed: 0.5, radius: 0.22 })],
    }),
    'odometry-jump': () => inRoom({
        title: 'Odometry jump in a room',
        checkS: 10,
        robot: { speed: 0.3, waypoints: [{ x: 0, y: 0 }, { x: 3, y: 0 }] },
        people: [box(5, 1.6)],
        events: [{ atS: 7, type: 'odometryJump', x: 1.5, y: 1 }],
    }),
    geometry: () => base({
        title: 'Finer grid, different origin',
        checkS: 5,
        grid: { resolution: 0.05, width: 300, height: 200, originX: -3, originY: -5 },
        goal: { x: 8, y: 0 },
    }),
    distorted: () => {
        const scene = crossing()
        return {
            ...scene,
            title: 'Crossing seen through a distorted lens',
            camera: { ...scene.camera, d: [-0.3, 0.1, 0.001, -0.001, 0] },
        }
    },
}

/** @returns {string[]} Scene names in display order. */
export const sceneNames = () => Object.keys(SCENES)

/**
 * @param {string} name Scene name.
 * @returns {string} Title shown in the scene selector; the default scene's title for an unknown name.
 */
export const sceneTitle = (name) => getScene(name).title

/**
 * @param {string} name Scene name.
 * @returns {object} A new scene for createWorld, with `title`, `checkS` (simulated seconds that show its
 *   behaviour) and `loopS` (simulated seconds after which the scene restarts when looping); the default scene for
 *   an unknown name.
 */
export function getScene(name) {
    const scene = (SCENES[name] ?? SCENES[DEFAULT_SCENE])()
    return { loopS: scene.checkS + LOOP_AFTER_CHECK_S, ...scene }
}
