// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createLayout3d } from '../../src/js/layout3d.js'
import { CODECS, NO_CLASS } from '../../src/js/navCodec.js'
import { createNavState, STATE_KEYS } from '../../src/js/navState.js'
import { parsePointCloud2 } from '../../src/js/pointcloud2.js'
import * as THREE from '../../src/js/three.js'
import { REASON_CODE } from '../../src/js/vocabulary.js'
import { createIndexedDb, settled } from './fixtures/indexedDb.mjs'
import { drawnBy, openPage } from './fixtures/page.mjs'

const SCRIPTS = new URL('../../src/js/', import.meta.url)
const DEFAULT_MODULES = [
    'Cdr.js', 'StampBuffer.js', 'driveMode.js', 'frameTree.js', 'goalCheck.js', 'goalRoute.js', 'gridImage.js', 'liveTransport.js',
    'mapGeometry.js', 'mapView.js', 'mockBackground.js', 'mockTransport.js', 'navBackdrop.js', 'navCodec.js', 'navDemoBar.js',
    'navGoal.js', 'navObstacles.js', 'navPanels.js', 'navPlanner.js', 'navReasons.js', 'navScenes.js', 'navSettings.js', 'navState.js',
    'navWorld.js', 'navigation.js', 'operatorStop.js', 'pathView.js', 'plannerMessages.js', 'pointcloud2.js', 'projection.js',
    'reconnectingSocket.js', 'ribbon.js', 'routeLayer.js', 'routeOverlay.js', 'routeStrip.js', 'stamp.js', 'statusWatch.js',
    'three.js', 'topicSource.js', 'vocabulary.js',
]

function modulesOf(name, found = new Set()) {
    if (found.has(name)) return found
    found.add(name)
    if (name === 'three.js') return found
    const imports = /^(?:import|export)\s[^;'"]*?from\s+['"]\.\/([^'"]+)['"]|^import\s+['"]\.\/([^'"]+)['"]/gm
    for (const [, from, bare] of readFileSync(new URL(name, SCRIPTS), 'utf8').matchAll(imports)) modulesOf(from ?? bare, found)
    return found
}

const REQUESTS = [
    'DELETE /api/navigation/goal', 'POST /api/navigation/stop', 'DELETE /api/navigation/stop', 'POST /api/navigation/mode',
]

async function open3d(options = {}) {
    const page = await openPage({ ...options, query: `&layout=3d${options.query ?? ''}` })
    await page.loaded()
    return page
}

/** Runs body with console.error kept quiet. */
async function quietly(body) {
    const { error } = console
    console.error = () => {}
    try {
        return await body()
    } finally {
        console.error = error
    }
}

/** Changes what the page's state reports. */
function report(page, change) {
    const { state } = page.debug
    const { view } = state
    state.view = (displayMs) => {
        const vm = view(displayMs)
        return { ...vm, ...change(vm) }
    }
}

function choose(page, layout) {
    const select = page.get('navigation-select-layout')
    select.value = layout
    select.dispatch('change')
}

function hide(page, hidden) {
    page.document.hidden = hidden
    page.document.dispatch('visibilitychange')
}

/** Makes the worker's answers come a few frames late from now on. */
function delayAnswers(page) {
    const [worker] = page.workers
    const { onmessage } = worker
    const later = (frames, act) => (frames === 0 ? act() : setImmediate(() => later(frames - 1, act)))
    worker.onmessage = (event) => later(3, () => onmessage(event))
}

/** Takes the labels off the scans from now on. */
function removeLabels(page) {
    const [worker] = page.workers
    const { handle } = worker
    worker.handle = (message) => {
        if (message.type === 'message') {
            const { dataView, totalPoints, pointStep, fieldMap } = parsePointCloud2(message.buffer)
            for (let i = 0; i < totalPoints; i++) dataView.setUint16(i * pointStep + fieldMap.vision_class.offset, NO_CLASS, true)
        }
        handle(message)
    }
}

/** Changes the messages of a topic that the simulated source sends while body runs. */
async function changing(key, change, body) {
    const codec = CODECS[key]
    const { encode } = codec
    codec.encode = (message) => encode(change(message))
    try {
        return await body()
    } finally {
        codec.encode = encode
    }
}

const swap = (page) => page.get('navigation-button-swap').dispatch('click')
const root = (page) => page.document.getElementById('navigation-root')

test('the page itself imports none of the modules of the 3D layout', () => {
    assert.deepEqual([...modulesOf('navigation.js')].sort(), DEFAULT_MODULES)
})

