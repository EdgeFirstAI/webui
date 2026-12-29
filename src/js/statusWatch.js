// Copyright (C) 2026 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Put a test to a value read after a time.
 * @param {function(): *} read Gives the value as it is when called.
 * @param {object} [clock]
 * @param {typeof setTimeout} [clock.setTimer]
 * @returns {{holdsAfter: function(function(*): boolean, number): Promise<boolean>}} `holdsAfter(test, ms)`
 *   resolves after `ms` milliseconds with whether `test` holds for the value `read` gives then.
 */
export function createStatusWatch(read, { setTimer = setTimeout } = {}) {
    return {
        holdsAfter(test, ms) {
            return new Promise((resolve) => {
                setTimer(() => resolve(Boolean(test(read()))), ms)
            })
        },
    }
}
