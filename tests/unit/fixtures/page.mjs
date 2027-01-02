// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs'
import { createRoomCache } from '../../../src/js/roomCache.js'
import { createScanWorker } from '../../../src/js/scanWorker.js'
import { createIndexedDb } from './indexedDb.mjs'
import * as THREE from '../../../src/js/three.js'

// Enough of a browser to run navigation.js on navigation.html with the simulated source.

const HTML = readFileSync(new URL('../../../src/navigation.html', import.meta.url), 'utf8')
const EMPTY_TAGS = ['meta', 'link', 'input', 'br']

const dashed = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

function compound(text) {
    const tag = text.match(/^[\w-]+/)?.[0]
    const checks = [...text.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)].map(([, id, name, attribute, value]) => (element) => {
        if (id) return element.attributes.get('id') === id
        if (name) return element.className.split(/\s+/).includes(name)
        return value === undefined ? element.attributes.has(attribute) : element.attributes.get(attribute) === value
    })
    return (element) => (!tag || element.tag === tag) && checks.every((check) => check(element))
}

/** Whether an element matches a selector of compounds joined by descent, with :not(). */
function matches(element, selector) {
    const parts = selector.trim().match(/(?:\([^)]*\)|[^\s(])+/g)
    const fits = (candidate, part) => {
        const refused = [...part.matchAll(/:not\(([^)]*)\)/g)].map(([, inner]) => inner)
        const plain = part.replace(/:not\([^)]*\)/g, '')
        return !plain.includes(':') && compound(plain)(candidate) && refused.every((inner) => !compound(inner)(candidate))
    }
    if (!fits(element, parts.at(-1))) return false
    let ancestor = element.parentElement
    for (const part of parts.slice(0, -1).reverse()) {
        while (ancestor && !fits(ancestor, part)) ancestor = ancestor.parentElement
        if (!ancestor) return false
        ancestor = ancestor.parentElement
    }
    return true
}

class Element {
    constructor(tag, attributes = []) {
        this.tag = tag
        this.attributes = new Map(attributes)
        this.childNodes = []
        this.parentElement = null
        this.listeners = new Map()
        this.value = ''
        this.checked = false
        this.disabled = false
        this.clientWidth = 800
        this.clientHeight = 600
        this.style = { setProperty() {} }
        this.dataset = new Proxy({}, {
            get: (_, name) => this.attributes.get(`data-${dashed(String(name))}`),
            set: (_, name, value) => Boolean(this.attributes.set(`data-${dashed(name)}`, String(value))),
        })
        this.classList = { toggle() {} }
    }
    get className() { return this.attributes.get('class') ?? '' }
    set className(value) { this.attributes.set('class', value) }
    get hidden() { return this.attributes.has('hidden') }
    set hidden(value) {
        if (value) this.attributes.set('hidden', '')
        else this.attributes.delete('hidden')
    }
    get textContent() { return this.childNodes.map((c) => (typeof c === 'string' ? c : c.textContent)).join('') }
    set textContent(value) { this.childNodes = value === '' ? [] : [value] }
    get descendants() { return this.childNodes.flatMap((c) => (typeof c === 'string' ? [] : [c, ...c.descendants])) }
    append(...nodes) {
        for (const node of nodes) {
            if (typeof node !== 'string') {
                node.remove()
                node.parentElement = this
            }
            this.childNodes.push(node)
        }
    }
    remove() {
        if (this.parentElement) this.parentElement.childNodes = this.parentElement.childNodes.filter((c) => c !== this)
        this.parentElement = null
    }
    replaceChildren(...nodes) {
        this.childNodes = []
        this.append(...nodes)
    }
    setAttribute(name, value) { this.attributes.set(name, value) }
    getAttribute(name) { return this.attributes.get(name) ?? null }
    querySelectorAll(selector) { return this.descendants.filter((e) => matches(e, selector)) }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
    closest(selector) { return matches(this, selector) ? this : this.parentElement?.closest(selector) ?? null }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight } }
    setPointerCapture() {}
    removeEventListener(name, listener) {
        this.listeners.set(name, (this.listeners.get(name) ?? []).filter((l) => l !== listener))
    }
    addEventListener(name, listener) {
        if (!this.listeners.has(name)) this.listeners.set(name, [])
        this.listeners.get(name).push(listener)
    }
    dispatch(name, event = {}) {
        for (const listener of this.listeners.get(name) ?? []) listener({ preventDefault() {}, ...event })
    }
}

