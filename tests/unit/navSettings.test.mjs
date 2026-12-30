// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    curveGainParam, drawnLayers, footprintWidthParam, layerToggles, obstaclePointsKey, OBSTACLE_POINTS_KEY, CLASSED_POINTS_KEY,
    NAV_SETTINGS_KEY, LAYOUTS, DEFAULT_NAV_SETTINGS, normalizeNavSettings, loadNavSettings, saveNavSettings,
} from '../../src/js/navSettings.js'

function memoryStorage(initial = {}) {
    const data = { ...initial }
    return {
        data,
        getItem: (k) => (k in data ? data[k] : null),
        setItem: (k, v) => { data[k] = String(v) },
    }
}

const throwingStorage = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
}

test('defaults when storage is empty', () => {
    assert.equal(NAV_SETTINGS_KEY, 'navigationSettings')
    assert.deepEqual(LAYOUTS, ['split', 'tabs', 'inset', '3d'])
    assert.deepEqual(loadNavSettings(memoryStorage()), DEFAULT_NAV_SETTINGS)
    assert.deepEqual(DEFAULT_NAV_SETTINGS, {
        layout: '3d',
        tab: 'path',
        layers: {
            obstacles: true, plan: true, corridor: false, goal: true, footprint: true, wedge: true,
            scale: true, extent: true, hidden: false, points: false, figures: true, trail: true, pulse: true,
            rings: true, published: false, room: true,
        },
        wedgeFovDeg: 120,
        wedgeRangeM: null,
        footprintWidthM: 0.6,
    })
})

test('a saved layout is kept and an unknown one becomes 3d', () => {
    assert.equal(normalizeNavSettings({ layout: 'grid' }).layout, '3d')
    assert.equal(normalizeNavSettings({ layout: 7 }).layout, '3d')
    assert.equal(normalizeNavSettings('{"layout":"split"}').layout, 'split')
    assert.equal(normalizeNavSettings('{"layout":"tabs"}').layout, 'tabs')
    assert.equal(normalizeNavSettings('{"layout":"inset"}').layout, 'inset')
    assert.equal(normalizeNavSettings('{"layout":"3d"}').layout, '3d')
    assert.deepEqual(normalizeNavSettings('not json'), DEFAULT_NAV_SETTINGS)
    assert.deepEqual(normalizeNavSettings(null), DEFAULT_NAV_SETTINGS)
})

test('missing layers take their defaults', () => {
    const s = normalizeNavSettings({ layers: { corridor: true, plan: 'yes', bogus: true } })
    assert.deepEqual(s.layers, { ...DEFAULT_NAV_SETTINGS.layers, corridor: true })
    assert.deepEqual(normalizeNavSettings({ layers: 3 }).layers, DEFAULT_NAV_SETTINGS.layers)
})

test('numbers outside their range take their defaults', () => {
    const s = normalizeNavSettings({ wedgeFovDeg: -5, wedgeRangeM: 'far', footprintWidthM: 0, tab: 'side' })
    assert.equal(s.wedgeFovDeg, 120)
    assert.equal(s.wedgeRangeM, null)
    assert.equal(s.footprintWidthM, 0.6)
    assert.equal(s.tab, 'path')
    const t = normalizeNavSettings({ wedgeFovDeg: 90, wedgeRangeM: 12.5, footprintWidthM: 0.8, tab: 'map' })
    assert.deepEqual([t.wedgeFovDeg, t.wedgeRangeM, t.footprintWidthM, t.tab], [90, 12.5, 0.8, 'map'])
})

test('a throwing storage gives defaults and saving does not throw', () => {
    assert.deepEqual(loadNavSettings(throwingStorage), DEFAULT_NAV_SETTINGS)
    assert.doesNotThrow(() => saveNavSettings(DEFAULT_NAV_SETTINGS, throwingStorage))
})

test('save then load round trips', () => {
    const storage = memoryStorage()
    const settings = {
        ...DEFAULT_NAV_SETTINGS,
        layout: 'tabs',
        tab: 'map',
        layers: { ...DEFAULT_NAV_SETTINGS.layers, hidden: true, wedge: false },
        wedgeFovDeg: 100,
        wedgeRangeM: 15,
    }
    saveNavSettings(settings, storage)
    assert.ok(NAV_SETTINGS_KEY in storage.data)
    assert.deepEqual(loadNavSettings(storage), settings)
})

test('normalizing does not share the default layers', () => {
    const s = normalizeNavSettings({})
    s.layers.plan = false
    assert.equal(DEFAULT_NAV_SETTINGS.layers.plan, true)
})

test('a footprint width parameter is a positive number of metres', () => {
    assert.equal(footprintWidthParam('0.1'), 0.1)
    assert.equal(footprintWidthParam('1'), 1)
    for (const raw of [null, undefined, '', 'wide', '0', '-0.3', 'Infinity', 'NaN']) assert.equal(footprintWidthParam(raw), null, String(raw))
})

test('a live page with the points layer off takes only the points that carry a class', () => {
    assert.equal(OBSTACLE_POINTS_KEY, 'costmap/obstacles')
    assert.equal(CLASSED_POINTS_KEY, 'costmap/obstacles/dynamic')
    assert.equal(obstaclePointsKey('live', { points: false }), CLASSED_POINTS_KEY)
    assert.equal(obstaclePointsKey('live', { points: true }), OBSTACLE_POINTS_KEY)
})

test('a simulated page takes every obstacle point', () => {
    for (const points of [false, true]) assert.equal(obstaclePointsKey('mock', { points }), OBSTACLE_POINTS_KEY, String(points))
})

test('the page offers eight layer toggles unless every layer is asked for', () => {
    assert.deepEqual(layerToggles(null), ['points', 'wedge', 'figures', 'trail', 'pulse', 'rings', 'published', 'room'])
    assert.deepEqual(layerToggles('some'), ['points', 'wedge', 'figures', 'trail', 'pulse', 'rings', 'published', 'room'])
    assert.deepEqual(layerToggles('all'), Object.keys(DEFAULT_NAV_SETTINGS.layers))
})

test('a layer without a toggle is drawn as by default, whatever was saved', () => {
    const saved = { ...DEFAULT_NAV_SETTINGS.layers, corridor: true, plan: false, extent: false, points: true, figures: false }
    const drawn = drawnLayers(saved, layerToggles(null))
    assert.deepEqual(drawn, { ...DEFAULT_NAV_SETTINGS.layers, points: true, figures: false })
    assert.deepEqual(drawnLayers(saved, layerToggles('all')), saved)
    assert.equal(saved.corridor, true)
})

test('a curve gain parameter is a number of at least 1', () => {
    assert.equal(curveGainParam('1'), 1)
    assert.equal(curveGainParam('2.5'), 2.5)
    for (const raw of [null, undefined, '', 'big', '0.5', '0', '-2', 'Infinity', 'NaN']) assert.equal(curveGainParam(raw), null, String(raw))
})

test('the room is drawn unless it was switched off', () => {
    assert.equal(normalizeNavSettings({ layers: {} }).layers.room, true)
    assert.equal(normalizeNavSettings({ layers: { room: false } }).layers.room, false)
})
