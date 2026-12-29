// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTopicSource } from '../../src/js/topicSource.js'
import { createLiveTransport, REQUEST_TIMEOUT_MS } from '../../src/js/liveTransport.js'

function fakeTransport() {
    const clock = { t: 0 }
    const opened = []
    return {
        clock,
        opened,
        transport: {
            kind: 'mock',
            open(key, onBytes) {
                const sub = { key, onBytes, closed: false }
                opened.push(sub)
                return () => { sub.closed = true }
            },
            request: (method, path, body) => Promise.resolve({ status: 200, body: { method, path, body } }),
            now: () => clock.t,
        },
    }
}

test('two subscribers share one transport subscription', () => {
    const { transport, opened } = fakeTransport()
    const source = createTopicSource(transport)
    const a = []
    const b = []
    source.subscribe('planner/plan', (bytes) => a.push(bytes))
    source.subscribe('planner/plan', (bytes) => b.push(bytes))
    assert.equal(opened.length, 1)
    const bytes = new ArrayBuffer(4)
    opened[0].onBytes(bytes)
    assert.deepEqual(a, [bytes])
    assert.deepEqual(b, [bytes])
})

test('the last unsubscribe closes it', () => {
    const { transport, opened } = fakeTransport()
    const source = createTopicSource(transport)
    const first = source.subscribe('tf', () => {})
    const second = source.subscribe('tf', () => {})
    first()
    first()
    assert.equal(opened[0].closed, false)
    second()
    assert.equal(opened[0].closed, true)
    source.subscribe('tf', () => {})
    assert.equal(opened.length, 2)
    assert.equal(opened[1].closed, false)
})

test('rate counts arrivals over two seconds', () => {
    const { transport, opened, clock } = fakeTransport()
    const source = createTopicSource(transport)
    source.subscribe('costmap/costmap', () => {})
    assert.equal(source.rate('costmap/costmap'), null)
    for (let i = 0; i < 40; i++) {
        clock.t += 100
        opened[0].onBytes(new ArrayBuffer(1))
    }
    assert.equal(source.rate('costmap/costmap'), 10)
    clock.t += 1000
    assert.equal(source.rate('costmap/costmap'), 5)
    clock.t += 1000
    assert.equal(source.rate('costmap/costmap'), 0)
    assert.equal(source.rate('planner/plan'), null)
})

test('the source passes kind, requests and the clock through', async () => {
    const { transport, clock } = fakeTransport()
    const source = createTopicSource(transport)
    clock.t = 1234
    assert.equal(source.kind, 'mock')
    assert.equal(source.now(), 1234)
    const reply = await source.request('POST', '/api/navigation/goal', { x: 1 })
    assert.deepEqual(reply, { status: 200, body: { method: 'POST', path: '/api/navigation/goal', body: { x: 1 } } })
})

function fakeSocketFactory() {
    const sockets = []
    const factory = (options) => {
        const socket = { options, stopped: false, stop() { this.stopped = true } }
        sockets.push(socket)
        return socket
    }
    return { factory, sockets }
}

test('live transport opens /api/rt/<key>/', () => {
    const { factory, sockets } = fakeSocketFactory()
    const source = createTopicSource(createLiveTransport({ socketFactory: factory, fetchImpl: () => Promise.reject(new Error('unused')), clock: () => 0 }))
    const received = []
    const unsubscribe = source.subscribe('costmap/costmap', (bytes) => received.push(bytes))
    assert.equal(source.kind, 'live')
    assert.equal(sockets.length, 1)
    assert.equal(sockets[0].options.url, '/api/rt/costmap/costmap/')
    const bytes = new ArrayBuffer(8)
    sockets[0].options.onmessage({ data: bytes })
    assert.deepEqual(received, [bytes])
    unsubscribe()
    assert.equal(sockets[0].stopped, true)
})

test('live transport reads its clock', () => {
    const transport = createLiveTransport({ socketFactory: () => ({ stop() {} }), clock: () => 42 })
    assert.equal(transport.now(), 42)
})

test('live transport sends JSON and parses the reply', async () => {
    const calls = []
    const fetchImpl = (path, init) => {
        calls.push({ path, init })
        return Promise.resolve({ status: 200, text: () => Promise.resolve('{"frame_id":"odom","x":1,"y":2,"yaw":0}') })
    }
    const transport = createLiveTransport({ socketFactory: () => ({ stop() {} }), fetchImpl, clock: () => 0 })
    const reply = await transport.request('POST', '/api/navigation/goal', { frame_id: 'odom', x: 1, y: 2, yaw: 0 })
    assert.deepEqual(reply, { status: 200, body: { frame_id: 'odom', x: 1, y: 2, yaw: 0 } })
    assert.equal(calls[0].path, '/api/navigation/goal')
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(calls[0].init.body), { frame_id: 'odom', x: 1, y: 2, yaw: 0 })
})

test('live transport gives a null body for an empty or non-JSON reply', async () => {
    const replies = ['', 'not json']
    const fetchImpl = () => Promise.resolve({ status: 204, text: () => Promise.resolve(replies.shift()) })
    const transport = createLiveTransport({ socketFactory: () => ({ stop() {} }), fetchImpl, clock: () => 0 })
    assert.deepEqual(await transport.request('DELETE', '/api/navigation/goal'), { status: 204, body: null })
    assert.deepEqual(await transport.request('DELETE', '/api/navigation/goal'), { status: 204, body: null })
})

test('a rejected fetch resolves with status 0', async () => {
    const fetchImpl = () => Promise.reject(new TypeError('Failed to fetch'))
    const transport = createLiveTransport({ socketFactory: () => ({ stop() {} }), fetchImpl, clock: () => 0 })
    assert.deepEqual(await transport.request('POST', '/api/navigation/goal', { x: 1, y: 2 }), { status: 0, body: null })
})

test('a request that is not answered within the request time resolves with status 0', async () => {
    const limits = []
    const controller = new AbortController()
    const fetchImpl = (path, init) =>
        new Promise((resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(init.signal.reason))
        })
    const timeoutSignal = (ms) => {
        limits.push(ms)
        return controller.signal
    }
    const transport = createLiveTransport({ socketFactory: () => ({ stop() {} }), fetchImpl, timeoutSignal, clock: () => 0 })
    const reply = transport.request('POST', '/api/navigation/stop')
    assert.deepEqual(limits, [REQUEST_TIMEOUT_MS])
    controller.abort()
    assert.deepEqual(await reply, { status: 0, body: null })
})

test('a throwing open leaves no subscription behind', () => {
    const { transport, opened } = fakeTransport()
    const open = transport.open
    let failures = 1
    transport.open = (key, onBytes) => {
        if (failures-- > 0) throw new Error('refused')
        return open(key, onBytes)
    }
    const source = createTopicSource(transport)
    assert.throws(() => source.subscribe('tf', () => {}), /refused/)
    const received = []
    const unsubscribe = source.subscribe('tf', (bytes) => received.push(bytes))
    assert.equal(opened.length, 1)
    opened[0].onBytes(new ArrayBuffer(1))
    assert.equal(received.length, 1)
    assert.doesNotThrow(unsubscribe)
    assert.equal(opened[0].closed, true)
})