test('the 3D view is made when its layout is chosen, and not before', async () => {
    const page = await openPage({ query: '&layout=split' })
    await page.run(500)
    assert.equal(page.debug.layout3d, null)
    assert.equal(page.workers.length, 0)
    choose(page, '3d')
    await page.loaded()
    await page.run(500)
    assert.equal(page.debug.layout3d.working, true)
    assert.equal(page.workers.length, 1)
    assert.equal(page.shown(page.get('navigation-canvas-3d')), true)
})

const savedLayout = (layout) => ({ navigationSettings: JSON.stringify({ layout }) })
const FIRST_LAYOUTS = [
    ['no saved settings', {}, '3d'],
    ['settings saved without a layout', { stored: { navigationSettings: '{"tab":"map"}' } }, '3d'],
    ...['split', 'tabs', 'inset', '3d'].map((layout) => [`${layout} saved`, { stored: savedLayout(layout) }, layout]),
    ...['split', 'tabs', 'inset'].map((layout) => [`${layout} in the address`, { query: `&layout=${layout}` }, layout]),
    ['split saved and 3d in the address', { stored: savedLayout('split'), query: '&layout=3d' }, '3d'],
    ['3d saved and tabs in the address', { stored: savedLayout('3d'), query: '&layout=tabs' }, 'tabs'],
]

for (const [name, options, layout] of FIRST_LAYOUTS) {
    test(`with ${name} the page opens in the ${layout} layout`, async () => {
        const page = await openPage(options)
        if (layout === '3d') await page.loaded()
        await page.run(200)
        assert.equal(root(page).dataset.layout, layout)
        assert.equal(page.get('navigation-select-layout').value, layout)
        assert.equal(page.workers.length, layout === '3d' ? 1 : 0)
        assert.equal(page.shown(page.get('navigation-note-3d')), false)
    })
}

test('with no saved settings and no WebGL 2 the page opens side by side with a note', () => quietly(async () => {
    const page = await openPage({ webgl: 'none' })
    await page.loaded()
    await page.run(200)
    assert.equal(root(page).dataset.layout, 'split')
    assert.equal(page.shown(page.get('navigation-canvas-map')), true)
    assert.match(page.get('navigation-note-3d').textContent, /needs WebGL 2/)
}))

for (const scene of ['room', 'odometry-jump']) {
    test(`without the 3D layout the ${scene} scene starts no worker, shown or hidden`, async () => {
        const page = await openPage({ query: `&layout=split&scene=${scene}` })
        await page.run(4000)
        hide(page, true)
        await page.run(4000, { drawing: false })
        hide(page, false)
        await page.run(500)
        assert.equal(page.debug.layout3d, null)
        assert.equal(page.workers.length, 0)
    })
}

const NOTES = [
    ['navigation-banner-obstructed-3d', () => ({ sensorObstructed: true }), /Sensor obstructed/],
    ['navigation-banner-state-3d', () => ({ plannerState: 'stale' }), /./],
    ['navigation-note-advisory-3d', (vm) => ({ plannerState: 'planning', status: { ...vm.status, advisories: [{ code: REASON_CODE.UNSEEN_AHEAD, value: 1, detail: '' }] } }), /./],
    ['navigation-note-controller-3d', () => ({ controllerState: 'stale', controllerStatus: {} }), /./],
    ['navigation-note-map-3d', () => ({ mapStale: true }), /Map stale/],
    ['navigation-note-scan', () => ({}), /No live scan/, (page) => page.debug.transport.castScans(null)],
    ['navigation-note-camera', () => ({ camera: null }), /No camera/],
    ['navigation-note-pinhole-3d', (vm) => ({ camera: { ...vm.camera, distorted: true } }), /Lens distortion/],
    ['navigation-note-frames-3d', () => ({ missingFrames: [['odom', 'lidar']] }), /No transform from lidar to odom/],
    ['navigation-note-trail', (vm) => ({ grid: { ...vm.grid, header: { ...vm.grid.header, frameId: 'base_footprint' } } }), /odometry/],
    ['navigation-note-room', (vm) => ({ grid: { ...vm.grid, header: { ...vm.grid.header, frameId: 'base_footprint' } } }), /odometry/],
]

for (const [id, change, text, before = () => {}] of NOTES) {
    test(`${id} shows with either view as the main one`, async () => {
        const page = await open3d({ query: '&scene=turning' })
        report(page, () => ({ controllerState: 'absent', controllerStatus: null }))
        await page.run(1500)
        assert.equal(page.shown(page.get(id)), false)
        before(page)
        report(page, change)
        await page.run(1500)
        for (const main of ['scene', 'path', 'scene']) {
            assert.equal(root(page).dataset.main, main)
            const note = page.get(id)
            assert.equal(page.shown(note), true, main)
            assert.match(note.textContent, text)
            swap(page)
            await page.run(100)
        }
    })
}