function parse(html) {
    const body = new Element('body')
    let at = body
    for (const [, close, tag, rest, text] of html.matchAll(/<(\/?)([\w-]+)((?:[^>"]|"[^"]*")*)>|([^<]+)/g)) {
        if (text !== undefined) {
            if (text.trim()) at.childNodes.push(text)
        } else if (close) {
            at = at.parentElement
        } else {
            const element = new Element(tag, [...rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, name, value = '']) => [name, value]))
            at.append(element)
            if (!EMPTY_TAGS.includes(tag)) at = element
        }
    }
    return body
}

function hidingRules(css) {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, rule], order) => {
        const display = rule.match(/(?:^|[\s;])display:\s*([\w-]+)/)?.[1]
        return display ? selectors.split(',').map((selector) => ({
            selector: selector.trim(),
            display,
            order,
            weight: (selector.match(/#/g)?.length ?? 0) * 100 + (selector.match(/[.[]/g)?.length ?? 0) * 10 + (/(^|\s)[a-z]/.test(selector) ? 1 : 0),
        })) : []
    })
}

const IMAGE_CALLS = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }),
}
const context2d = () => new Proxy({}, {
    get: (target, name) => target[name] ?? (IMAGE_CALLS[name] ? IMAGE_CALLS[name] : () => ({ width: 10, addColorStop() {} })),
    set: (target, name, value) => Boolean(Object.assign(target, { [name]: value })),
})

/** A WebGL 2 context that draws nothing. `uploads` are the arrays given to it. */
export function createFakeGl(canvas) {
    const uploads = []
    const names = []
    const calls = {
        getContextAttributes: () => ({}),
        getExtension: () => null,
        getSupportedExtensions: () => [],
        getError: () => 0,
        getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
        getShaderInfoLog: () => '',
        getProgramInfoLog: () => '',
        getShaderParameter: () => true,
        getProgramParameter: (_, name) => (gl.LINK_STATUS === name || gl.COMPLETION_STATUS_KHR === name ? true : 0),
        checkFramebufferStatus: () => gl.FRAMEBUFFER_COMPLETE,
        bufferData: (_, data) => uploads.push(data),
        bufferSubData: (_, __, data) => uploads.push(data),
        getParameter(name) {
            if (name === gl.VERSION) return 'WebGL 2.0'
            if (name === gl.SHADING_LANGUAGE_VERSION) return 'WebGL GLSL ES 3.00'
            if (name === gl.SCISSOR_BOX || name === gl.VIEWPORT) return [0, 0, 1, 1]
            if (name === gl.ALIASED_POINT_SIZE_RANGE) return [1, 511]
            return name === gl.SAMPLES ? 4 : 4096
        },
    }
    const gl = new Proxy({ canvas, uploads, drawingBufferWidth: 800, drawingBufferHeight: 600 }, {
        get(target, name) {
            if (name in target) return target[name]
            if (name in calls) return calls[name]
            if (typeof name === 'string' && /^[A-Z0-9_]+$/.test(name)) {
                if (!names.includes(name)) names.push(name)
                return names.indexOf(name) + 1
            }
            return () => ({})
        },
    })
    return gl
}

/** The objects without a render hook of their own that three.js draws while `draw` runs, in order. */
export function drawnBy(draw) {
    const { prototype } = THREE.Object3D
    const { onBeforeRender } = prototype
    const drawn = []
    prototype.onBeforeRender = function record() {
        if (this.material) drawn.push(this)
    }
    try {
        draw()
    } finally {
        prototype.onBeforeRender = onBeforeRender
    }
    return drawn
}

/**
 * Open the Navigation page.
 * @param {object} [options]
 * @param {string} [options.query] Page parameters besides `source=mock`.
 * @param {Object<string, string>} [options.stored] Contents of the local storage.
 * @param {'fake'|'none'|'throws'} [options.webgl] What the canvases give for `webgl2`; 'throws' is for the 3D one only.
 * @param {boolean} [options.workerThrows] Whether a Worker cannot be made.
 * @param {IDBFactory} [options.storage] What the page's worker keeps rooms in.
 * @param {boolean} [options.workerMissing] Whether the script of a Worker cannot be loaded.
 * @returns {Promise<object>} `run(ms)` lets time pass with a frame each 16 ms, `get(testId)` finds an element,
 *   `shown(element)` tells whether it is displayed, `requests` are the source's requests, `workers` the workers made
 *   and `debug` the page's navDebug.
 */
