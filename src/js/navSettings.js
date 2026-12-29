// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** Storage key of the saved Navigation page settings. */
export const NAV_SETTINGS_KEY = 'navigationSettings'

/** Page layouts: map beside the path view, one view per tab, the map inset in the path view, or the 3D view. */
export const LAYOUTS = ['split', 'tabs', 'inset', '3d']

const TABS = ['path', 'map']

/**
 * Default settings. `wedgeRangeM: null` means as far as the grid corner farthest from the module; angles in degrees, lengths in metres.
 */
export const DEFAULT_NAV_SETTINGS = Object.freeze({
    layout: 'split',
    tab: 'path',
    layers: Object.freeze({
        obstacles: true,
        plan: true,
        corridor: false,
        goal: true,
        footprint: true,
        wedge: true,
        scale: true,
        extent: true,
        hidden: false,
        points: false,
        figures: true,
        trail: true,
        pulse: true,
        rings: true,
        published: false,
        room: true,
    }),
    wedgeFovDeg: 120,
    wedgeRangeM: null,
    footprintWidthM: 0.6,
})

const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

function parse(raw) {
    if (typeof raw !== 'string') return raw
    try {
        return JSON.parse(raw)
    } catch {
        return null
    }
}

/**
 * Settings from a saved value, each field falling back to its default when missing or invalid.
 * @param {string|object|null} raw JSON text or an object.
 * @returns {{layout: string, tab: string, layers: Object<string, boolean>, wedgeFovDeg: number,
 *   wedgeRangeM: (number|null), footprintWidthM: number}} A new object.
 */
export function normalizeNavSettings(raw) {
    const value = parse(raw)
    const s = value && typeof value === 'object' ? value : {}
    const d = DEFAULT_NAV_SETTINGS
    const savedLayers = s.layers && typeof s.layers === 'object' ? s.layers : {}
    const layers = {}
    for (const [name, on] of Object.entries(d.layers)) {
        layers[name] = typeof savedLayers[name] === 'boolean' ? savedLayers[name] : on
    }
    return {
        layout: LAYOUTS.includes(s.layout) ? s.layout : d.layout,
        tab: TABS.includes(s.tab) ? s.tab : d.tab,
        layers,
        wedgeFovDeg: positive(s.wedgeFovDeg) && s.wedgeFovDeg <= 360 ? s.wedgeFovDeg : d.wedgeFovDeg,
        wedgeRangeM: positive(s.wedgeRangeM) ? s.wedgeRangeM : d.wedgeRangeM,
        footprintWidthM: positive(s.footprintWidthM) ? s.footprintWidthM : d.footprintWidthM,
    }
}

/**
 * Footprint width given as a page parameter.
 * @param {string|null|undefined} raw The parameter's text.
 * @returns {number|null} Metres; null unless raw is a positive finite number.
 */
export function footprintWidthParam(raw) {
    const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
    return positive(value) ? value : null
}

/**
 * A curve gain given as a URL parameter.
 * @param {string|null|undefined} raw The parameter's text.
 * @returns {number|null} null unless raw is a finite number of at least 1.
 */
export function curveGainParam(raw) {
    const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
    return Number.isFinite(value) && value >= 1 ? value : null
}

const TOGGLE_LAYERS = Object.freeze(['points', 'wedge', 'figures', 'trail', 'pulse', 'rings', 'published', 'room'])

/**
 * The layers a page offers a toggle for.
 * @param {string|null|undefined} raw The `layers` URL parameter's text.
 * @returns {string[]} Every layer for 'all', otherwise points, wedge, figures, trail, pulse, rings, published and room.
 */
export function layerToggles(raw) {
    return raw === 'all' ? Object.keys(DEFAULT_NAV_SETTINGS.layers) : [...TOGGLE_LAYERS]
}

/**
 * The layers a page draws.
 * @param {Object<string, boolean>} layers The layer settings.
 * @param {string[]} toggles A layerToggles result.
 * @returns {Object<string, boolean>} A new object: the setting of each layer with a toggle, the default of every
 *   other layer.
 */
export function drawnLayers(layers, toggles) {
    const out = {}
    for (const [name, on] of Object.entries(DEFAULT_NAV_SETTINGS.layers)) out[name] = toggles.includes(name) ? layers[name] : on
    return out
}

/** Key of every obstacle point. */
export const OBSTACLE_POINTS_KEY = 'costmap/obstacles'
/** Key of the obstacle points that carry a class, in the same layout. */
export const CLASSED_POINTS_KEY = 'costmap/obstacles/dynamic'

/**
 * The key a page takes its obstacle points from.
 * @param {string} kind The transport's kind.
 * @param {{points: boolean}} layers The layer settings.
 * @returns {string} CLASSED_POINTS_KEY on a live transport with the points layer off, otherwise
 *   OBSTACLE_POINTS_KEY.
 */
export function obstaclePointsKey(kind, layers) {
    return kind === 'live' && !layers.points ? CLASSED_POINTS_KEY : OBSTACLE_POINTS_KEY
}

/**
 * The settings saved in `storage`, or the defaults.
 * @param {Storage} [storage] Defaults to localStorage.
 */
export function loadNavSettings(storage) {
    try {
        return normalizeNavSettings((storage ?? globalThis.localStorage).getItem(NAV_SETTINGS_KEY))
    } catch {
        return normalizeNavSettings(null)
    }
}

/**
 * Save settings to `storage`; unavailable storage keeps them for this page only.
 * @param {object} settings
 * @param {Storage} [storage] Defaults to localStorage.
 */
export function saveNavSettings(settings, storage) {
    try {
        (storage ?? globalThis.localStorage).setItem(NAV_SETTINGS_KEY, JSON.stringify(normalizeNavSettings(settings)))
    } catch { /* storage unavailable */ }
}
