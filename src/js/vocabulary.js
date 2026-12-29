// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Shared code tables read from EdgeFirst messages. Each table mirrors one
// vocabulary declared elsewhere; the webui never numbers a code itself.
// tests/unit/vocabulary.test.mjs checks every table against the snapshot in
// tests/unit/fixtures/vocabulary.json, and .github/scripts/vocabulary.sh
// regenerates or checks that snapshot from the pinned authority.

/**
 * `sensor_msgs/msg/PointField` datatype codes.
 *
 * Authority: edgefirst-schemas `sensor_msgs::point_field`, which carries the
 * ROS 2 `sensor_msgs/msg/PointField` constants.
 */
export const POINT_FIELD_DATATYPE = Object.freeze({
    INT8: 1,
    UINT8: 2,
    INT16: 3,
    UINT16: 4,
    INT32: 5,
    UINT32: 6,
    FLOAT32: 7,
    FLOAT64: 8,
})

/**
 * `edgefirst_msgs/msg/PlannerStatus` state codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/PlannerStatus.msg`, the
 * `STATE_*` constants.
 */
export const PLANNER_STATE = Object.freeze({
    UNKNOWN: 0,
    NO_GOAL: 1,
    PLANNING: 2,
    FOLLOWING: 3,
    REPLANNING: 4,
    NO_PATH: 5,
    GOAL_BLOCKED: 6,
    GOAL_REFUSED: 7,
    AT_TARGET: 8,
})

/**
 * `edgefirst_msgs/msg/Reason` codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/Reason.msg`, the `CODE_*`
 * constants.
 */
export const REASON_CODE = Object.freeze({
    NONE: 0,
    GOAL_NOT_FINITE: 1,
    GOAL_OUTSIDE_GRID: 2,
    GOAL_OUTSIDE_VIEW: 3,
    GOAL_BLOCKED: 4,
    GOAL_FRAME_UNKNOWN: 5,
    GOAL_BEYOND_GRID: 6,
    AT_STANDOFF: 7,
    PATH_BLOCKED: 20,
    NO_OPENING: 21,
    START_BLOCKED: 22,
    VIEW_OBSTRUCTED: 23,
    UNSEEN_FLOOR: 24,
    NO_GRID: 25,
    GRID_REFUSED: 26,
    COLLISION_PREDICTED: 27,
    PASSAGE_CLOSED: 28,
    NEW_GOAL: 40,
    REROUTED: 41,
    SHORTER_FOUND: 42,
    OPENED: 43,
    CUT_BACK: 44,
    GOAL_CLEARED: 45,
    FRAME_CHANGED: 46,
    OFF_PATH: 47,
    EXTENDED: 48,
    TARGET_SET: 49,
    TARGET_MOVED: 50,
    PASSAGE_OPENED: 51,
    WILL_ENTER: 60,
    IN_CORRIDOR: 61,
    WILL_CLEAR: 62,
    HELD: 63,
    SURFACE_COST: 64,
    YIELD: 65,
    TARGET_HIDDEN: 66,
    TARGET_LOST: 67,
    TARGET_SILENT: 68,
    UNSEEN_AHEAD: 69,
    KEEPING_VIEW: 70,
    PASSAGE_AHEAD: 71,
    OBSTACLE_AHEAD: 80,
    TURN_BLOCKED: 81,
    DYNAMIC_MARGIN: 82,
    UNSEEN_DIRECTION: 83,
    DATA_STALE: 84,
    NO_POSE: 85,
    BAD_COMMAND: 86,
    OPERATOR_STOP: 87,
    WAITING: 88,
    NO_PROGRESS: 89,
    ARRIVED: 90,
    NOT_IN_AUTO: 91,
    SPEED_CAPPED: 92,
    YIELDING: 93,
    TURN_LIMITED: 94,
    HOLDING: 95,
    AT_PASSAGE: 96,
    MANUAL_OVERRIDE: 97,
    PREVIEW: 98,
    MAP_STARTED: 100,
    POSES_STARTED: 101,
    POSES_LOST: 102,
    POSES_RESTARTED: 103,
})

/**
 * `edgefirst_msgs/msg/Reason` subject codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/Reason.msg`, the
 * `SUBJECT_*` constants.
 */
export const REASON_SUBJECT = Object.freeze({
    NONE: 0,
    OBSTACLE: 1,
    SURFACE: 2,
    VOID: 3,
    UNSEEN: 4,
    HIDDEN: 5,
    GRID_EDGE: 6,
    SENSOR: 7,
    TARGET: 8,
    PASSAGE: 9,
})

/**
 * `edgefirst_msgs/msg/ControllerStatus` mode codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/ControllerStatus.msg`, the
 * `MODE_*` constants.
 */
export const CONTROLLER_MODE = Object.freeze({
    UNKNOWN: 0,
    WATCH: 1,
    DRIVE: 2,
    PREVIEW: 3,
})

/**
 * `edgefirst_msgs/msg/ControllerStatus` state codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/ControllerStatus.msg`, the
 * `STATE_*` constants.
 */
export const CONTROLLER_STATE = Object.freeze({
    UNKNOWN: 0,
    IDLE: 1,
    FOLLOWING: 2,
    YIELDING: 3,
    BLOCKED: 4,
    ARRIVED: 5,
    PAUSED: 6,
    HOLDING: 7,
    AT_PASSAGE: 8,
})

/**
 * `edgefirst_msgs/msg/ControllerStatus` robot mode codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/ControllerStatus.msg`, the
 * `ROBOT_MODE_*` constants.
 */
export const ROBOT_MODE = Object.freeze({
    UNKNOWN: 0,
    MANUAL: 1,
    AUTO: 2,
    HOLD: 3,
    ESTOP: 4,
})

/**
 * `edgefirst_msgs/msg/ControllerStatus` owner codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/ControllerStatus.msg`, the
 * `OWNER_*` constants.
 */
export const CONTROLLER_OWNER = Object.freeze({
    NONE: 0,
    NAVIGATION: 1,
    FOLLOW: 2,
    TELEOP: 3,
    OPERATOR_STOP: 4,
})

/**
 * `edgefirst_msgs/msg/ControllerStatus` verdict codes.
 *
 * Authority: edgefirst-schemas `edgefirst_msgs/msg/ControllerStatus.msg`, the
 * `VERDICT_*` constants.
 */
export const CONTROLLER_VERDICT = Object.freeze({
    UNKNOWN: 0,
    ADMIT: 1,
    SLOWED: 2,
    STOPPED: 3,
})
