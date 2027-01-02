// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPictureReader } from '../../src/js/pictureReader.js'

const T0 = 1700000000000
const CALIBRATION = { k: {}, pose: {} }

function make(readMs = 1) {
    let clock = 0
    let contexts = 0
    const cost = { ms: readMs }
    const reader = createPictureReader({
        now: () => clock,
        createContext() {
            contexts++
            return { getImageData: (x, y, width, height) => { clock += cost.ms; return { data: new Uint8ClampedArray(width * height * 4) } } }
        },
    })
    /** Stamps of the pictures read of a video, with a scan each 100 ms. */
    function play(fromMs, untilMs, { frameMs = 33, scanOffsetMs = 7 } = {}) {
        const read = []
        for (let ms = fromMs; ms < untilMs; ms++) {
            if ((ms - scanOffsetMs) % 100 === 0) reader.arrived(T0 + ms)
            if (ms % 16 !== 0) continue
            const shown = T0 + Math.floor((ms - 60) / frameMs) * frameMs
            const picture = reader.read(shown, () => CALIBRATION)
            if (picture) read.push(picture.stampMs - T0)
        }
        return read
    }
    return { reader, cost, play, contexts: () => contexts }
}

test('one picture is read for each scan, the nearest of the video', () => {
    const { play, contexts } = make()
    const read = play(0, 2000)
    assert.ok(read.length >= 18 && read.length <= 20, `${read.length}`)
    for (const stamp of read.slice(1)) {
        const off = ((stamp - 7 + 50) % 100 + 100) % 100 - 50
        assert.ok(Math.abs(off) <= 17, `${stamp}`)
    }
    assert.equal(contexts(), 1)
})

test('a picture is read once, at its reduced size', () => {
    const { reader } = make()
    reader.arrived(T0)
    const sizes = []
    const draw = (context, size) => { sizes.push(size); return CALIBRATION }
    const picture = reader.read(T0, draw)
    assert.deepEqual([picture.width, picture.height, picture.pixels.length], [480, 270, 480 * 270 * 4])
    assert.equal(picture.calibration, CALIBRATION)
    assert.equal(reader.read(T0, draw), null)
    assert.deepEqual(sizes, [{ width: 480, height: 270 }])
})

test('nothing is read without a scan, for a scan too far away, or for a picture without a place', () => {
    const { reader, contexts } = make()
    assert.equal(reader.read(T0, () => CALIBRATION), null)
    reader.arrived(T0)
    assert.equal(reader.read(T0 + 61, () => CALIBRATION), null)
    assert.equal(contexts(), 0)
    reader.arrived(T0 + 200)
    assert.equal(reader.read(T0 + 200, () => null), null)
    assert.equal(reader.readMs, null)
})

test('a scan too far ahead of the picture waits for a nearer one, however slow the video', () => {
    const { reader } = make()
    const read = (ms) => reader.read(T0 + ms, () => CALIBRATION)
    read(0)
    reader.arrived(T0 + 280)
    assert.ok(read(200) === null)
    assert.equal(read(270)?.stampMs, T0 + 270)
})

for (const [name, fail] of [
    ['no canvas can be made', (reads) => ({ createContext: () => { reads.count++; throw new Error('no canvas') } })],
    ['the canvas cannot be read', (reads) => ({ createContext: () => ({ getImageData: () => { reads.count++; throw new Error('tainted') } }) })],
]) {
    test(`when ${name} there is no picture, and one message says so`, () => {
        const { warn } = console
        const messages = []
        console.warn = (...text) => messages.push(text.join(' '))
        try {
            const reads = { count: 0 }
            const reader = createPictureReader({ now: () => 0, ...fail(reads) })
            for (const ms of [0, 100, 200]) {
                reader.arrived(T0 + ms)
                assert.equal(reader.read(T0 + ms, () => CALIBRATION), null)
            }
            assert.equal(reads.count, 3)
            assert.equal(messages.length, 1)
        } finally {
            console.warn = warn
        }
    })
}

for (const [readMs, scansPerRead] of [[1, 1], [4, 1], [4.1, 2], [9, 3], [18, 5]]) {
    test(`readings of ${readMs} ms are made for one scan in ${scansPerRead}`, () => {
        const { reader, play } = make(readMs)
        const read = play(0, 10000).length
        assert.equal(reader.scansPerRead, scansPerRead)
        assert.ok(Math.abs(reader.readMs - readMs) < 1e-6)
        assert.ok(Math.abs(read - 100 / scansPerRead) <= 2, `${read}`)
    })
}

test('after a slow start the pictures come back for every scan', () => {
    const { reader, cost, play } = make(20)
    play(0, 2000)
    assert.equal(reader.scansPerRead, 5)
    cost.ms = 1
    play(2000, 9000)
    assert.equal(reader.scansPerRead, 1)
})

test('scans from before a clear get no picture', () => {
    const { reader } = make()
    reader.arrived(T0)
    reader.clear()
    assert.equal(reader.read(T0, () => CALIBRATION), null)
})
