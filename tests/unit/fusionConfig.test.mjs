// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const html = readFileSync(new URL('../../src/config/fusion.html', import.meta.url), 'utf8')
const settled = () => new Promise((resolve) => setImmediate(resolve))
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]

/** Stand-ins for the page's elements that have an id, with the value each control starts with. */
function pageElements() {
    const elements = new Map()
    for (const [tag, name] of html.matchAll(/<([a-z]+)\s[^>]*>/g)) {
        const id = attribute(tag, 'id')
        if (!id) continue
        elements.set(id, {
            tagName: name.toUpperCase(),
            value: attribute(tag, 'value') ?? '',
            placeholder: attribute(tag, 'placeholder') ?? '',
            options: [],
            style: {},
            classList: { toggle() {} },
            listeners: {},
            addEventListener(type, listener) { this.listeners[type] = listener },
            appendChild(option) { this.options.push(option) },
        })
    }
    return elements
}

/** Run the page's own script on a stored configuration. */
async function openPage(stored) {
    const elements = pageElements()
    const saved = []
    const ready = []
    const window = { addEventListener() {}, showToast() {} }
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
    vm.runInNewContext(script, {
        window,
        console,
        document: {
            getElementById: (id) => elements.get(id) ?? null,
            createElement: () => ({}),
            addEventListener: (type, listener) => ready.push(listener),
        },
        fetch: async () => ({ ok: true, json: async () => stored }),
        saveServiceConfig: async (service, values) => {
            saved.push({ service, values })
            return { message: '', level: 'success' }
        },
    })
    ready.forEach((listener) => listener())
    await settled()
    return {
        field: (id) => elements.get(id),
        async save() {
            elements.get('saveConfig').listeners.click()
            await settled()
            return saved.at(-1)
        },
    }
}

test('the class radius field is empty with the default as its placeholder', async () => {
    const page = await openPage({})
    assert.equal(page.field('CLASS_RADIUS')?.value, '')
    assert.equal(page.field('CLASS_RADIUS').placeholder, 'person=0.5')
})

test('the stored class radius is shown and saved back', async () => {
    for (const text of ['person=0.5', 'Person=0.4, traffic light=1.0', 'none', '']) {
        const page = await openPage({ CLASS_RADIUS: text })
        assert.equal(page.field('CLASS_RADIUS')?.value, text)
        const { service, values } = await page.save()
        assert.equal(service, 'fusion')
        assert.equal(values.CLASS_RADIUS, text)
    }
})

test('an edited class radius is saved without the spaces around it', async () => {
    const page = await openPage({ CLASS_RADIUS: 'person=0.5' })
    for (const [typed, expected] of [[' person=0.4,chair=0.6 ', 'person=0.4,chair=0.6'], ['none', 'none'], ['  ', '']]) {
        page.field('CLASS_RADIUS').value = typed
        assert.equal((await page.save()).values.CLASS_RADIUS, expected)
    }
})