test('the notes that can show with the 3D layout are the ones listed', async () => {
    const page = await open3d()
    await page.run(200)
    const all = page.document.querySelectorAll('[data-testid]').filter((e) => /^navigation-(note|banner)-/.test(e.dataset.testid))
    for (const note of all) note.hidden = false
    const shown = all.filter(page.shown).map((e) => e.dataset.testid)
    assert.deepEqual(shown.sort(), ['navigation-note-3d', ...NOTES.map(([id]) => id)].sort())
})

const FAILURES = [
    ['the canvas throws', { webgl: 'throws' }, () => {}],
    ['the worker cannot be made', { workerThrows: true }, () => {}],
    ['the worker does not load', { workerMissing: true }, () => {}],
    ['drawing throws', {}, (page) => {
        page.debug.layout3d.nav3d.trail.update = () => { throw new Error('no trail') }
    }],
]

test('after the 3D view failed neither the transforms nor the radius are followed', () => quietly(async () => {
    const page = await open3d({ query: '&scene=robot' })
    await page.run(500)
    const { trail } = page.debug.layout3d.nav3d
    let calls = 0
    trail.update = () => {
        calls++
        throw new Error('no trail')
    }
    await page.run(1000)
    assert.equal(calls, 1)
    const { length } = page.requests
    globalThis.window.dispatch('focus')
    assert.equal(page.requests.length, length)
}))

test('without new grids the poses waiting for the trail stay within bounds', async () => {
    const page = await openPage()
    const { source, transport } = page.debug
    const state = createNavState({ now: source.now })
    let tracks = null
    const { followTransforms } = state
    state.followTransforms = (next) => followTransforms(tracks = next)
    const layout = createLayout3d({
        canvas: page.get('navigation-canvas-3d'), viewpointButtons: [], transport, source, state, quality: null, still: () => true,
        video: null, picture: { stampMs: () => null }, onWorking() {}, onFailed() {}, onGoal() {},
    })
    const viewModel = { grid: { header: { frameId: 'odom' } }, mapStampMs: null, floorZ: 0, module: null, modulePoseMs: null, labels: [] }
    layout.nav3d.draw = () => null
    const extended = []
    layout.nav3d.trail.update = ({ module }) => extended.push(module)
    layout.show()
    const draw = (displayMs, timeMs) => layout.draw(viewModel, displayMs, timeMs, { layers: {} }, {})
    draw(1000, 0)
    for (let i = 1; i <= 3000; i++) {
        tracks.push('odom', 'base_link', 1000 + i, { x: i, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 })
        draw(1000, i)
    }
    extended.length = 0
    draw(4000, 3001)
    assert.ok(extended.length > 1000 && extended.length < 1100, String(extended.length))
})

test('a scan is not shown once scans stop arriving, though the display time stands still', async () => {
    const page = await open3d()
    await page.run(1500)
    assert.equal(page.debug.layout3d.scanShown, true)
    const { layout3d, source } = page.debug
    const { displayStampMs } = layout3d
    const heldMs = displayStampMs(0)
    layout3d.displayStampMs = () => heldMs
    page.debug.transport.castScans(null)
    await page.run(500)
    assert.equal(layout3d.scanShown, true)
    assert.ok(source.now() > 0)
    await page.run(1000)
    assert.equal(layout3d.scanShown, false)
    assert.equal(page.shown(page.get('navigation-note-scan')), true)
})

