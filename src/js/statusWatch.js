// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Keep the last of a stream of values and put a test to it after a time.
 * @param {object} [clock]
 * @param {typeof setTimeout} [clock.setTimer]
 * @returns {{holdsAfter: function(function(*): boolean, number): Promise<boolean>, update: function(*): void}}
 *   `update` gives the watch the next value. `holdsAfter(test, ms)` resolves after `ms` milliseconds with
 *   whether `test` holds for the last value given by then; false when none was given.
 */
export function createStatusWatch({ setTimer = setTimeout } = {}) {
    let last = null
    let given = false
    return {
        holdsAfter(test, ms) {
            return new Promise((resolve) => {
                setTimer(() => resolve(given && Boolean(test(last))), ms)
            })
        },
        update(value) {
            last = value
            given = true
        },
    }
}
