// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Watch a stream of values for one that passes a test within a time.
 * @param {object} [clock]
 * @param {typeof setTimeout} [clock.setTimer]
 * @param {typeof clearTimeout} [clock.clearTimer]
 * @returns {{until: function(function(*): boolean, number): Promise<boolean>, update: function(*): void}}
 *   `update` gives the watch the next value. `until(test, ms)` resolves true at once when `test` holds for the
 *   last value given, true at the first later value it holds for, and false when `ms` milliseconds pass first.
 */
export function createStatusWatch({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    const watches = new Set()
    let last = null
    let given = false
    return {
        until(test, ms) {
            if (given && test(last)) return Promise.resolve(true)
            return new Promise((resolve) => {
                const watch = { test, resolve, timer: null }
                watch.timer = setTimer(() => {
                    watches.delete(watch)
                    resolve(false)
                }, ms)
                watches.add(watch)
            })
        },
        update(value) {
            last = value
            given = true
            for (const watch of [...watches]) {
                if (!watch.test(value)) continue
                watches.delete(watch)
                clearTimer(watch.timer)
                watch.resolve(true)
            }
        },
    }
}
