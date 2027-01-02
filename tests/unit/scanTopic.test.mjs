// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { SCAN_TOPICS, createScanTopicWatch, scanUrl } from '../../src/js/scanTopic.js'

const reply = (topics) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ refresh_ms: 10000, topics }) })
const seen = { available: true, last_seen_ms: 5 }
const gone = { available: false, last_seen_ms: 60000 }

function make({ replies, services = null }) {
    const chosen = []
    const timers = []
    const asked = []
    const watch = createScanTopicWatch({
        fetchStatus: async (url) => {
            asked.push(url)
            return replies.length > 1 ? replies.shift() : replies[0]
        },
        serviceStatuses: () => services,
        onTopic: (topic) => chosen.push(topic),
        now: () => asked.length * 5000,
        setTimer: (fn) => timers.push(fn),
        clearTimer: (id) => { timers[id - 1] = null },
    })
    const turn = async () => {
        const fn = timers.at(-1)
        fn?.()
        await new Promise((resolve) => setImmediate(resolve))
    }
    return { watch, chosen, asked, timers, turn }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

test('the address is absolute and asks for packed scans', () => {
    assert.equal(scanUrl('fusion/lidar', { protocol: 'https:', host: 'maivin.local' }), 'wss://maivin.local/api/rt/fusion/lidar/?format=packed')
    assert.equal(scanUrl('lidar/points', { protocol: 'http:', host: '127.0.0.1:8000' }), 'ws://127.0.0.1:8000/api/rt/lidar/points/?format=packed')
})

test('no other file asks for packed scans', () => {
    const folder = new URL('../../src/', import.meta.url)
    const asking = readdirSync(folder, { recursive: true })
        .filter((name) => /\.(js|html)$/.test(name) && readFileSync(new URL(name, folder), 'utf8').includes('format=packed'))
    assert.deepEqual(asking, ['js/scanTopic.js'])
})

test('fusion/lidar is used at once and stays while it is published', async () => {
    const { watch, chosen, asked, turn } = make({ replies: [reply({ 'fusion/lidar': seen, 'lidar/points': seen })] })
    watch.start()
    assert.deepEqual(chosen, ['fusion/lidar'])
    await settle()
    await turn()
    assert.deepEqual(chosen, ['fusion/lidar'])
    assert.ok(asked[0].endsWith(SCAN_TOPICS.join(',')))
})

test('lidar/points is used without fusion, and fusion again once it is back', async () => {
    const { watch, chosen, turn } = make({
        replies: [reply({ 'fusion/lidar': gone, 'lidar/points': seen }), reply({ 'fusion/lidar': seen, 'lidar/points': seen })],
    })
    watch.start()
    await settle()
    assert.deepEqual(chosen, ['fusion/lidar', 'lidar/points'])
    await turn()
    assert.deepEqual(chosen, ['fusion/lidar', 'lidar/points', 'fusion/lidar'])
})

test('with neither published fusion/lidar stays', async () => {
    const { watch, chosen } = make({ replies: [reply({ 'fusion/lidar': gone, 'lidar/points': gone })] })
    watch.start()
    await settle()
    assert.deepEqual(chosen, ['fusion/lidar'])
})

test('a server without the status route goes by the enabled services', async () => {
    const without = [{ service: 'fusion', enabled: 'disabled' }, { service: 'lidarpub', enabled: 'enabled' }]
    const { watch, chosen } = make({ replies: [{ status: 404, contentType: null, body: '' }], services: without })
    watch.start()
    await settle()
    assert.deepEqual(chosen, ['fusion/lidar', 'lidar/points'])
})

test('a failed request changes nothing', async () => {
    const { watch, chosen, turn } = make({ replies: [null] })
    watch.start()
    await settle()
    await turn()
    assert.deepEqual(chosen, ['fusion/lidar'])
})

test('stop ends the polling, even with a request on its way', async () => {
    const { watch, chosen, timers } = make({ replies: [reply({ 'fusion/lidar': gone, 'lidar/points': seen })] })
    watch.start()
    watch.stop()
    await settle()
    assert.deepEqual(chosen, ['fusion/lidar'])
    assert.equal(timers.filter(Boolean).length, 0)
})
