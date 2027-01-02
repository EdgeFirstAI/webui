// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { classRadiusError } from '../../src/js/classRadius.js'

const { accepted, refused } = JSON.parse(readFileSync(new URL('./fixtures/classRadius.json', import.meta.url), 'utf8'))

for (const text of accepted) {
    test(`class radius ${JSON.stringify(text)} is accepted`, () => {
        assert.equal(classRadiusError(text), '')
    })
}

for (const [text, reason] of refused) {
    test(`class radius ${JSON.stringify(text)} is refused with its reason`, () => {
        assert.equal(classRadiusError(text), reason)
    })
}
