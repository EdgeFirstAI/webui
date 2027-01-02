// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

import { classRadiusError } from '../../src/js/classRadius.js'

const html = readFileSync(new URL('../../src/config/fusion.html', import.meta.url), 'utf8')
const { accepted, refused } = JSON.parse(readFileSync(new URL('./fixtures/classRadius.json', import.meta.url), 'utf8'))
const settled = () => new Promise((resolve) => setImmediate(resolve))
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]

class ClassList extends Set {
    toggle(name, on) {
        if (on) this.add(name)
        else this.delete(name)
    }
}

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
            textContent: '',
            classList: new ClassList(),
            focus() {},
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
    const window = { addEventListener() {}, showToast() {}, classRadiusError }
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
            const before = saved.length
            elements.get('saveConfig').listeners.click()
            await settled()
            return saved[before]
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

test('a refused class radius is not saved and its reason is shown until it is corrected', async () => {
    const page = await openPage({ RUST_LOG: 'info' })
    const input = page.field('CLASS_RADIUS')
    for (const [text, reason] of refused.filter(([t]) => t === t.trim())) {
        input.value = text
        assert.equal(await page.save(), undefined, text)
        assert.equal(page.field('CLASS_RADIUS-error').textContent, reason)
        assert.ok(page.field('CLASS_RADIUS-group').classList.has('invalid'))
        assert.equal(page.field('late-fusion-vision').open, true)
    }
    input.value = 'person=0.5'
    input.listeners.input()
    assert.equal(page.field('CLASS_RADIUS-error').textContent, '')
    assert.ok(!page.field('CLASS_RADIUS-group').classList.has('invalid'))
    assert.equal((await page.save()).values.CLASS_RADIUS, 'person=0.5')
})

test('every accepted class radius is saved', async () => {
    const page = await openPage({})
    for (const text of accepted) {
        page.field('CLASS_RADIUS').value = text
        assert.equal((await page.save())?.values.CLASS_RADIUS, text.trim())
    }
})

test('a stored class radius that is refused is shown with its reason when the page opens', async () => {
    const page = await openPage({ CLASS_RADIUS: '0.5' })
    assert.match(page.field('CLASS_RADIUS-error').textContent, /has no label/)
    assert.ok(page.field('CLASS_RADIUS-group').classList.has('invalid'))
    assert.equal(page.field('late-fusion-vision').open, true)
    assert.ok(!(await openPage({ CLASS_RADIUS: 'none' })).field('late-fusion-vision').open)
})

const themeCss = readFileSync(new URL('../../src/css/theme.css', import.meta.url), 'utf8')
const pageCss = html.match(/<style>([\s\S]*?)<\/style>/)[1]
const DARK_QUERY = '(prefers-color-scheme: dark)'

/** The style rules of a sheet in order, each with its selector, declarations and media query. */
function styleRules(css, media = '') {
    const rules = []
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, selector, body] of text.matchAll(/([^{}]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
        if (selector.trim().startsWith('@media')) rules.push(...styleRules(body, selector.trim().slice(6).trim()))
        else rules.push({ selector: selector.trim(), body, media })
    }
    return rules
}

/** The last value of a property among the rules with one of the selectors, with its variables replaced. */
function themedValue(css, selectors, property, theme) {
    const root = { light: [':root'], dark: [':root', '[data-theme="dark"]'], 'auto dark': [':root', '[data-theme="auto"]'] }[theme]
    const applies = (rule) => rule.media === '' || (theme === 'auto dark' && rule.media === DARK_QUERY)
    const wanted = [...selectors, ...selectors.flatMap((s) => root.slice(1).map((r) => `${r} ${s}`))]
    let value
    for (const rule of styleRules(css).filter((r) => applies(r) && wanted.includes(r.selector))) {
        value = rule.body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+)`))?.[1].trim() ?? value
    }
    return value?.replace(/var\((--[\w-]+)\)/g, (_, name) => themedValue(themeCss, root, name, theme))
}

function luminance(hex) {
    const [r, g, b] = hex.match(/[0-9a-f]{2}/gi).map((h) => parseInt(h, 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
    return (high + 0.05) / (low + 0.05)
}

for (const theme of ['light', 'dark', 'auto dark']) {
    test(`the reason for a refused class radius has a contrast of at least 4.5 in the ${theme} theme`, () => {
        const text = themedValue(pageCss, ['.field-error'], 'color', theme)
        const background = themedValue(pageCss, ['details.config-section'], 'background', theme)
        assert.match(text, /^#[0-9a-f]{6}$/i)
        assert.match(background, /^#[0-9a-f]{6}$/i)
        const ratio = contrast(text, background)
        assert.ok(ratio >= 4.5, `${text} on ${background} is ${ratio.toFixed(2)}:1`)
    })
}
