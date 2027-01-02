// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { isClick } from './navGoal.js'

const ZOOM_PER_PX = 0.001
const PX_PER_LINE = 16

/**
 * Pointer and wheel events of a view that is dragged, zoomed and clicked.
 * @param {object} on
 * @param {function(number, number): void} on.onOrbit A one-pointer drag, CSS pixels moved since the last pointer event.
 * @param {function(number): void} on.onZoom A pinch or a wheel turn, as a factor on the distance.
 * @param {function(number, number): void} on.onClick A press and release, `clientX` and `clientY`.
 * @returns {{down: function(object): boolean, move: function(object): void, up: function(object): void,
 *   cancel: function(object): void, wheel: function(object): void}}
 *   Each takes the DOM event of its name. down returns whether the press counts; only the primary button does. A
 *   press that isClick has refused at any time, or during which a second pointer was down or the wheel turned, is
 *   no click.
 */
export function createViewGestures({ onOrbit, onZoom, onClick }) {
    const pointers = new Map()
    let start = null

    const spread = () => {
        const [a, b] = [...pointers.values()]
        return Math.hypot(a.x - b.x, a.y - b.y)
    }

    function release({ pointerId }) {
        const known = pointers.delete(pointerId)
        const pressed = start
        if (pointers.size === 0) start = null
        return known ? pressed : null
    }

    return {
        down({ pointerId, clientX: x, clientY: y, button }) {
            if (button !== 0) return false
            if (pointers.size === 0) start = { x, y, clicking: true }
            else start.clicking = false
            pointers.set(pointerId, { x, y })
            return true
        },
        move({ pointerId, clientX: x, clientY: y }) {
            const last = pointers.get(pointerId)
            if (!last) return
            if (!isClick(start, { x, y })) start.clicking = false
            const before = pointers.size === 2 ? spread() : null
            pointers.set(pointerId, { x, y })
            if (start.clicking) return
            if (pointers.size === 1) onOrbit(x - last.x, y - last.y)
            else if (before > 0 && spread() > 0) onZoom(before / spread())
        },
        up(event) {
            const pressed = release(event)
            const { clientX: x, clientY: y } = event
            if (pressed?.clicking && isClick(pressed, { x, y })) onClick(x, y)
        },
        cancel(event) {
            release(event)
        },
        wheel({ deltaY, deltaMode }) {
            if (start) start.clicking = false
            onZoom(Math.exp(deltaY * (deltaMode === 0 ? 1 : PX_PER_LINE) * ZOOM_PER_PX))
        },
    }
}