for (const [name, options, breakIt] of FAILURES) {
    test(`when ${name} the page goes on side by side with working controls`, () => quietly(async () => {
        const page = await open3d({ ...options, query: '&scene=turning' })
        breakIt(page)
        await page.run(1500)
        assert.equal(page.debug.layout3d, null)
        assert.ok(page.workers.every((worker) => worker.terminated))
        assert.equal(root(page).dataset.layout, 'split')
        const note = page.get('navigation-note-3d')
        assert.equal(page.shown(note), true)
        assert.match(note.textContent, /Side by side is shown/)
        assert.equal(page.shown(page.get('navigation-canvas-map')), true)
        assert.ok(page.debug.mapView)

        page.get('navigation-button-clear-goal').dispatch('click')
        await page.run(100)
        page.get('navigation-button-stop').dispatch('click')
        await page.run(500)
        assert.equal(page.shown(page.get('navigation-button-release-stop')), true)
        page.get('navigation-button-release-stop').dispatch('click')
        await page.run(500)
        assert.equal(page.shown(page.get('navigation-button-release-stop')), false)
        const pressed = (mode) => page.document.querySelector(`[data-drive-mode="${mode}"]`).getAttribute('aria-pressed') === 'true'
        const mode = pressed('drive') ? 'preview' : 'drive'
        page.document.querySelector(`[data-drive-mode="${mode}"]`).dispatch('click')
        await page.run(500)
        assert.equal(pressed(mode), true)
        assert.deepEqual(page.requests.filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`), REQUESTS)

        report(page, () => ({ sensorObstructed: true }))
        await page.run(100)
        assert.equal(page.shown(page.get('navigation-banner-obstructed')), true)
    }))
}

test('without WebGL 2 the note says so', () => quietly(async () => {
    const page = await open3d({ webgl: 'none' })
    await page.run(200)
    assert.equal(root(page).dataset.layout, 'split')
    assert.match(page.get('navigation-note-3d').textContent, /needs WebGL 2/)
}))

test('leaving the layout or hiding the page closes the scan stream, and coming back opens it', async () => {
    const page = await open3d()
    await page.run(500)
    const [worker] = page.workers
    const { scanFeed } = page.debug.layout3d
    for (const [change, away, here] of [[choose, 'split', '3d'], [hide, true, false]]) {
        change(page, away)
        assert.equal(scanFeed.shown, false)
        assert.equal(worker.posted.at(-1).type, 'close')
        const sent = worker.posted.length
        await page.run(500, { drawing: !page.document.hidden })
        assert.equal(worker.posted.length, sent)
        change(page, here)
        await page.run(500)
        assert.equal(scanFeed.shown, true)
        assert.ok(worker.posted.slice(sent).some((m) => m.type === 'message'))
    }
    assert.equal(page.workers.length, 1)
})

const ABSENCES = [
    ['another layout shows', (page) => choose(page, 'split'), (page) => choose(page, '3d')],
    ['the page is hidden', (page) => hide(page, true), (page) => hide(page, false)],
]

for (const [name, leave, back] of ABSENCES) {
    test(`people who go while ${name} are not there on the return`, async () => {
        const page = await open3d({ query: '&scene=pair' })
        await page.run(1500)
        const { layout3d } = page.debug
        assert.equal(layout3d.overImage.count, 2)
        leave(page)
        removeLabels(page)
        await page.run(3000, { drawing: !page.document.hidden })
        back(page)
        for (let ms = 0; ms < 1500; ms += 100) {
            await page.run(100)
            assert.equal(layout3d.overImage?.count ?? 0, 0, `${ms}`)
        }
        assert.equal(layout3d.scanShown, true)
    })

    test(`people who stay while ${name} are there on the return, however short`, async () => {
        const page = await open3d({ query: '&scene=pair' })
        await page.run(1500)
        delayAnswers(page)
        leave(page)
        await page.run(32, { drawing: !page.document.hidden })
        back(page)
        await page.run(16)
        assert.equal(page.debug.layout3d.overImage, null)
        await page.run(1000)
        assert.equal(root(page).dataset.layout, '3d')
        assert.equal(page.debug.layout3d.overImage.count, 2)
    })
}

test('a change of frame and back between two drawn frames keeps the 3D view', async () => {
    const page = await open3d({ query: '&scene=pair' })
    await page.run(1500)
    delayAnswers(page)
    const { quality } = page.debug.layout3d
    const { frame } = quality
    let frameId = null
    report(page, ({ grid }) => (frameId && grid ? { grid: { ...grid, header: { ...grid.header, frameId } } } : {}))
    quality.frame = () => false
    await page.run(16)
    frameId = 'map'
    await page.run(16)
    frameId = null
    await page.run(16)
    quality.frame = frame
    await page.run(1000)
    assert.equal(root(page).dataset.layout, '3d')
    assert.equal(page.debug.layout3d.overImage.count, 2)
})

for (const [name, leave, back] of ABSENCES) {
    test(`the trail goes on while ${name}`, async () => {
        const page = await open3d({ query: '&scene=robot' })
        await page.run(3000)
        const { trail } = page.debug.layout3d.nav3d
        const before = trail.count
        const start = [...trail.positions.slice(0, 2)]
        leave(page)
        await page.run(4000, { drawing: !page.document.hidden })
        back(page)
        await page.run(1500)
        assert.ok(trail.count > before + 1 / 0.06, `${before} to ${trail.count}`)
        assert.deepEqual([...trail.positions.slice(0, 2)], start)
        for (let i = 1; i < trail.count; i++) {
            const [ax, ay, , bx, by] = trail.positions.slice(i * 3 - 3)
            assert.ok(Math.hypot(ax - bx, ay - by) < 0.2)
        }
    })
}

test('the clock of the video gets the stamps of the scans, until the layout is left', async () => {
    const page = await openPage({ query: '&layout=split' })
    const { source, transport } = page.debug
    const state = createNavState({ now: source.now })
    for (const key of STATE_KEYS) source.subscribe(key, (bytes) => state.ingest(key, bytes))
    const canvas = page.get('navigation-canvas-3d')
    const observed = []
    const forgotten = []
    const layout = createLayout3d({
        canvas, viewpointButtons: [], transport, source, state, quality: null, still: () => true,
        video: { observe: (topic, stampMs) => observed.push([topic, stampMs]), forget: (topic) => forgotten.push(topic), displayStampMs: () => null },
        picture: { stampMs: () => null },
        onWorking() {}, onFailed() {}, onGoal() {},
    })
    layout.show()
    await page.run(500)
    assert.ok(observed.length > 1)
    assert.ok(observed.every(([topic, stampMs]) => topic === 'fusion/lidar' && stampMs > 0))
    assert.deepEqual(forgotten, [])
    layout.hide()
    assert.deepEqual(forgotten, ['fusion/lidar'])
})

const lastSetting = (page, name) => page.workers[0].posted.filter((m) => m.type === 'settings' && name in m).at(-1)?.[name]

for (const [name, reply, metres] of [
    ['a setting', { status: 200, body: { CLASS_RADIUS: 'person=0.4' } }, 0.4],
    ['a list of words', { status: 200, body: { CLASS_RADIUS: ['person=0.7,', 'chair', '=', '1'] } }, 0.7],
    ['none', { status: 200, body: { CLASS_RADIUS: 'none' } }, null],
    ['no person', { status: 200, body: { CLASS_RADIUS: 'chair=0.4' } }, null],
    ['a number', { status: 200, body: { CLASS_RADIUS: 4 } }, 0.5],
    ['no such setting', { status: 200, body: {} }, 0.5],
    ['a refusal', { status: 403, body: { CLASS_RADIUS: 'none' } }, 0.5],
    ['no reply', { status: 0, body: null }, 0.5],
]) {
    test(`the radius is read again when the page gets the focus: ${name}`, async () => {
        const page = await open3d({ query: '&scene=pair' })
        page.debug.transport.request = async (method, path) => {
            assert.equal(`${method} ${path}`, 'GET /api/config/fusion')
            return reply
        }
        await page.run(300)
        assert.equal(lastSetting(page, 'radius'), 0.5)
        globalThis.window.dispatch('focus')
        await page.run(300)
        assert.equal(lastSetting(page, 'radius'), metres)
        assert.equal(page.debug.layout3d.overImage.count, 2)
    })
}

test('an answer that comes after the answer to a later reading of the radius is dropped', async () => {
    const page = await open3d({ query: '&scene=pair' })
    await page.run(300)
    const answers = []
    page.debug.transport.request = () => new Promise((resolve) => answers.push((text) => resolve({ status: 200, body: { CLASS_RADIUS: text } })))
    globalThis.window.dispatch('focus')
    globalThis.window.dispatch('focus')
    assert.equal(answers.length, 2)
    answers[1]('person=0.4')
    await page.run(100)
    answers[0]('person=0.9')
    await page.run(300)
    assert.equal(lastSetting(page, 'radius'), 0.4)
})

test('the radius is read as the 3D view opens and never by the other layouts', async () => {
    const reads = (page) => page.requests.filter(({ path }) => path === '/api/config/fusion').length
    const page = await openPage({ query: '&layout=split&scene=pair' })
    await page.run(300)
    globalThis.window.dispatch('focus')
    await page.run(100)
    assert.equal(reads(page), 0)
    choose(page, '3d')
    await page.loaded()
    assert.equal(reads(page), 1)
})

test('the label radius is shown by default and the published labels are not, and both have a toggle', async () => {
    const page = await open3d({ query: '&scene=pair' })
    await page.run(500)
    const ring = () => page.debug.layout3d.overImage.object.children[0].children[2].children[0].visible
    assert.equal(ring(), true)
    assert.equal(lastSetting(page, 'labelsAsPublished'), false)
    assert.equal(lastSetting(page, 'personClass'), 0)
    const set = async (name, checked) => {
        const toggle = page.get(`navigation-toggle-${name}`)
        assert.equal(page.shown(toggle.closest('label')), true)
        assert.equal(toggle.checked, !checked)
        toggle.checked = checked
        toggle.dispatch('change')
        await page.run(300)
    }
    await set('rings', false)
    assert.equal(ring(), false)
    await set('rings', true)
    await set('published', true)
    assert.equal(lastSetting(page, 'labelsAsPublished'), true)
    assert.equal(ring(), false)
    assert.equal(page.debug.layout3d.overImage.count, 2)
})

test('over the camera people are drawn first, then the path, then the rings', async () => {
    const page = await open3d({ query: '&scene=pair' })
    const canvas = page.get('navigation-canvas-route')
    await page.run(1500)
    const { object } = page.debug.layout3d.overImage
    const renderer = new THREE.WebGLRenderer({ canvas, context: canvas.getContext('webgl2') })
    const drawn = drawnBy(() => renderer.render(object.parent, new THREE.Camera())).map(({ material }) => (
        ['opacity', 'routeLength', 'reach'].find((name) => name in material.uniforms)
    ))
    assert.deepEqual(drawn, ['opacity', 'opacity', 'routeLength', 'reach', 'reach'])
})

test('the page never calls the label radius a safety distance or a clearance', () => {
    const html = readFileSync(new URL('../navigation.html', SCRIPTS), 'utf8')
    assert.match(html, /Label radius/)
    assert.doesNotMatch(html, /safety|clearance|keep-out/i)
})

/** The worker's messages of a type from now on. */
function answers(page, type) {
    const [worker] = page.workers
    const { onmessage } = worker
    const found = []
    worker.onmessage = (event) => {
        if (event.data.type === type) found.push(event.data)
        onmessage(event)
    }
    return found
}

const roomCount = (page) => page.debug.layout3d.nav3d.roomCount
const postedOf = (page, type) => page.workers[0].posted.filter((m) => m.type === type)

test('the room is read by the 3D view and by nothing else', () => {
    const importers = (name) => readdirSync(SCRIPTS).filter((file) => file.endsWith('.js') && readFileSync(new URL(file, SCRIPTS), 'utf8').includes(`./${name}'`)).sort()
    assert.deepEqual(importers('roomMap.js'), ['roomCache.js', 'roomLayer.js', 'scanWorker.js'])
    assert.deepEqual(importers('roomCache.js'), ['scanWorker.js'])
    assert.deepEqual(importers('roomLayer.js'), ['nav3d.js'])
    const readers = readdirSync(SCRIPTS).filter((file) => file.endsWith('.js') && /roomCount|onRoom\b/.test(readFileSync(new URL(file, SCRIPTS), 'utf8'))).sort()
    assert.deepEqual(readers, ['layout3d.js', 'nav3d.js', 'scanFeed.js'])
})

test('the room fills in, in the colours of the camera, with one picture a scan at most', async () => {
    const page = await open3d({ query: '&scene=room' })
    const runs = answers(page, 'room')
    await page.run(1500)
    const early = roomCount(page)
    assert.ok(early > 1000, `${early}`)
    await page.run(2000)
    assert.ok(roomCount(page) > early)
    assert.equal(roomCount(page), runs.at(-1).total)
    assert.ok(runs.some(({ colors }) => colors[0] === 200))
    const pictures = postedOf(page, 'frame')
    assert.ok(pictures.length > 20 && pictures.length <= postedOf(page, 'message').length + 1, `${pictures.length}`)
})

for (const [name, leave, back] of ABSENCES) {
    test(`the room is kept while ${name}, though the robot drives on`, async () => {
        const page = await open3d({ query: '&scene=robot' })
        await page.run(2500)
        const cleared = answers(page, 'roomCleared')
        const before = roomCount(page)
        assert.ok(before > 1000)
        const { posted } = page.workers[0]
        const sent = posted.length
        leave(page)
        await page.run(4000, { drawing: !page.document.hidden })
        assert.equal(roomCount(page), before)
        const told = page.document.hidden ? ['hidden', 'close'] : ['close']
        assert.deepEqual(posted.slice(sent, sent + told.length).map(({ type }) => type), told)
        const others = posted.slice(sent + told.length)
        assert.deepEqual([...new Set(others.map(({ type }) => type))], ['view'])
        const xs = others.flatMap(({ poses }) => poses.map(({ p }) => p[0]))
        assert.ok(xs.at(-1) - xs[0] > 3, `${xs[0]} to ${xs.at(-1)}`)
        assert.ok(xs.every((x, i) => i === 0 || Math.abs(x - xs[i - 1]) < 1))
        back(page)
        await page.run(1000)
        assert.deepEqual(cleared, [])
        assert.ok(roomCount(page) > before)
    })

    test(`a jump of the odometry while ${name} clears the room`, async () => {
        const page = await open3d({ query: '&scene=odometry-jump' })
        await page.run(5500)
        const cleared = answers(page, 'roomCleared')
        assert.ok(roomCount(page) > 1000)
        leave(page)
        await page.run(2500, { drawing: !page.document.hidden })
        assert.deepEqual(cleared.map(({ reason }) => reason), ['poseJump'])
        assert.equal(roomCount(page), 0)
        back(page)
        await page.run(1000)
        assert.equal(cleared.length, 1)
    })
}

for (const [name, leave, back] of ABSENCES) {
    test(`another frame of the map while ${name} clears the room, once`, async () => {
        const page = await open3d({ query: '&scene=robot' })
        await page.run(1500)
        const cleared = answers(page, 'roomCleared')
        const reasons = () => cleared.map(({ reason }) => reason)
        const away = (ms) => page.run(ms, { drawing: !page.document.hidden })
        leave(page)
        const inMap = (grid) => ({ ...grid, header: { ...grid.header, frameId: 'map' } })
        await changing('costmap/costmap', inMap, () => away(500))
        assert.deepEqual(reasons(), ['frame'])
        assert.equal(roomCount(page), 0)
        back(page)
        await page.run(1500)
        assert.ok(roomCount(page) > 1000)
        leave(page)
        await away(500)
        assert.deepEqual(reasons(), ['frame'])
        assert.ok(roomCount(page) > 1000)
    })
}

for (const [name, leave] of ABSENCES) {
    test(`a map that starts again while ${name} clears the room`, async () => {
        const page = await open3d({ query: '&scene=robot' })
        const begun = (sec) => (status) => ({ ...status, mapStamp: { sec, nanosec: 0 } })
        await changing('costmap/status', begun(1), () => page.run(1500))
        const cleared = answers(page, 'roomCleared')
        assert.ok(roomCount(page) > 1000)
        leave(page)
        await changing('costmap/status', begun(2), () => page.run(500, { drawing: !page.document.hidden }))
        assert.deepEqual(cleared.map(({ reason }) => reason), ['mapStamp'])
        assert.equal(roomCount(page), 0)
    })

    test(`another frame of the map and back while ${name} clears the room, without transforms`, async () => {
        const page = await openPage({ query: '&scene=robot' })
        const { source } = page.debug
        const { subscribe } = source
        let hasTransforms = true
        source.subscribe = (key, onBytes) => subscribe(key, (bytes) => {
            if (key !== 'tf' || hasTransforms) onBytes(bytes)
        })
        choose(page, '3d')
        await page.loaded()
        await page.run(1500)
        const cleared = answers(page, 'roomCleared')
        assert.ok(roomCount(page) > 1000)
        leave(page)
        hasTransforms = false
        const inBase = (grid) => ({ ...grid, header: { ...grid.header, frameId: 'base_footprint' } })
        const away = () => page.run(300, { drawing: !page.document.hidden })
        await changing('costmap/costmap', inBase, away)
        await away()
        assert.ok(cleared.some(({ reason }) => reason === 'frame'))
        assert.equal(roomCount(page), 0)
    })
}

test('a map that starts again clears the room', async () => {
    const page = await open3d({ query: '&scene=room' })
    let mapStampMs = 1000
    report(page, () => ({ mapStampMs }))
    await page.run(1500)
    const cleared = answers(page, 'roomCleared')
    assert.ok(roomCount(page) > 1000)
    mapStampMs = null
    await page.run(200)
    assert.deepEqual(cleared, [])
    mapStampMs = 2000
    await page.run(32)
    assert.deepEqual(cleared.map(({ reason }) => reason), ['mapStamp'])
    assert.equal(roomCount(page), 0)
})

test('a restart of the simulated data clears the room', async () => {
    const page = await open3d({ query: '&scene=room' })
    await page.run(1500)
    const cleared = answers(page, 'roomCleared')
    assert.ok(roomCount(page) > 1000)
    page.debug.transport.controls.restart()
    assert.deepEqual(cleared.map(({ reason }) => reason), ['button'])
    assert.equal(roomCount(page), 0)
})

test('a picture goes out before the view of the same frame, with the camera matrix of its size', async () => {
    const page = await open3d({ query: '&scene=room' })
    await page.run(500)
    const { posted } = page.workers[0]
    let pictures = 0
    for (let i = 0; i < 60; i++) {
        const sent = posted.length
        await page.run(16)
        const drawn = posted.slice(sent).filter(({ type }) => type === 'frame' || type === 'view')
        if (drawn.length === 1) continue
        pictures++
        assert.deepEqual(drawn.map(({ type }) => type), ['frame', 'view'])
        const [{ width, height, calibration }] = drawn
        assert.deepEqual([width, height], [480, 270])
        assert.deepEqual(calibration.k, { fx: 250, fy: 250, cx: 240, cy: 135 })
    }
    assert.ok(pictures > 5, `${pictures}`)
})

test('no picture goes out once the place of the camera is more than 100 ms old', async () => {
    const page = await openPage({ query: '&layout=split&scene=room' })
    const { state } = page.debug
    const { followTransforms } = state
    let newestMs = 0
    let waiting = null
    state.followTransforms = (tracks) => {
        const { push } = tracks
        tracks.push = (...sample) => {
            if (waiting) waiting.push(sample)
            else {
                newestMs = Math.max(newestMs, sample[2])
                push(...sample)
            }
        }
        tracks.release = () => waiting.splice(0).forEach((sample) => push(...sample))
        page.tracks = tracks
        followTransforms(tracks)
    }
    choose(page, '3d')
    await page.loaded()
    await page.run(1500)
    const pictures = () => postedOf(page, 'frame').map(({ stampMs }) => stampMs)
    const scans = () => postedOf(page, 'message').length
    const [before, scansBefore] = [pictures().length, scans()]
    waiting = []
    await page.run(700)
    assert.ok(scans() >= scansBefore + 6)
    assert.ok(pictures().slice(before).every((ms) => ms - newestMs <= 100), `${pictures().slice(before).map((ms) => ms - newestMs)}`)
    const during = pictures().length
    page.tracks.release()
    waiting = null
    await page.run(700)
    assert.ok(pictures().length >= during + 5)
})

test('Clear room empties the room, which fills in again', async () => {
    const page = await open3d({ query: '&scene=room' })
    await page.run(1500)
    const cleared = answers(page, 'roomCleared')
    const before = roomCount(page)
    page.get('navigation-button-clear-room').dispatch('click')
    assert.deepEqual(cleared.map(({ reason }) => reason), ['button'])
    assert.equal(roomCount(page), 0)
    await page.run(1500)
    assert.ok(roomCount(page) > before / 2)
})

test('the room switched off is kept, not drawn, and reads no picture', async () => {
    const page = await open3d({ query: '&scene=room' })
    await page.run(1500)
    const before = roomCount(page)
    const pictures = postedOf(page, 'frame').length
    const toggle = page.get('navigation-toggle-room')
    toggle.checked = false
    toggle.dispatch('change')
    await page.run(1000)
    assert.equal(lastSetting(page, 'room'), false)
    assert.equal(roomCount(page), before)
    assert.equal(postedOf(page, 'frame').length, pictures)
})

test('there is no room without odometry, and its controls say so', async () => {
    const page = await open3d({ query: '&scene=crossing' })
    const runs = answers(page, 'room')
    await page.run(2000)
    assert.equal(postedOf(page, 'frame').length, 0)
    assert.deepEqual([runs.length, roomCount(page)], [0, 0])
    assert.equal(page.get('navigation-toggle-room').disabled, true)
    assert.equal(page.get('navigation-button-clear-room').disabled, true)
    assert.equal(page.shown(page.get('navigation-note-room')), true)
})

test('the controls of the room show with the 3D layout only', async () => {
    const page = await open3d({ query: '&scene=room' })
    await page.run(300)
    const controls = ['navigation-toggle-room', 'navigation-button-clear-room'].map(page.get)
    assert.ok(controls.every((control) => page.shown(control) && !control.disabled))
    choose(page, 'split')
    await page.run(100)
    assert.ok(controls.every((control) => !page.shown(control)))
})

/** The points of the room each of two visits to a page shows: as the first is hidden, and 700 ms into the second. */
async function reloaded({ between = () => {}, query = '&scene=room' } = {}) {
    const storage = createIndexedDb()
    const first = await open3d({ query: '&scene=room', storage })
    await first.run(4000)
    const before = roomCount(first)
    await between(first, storage)
    hide(first, true)
    await first.run(100, { drawing: false })
    const second = await open3d({ query, storage })
    await second.run(700)
    return { before, after: roomCount(second), storage }
}

test('a page that is loaded again shows the room it had', async () => {
    const { before, after } = await reloaded()
    assert.ok(before > 1000)
    assert.ok(after >= before, `${before} and then ${after}`)
})

test('a page that is loaded again after Clear room shows only what it sees now', async () => {
    const { before, after } = await reloaded({ between: (page) => page.get('navigation-button-clear-room').dispatch('click') })
    assert.ok(after < before * 0.9, `${before} and then ${after}`)
})

test('the room of a page hidden in another layout is saved', async () => {
    const { before, after } = await reloaded({ between: (page) => choose(page, 'split') })
    assert.ok(after >= before, `${before} and then ${after}`)
})

test('without storage the room of the page fills in as ever', async () => {
    const { warn } = console
    console.warn = () => {}
    try {
        const page = await open3d({ query: '&scene=room', storage: Object.assign(createIndexedDb(), { fault: 'refused' }) })
        await page.run(1500)
        assert.ok(roomCount(page) > 1000)
    } finally {
        console.warn = warn
    }
})

test('the room is saved as the page is about to be left, and not once more as it goes', async () => {
    const storage = createIndexedDb()
    const page = await open3d({ query: '&scene=room', storage })
    await page.run(2000)
    globalThis.window.dispatch('beforeunload')
    assert.equal(storage.writes, 0)
    await settled()
    assert.equal(storage.writes, 1)
    hide(page, true)
    await page.run(100, { drawing: false })
    assert.equal(storage.writes, 1)
    assert.equal([...storage.kept.get('rooms').values()][0].positions.length, roomCount(page) * 3)
})
