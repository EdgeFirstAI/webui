// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

const MIN_METRES = 0.1
const MAX_METRES = 3.0
const PLAIN_DECIMAL = /^[0-9]+(\.[0-9]+)?$/
const EXAMPLE = 'for example person=0.5.'

/** Trim spaces and tabs only. */
const trim = (text) => text.replace(/^[ \t]+|[ \t]+$/g, '')

/**
 * Check a class radius setting as the fusion service reads it: empty, `none`, or comma-separated
 * `label=metres` with metres a plain decimal from 0.1 to 3.0 and no label repeated in any letter case.
 * @param {string} text
 * @returns {string} Why the first refused entry is refused, or '' when the setting is accepted.
 */
export function classRadiusError(text) {
    const setting = trim(text)
    if (setting === '' || /^none$/i.test(setting)) return ''
    const labels = new Set()
    for (const entry of setting.split(',').map(trim)) {
        if (entry === '') return 'An entry is empty. Remove the extra comma.'
        const equals = entry.indexOf('=')
        const label = trim(entry.slice(0, Math.max(equals, 0)))
        const metres = trim(entry.slice(equals + 1))
        if (label === '' && (equals >= 0 || PLAIN_DECIMAL.test(entry))) {
            return `"${entry}" has no label. Write a label before it, ${EXAMPLE}`
        }
        if (equals < 0) return `"${entry}" is not label=metres, ${EXAMPLE}`
        if (!PLAIN_DECIMAL.test(metres)) return `"${entry}" needs a plain number of metres, ${EXAMPLE}`
        if (Number(metres) < MIN_METRES || Number(metres) > MAX_METRES) {
            return `"${entry}" is outside ${MIN_METRES.toFixed(1)} to ${MAX_METRES.toFixed(1)} m.`
        }
        if (labels.has(label.toLowerCase())) return `"${entry}" repeats a label.`
        labels.add(label.toLowerCase())
    }
    return ''
}