export async function openPage({
    query = '', stored = {}, webgl = 'fake', workerThrows = false, workerMissing = false, storage: rooms = createIndexedDb(),
} = {}) {
    const [, css] = HTML.match(/<style>([\s\S]*?)<\/style>/)
    const body = parse(HTML.slice(HTML.indexOf('<body>') + 6, HTML.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, ''))
    const rules = hidingRules(css)
    const frames = []
    const intervals = new Map()
    const workers = []
    const storage = new Map(Object.entries(stored))
    let timeMs = 0

    for (const canvas of body.querySelectorAll('canvas')) {
        let gl = null
        const flat = context2d()
        canvas.getContext = (kind) => {
            if (kind === '2d') return flat
            if (webgl === 'throws' && canvas.dataset.testid === 'navigation-canvas-3d') throw new Error('no context')
            if (webgl !== 'none') gl ??= createFakeGl(canvas)
            return gl
        }
    }

    const document = Object.assign(new Element('document'), {
        documentElement: body,
        hidden: false,
        createElement: (tag) => new Element(tag),
        createElementNS: (_, tag) => new Element(tag),
        getElementById: (id) => body.querySelector(`#${id}`),
        querySelector: (selector) => body.querySelector(selector),
        querySelectorAll: (selector) => body.querySelectorAll(selector),
    })
    Object.defineProperty(document, 'hidden', { value: false, writable: true })
    class PageWorker {
        constructor() {
            if (workerThrows) throw new Error('no worker')
            this.posted = []
            this.handle = createScanWorker((data) => this.onmessage({ data }), {
                openSocket: () => ({ stop() {} }),
                cache: createRoomCache({ storage: () => rooms }),
            })
            workers.push(this)
            if (workerMissing) setImmediate(() => this.onerror({}))
        }
        postMessage(message) {
            this.posted.push(message)
            if (!workerMissing) this.handle(message)
        }
        terminate() { this.terminated = true }
    }
    const location = new URL(`http://127.0.0.1/navigation.html?source=mock${query}`)
    const listeners = new Element('window')
    const window = {
        addEventListener: (name, listener) => listeners.addEventListener(name, listener),
        removeEventListener: (name, listener) => listeners.removeEventListener(name, listener),
        dispatch: (name) => listeners.dispatch(name),
        location, devicePixelRatio: 1, showToast() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    }
    const localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) }
    const globals = {
        window, document, location, localStorage, Worker: PageWorker,
        history: { state: null, replaceState() {} },
        getComputedStyle: () => ({ getPropertyValue: () => '#808080' }),
        requestAnimationFrame: (callback) => frames.push(callback),
        ResizeObserver: class {
            constructor(callback) { this.callback = callback }
            observe(target) { this.callback([{ target }]) }
        },
        OffscreenCanvas: class { getContext() { return context2d() } },
        fetch: async () => { throw new Error('offline') },
        setInterval: (callback, ms) => {
            const id = intervals.size + 1
            intervals.set(id, { callback, ms, nextMs: timeMs + ms })
            return id
        },
        clearInterval: (id) => intervals.delete(id),
    }
    for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

    openPage.count = (openPage.count ?? 0) + 1
    await import(`../../../src/js/navigation.js?page=${openPage.count}`)
    const { navDebug } = window
    const requests = []
    const { request } = navDebug.transport
    navDebug.transport.request = (method, path, sent) => {
        requests.push({ method, path, body: sent })
        return request(method, path, sent)
    }

    function shown(element) {
        for (let e = element; e; e = e.parentElement) {
            const rule = rules.filter(({ selector }) => matches(e, selector)).sort((a, b) => a.weight - b.weight || a.order - b.order).at(-1)
            if (rule ? rule.display === 'none' : e.hidden) return false
        }
        return true
    }

    return {
        debug: navDebug,
        document,
        requests,
        workers,
        shown,
        get: (testId) => body.querySelector(`[data-testid="${testId}"]`),
        async run(ms, { drawing = true } = {}) {
            for (const endMs = timeMs + ms; timeMs < endMs;) {
                timeMs += 16
                for (const timer of intervals.values()) {
                    if (timeMs < timer.nextMs) continue
                    timer.nextMs += timer.ms
                    timer.callback()
                }
                if (drawing) for (const callback of frames.splice(0)) callback(timeMs)
                await new Promise((resolve) => setImmediate(resolve))
            }
        },
        /** Wait for the modules the page loads by itself. */
        async loaded() {
            for (let i = 0; i < 200 && !navDebug.layout3d; i++) await new Promise((resolve) => setTimeout(resolve, 5))
        },
    }
}
