// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { createRoomMap } from './roomMap.js'

// The room of each device, kept in IndexedDB between visits. No DOM or three.js dependency.

const DATABASE = 'edgefirst-navigation'
const STORE = 'rooms'
/** Of a saved room; one with another number is dropped. */
const FORMAT = 1
/** Time between two saves, ms. */
const SAVE_EVERY_MS = 10_000
/** How long a saved room can be used, ms. */
const KEPT_MS = 24 * 60 * 60 * 1000
/** Scans compared with a saved room before it is given. */
const SCANS_COMPARED = 3
/** Share of their points that must match it. */
const LEAST_MATCHED = 0.65
/** Points that each of those scans must have to compare. */
const LEAST_POINTS = 500
/** Where those scans are compared, x and y from where they are, metres. */
const MOVES = [[0, 0], ...[0.1, 0.2, 0.3].flatMap((m) => [[m, 0], [-m, 0], [0, m], [0, -m]])]
/** How far those scans are turned about the sensor where they are, x, y and degrees. */
const TURNS = [1, 2, 3].flatMap((degrees) => [[0, 0, degrees], [0, 0, -degrees]])
const PLACES = [...MOVES, ...TURNS]

/** The result of a request, given to `act` first, in the request's transaction. */
function answerOf(request, act = () => {}) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => {
            act(request.result)
            resolve(request.result)
        }
        request.onerror = () => reject(request.error)
    })
}

/** The name and the message of an error, those there are. */
const textOf = (error) => [error?.name, error?.message].filter(Boolean).join(': ') || String(error)

/**
 * The saved room of a device: one for each device, for one frame and one map.
 * @param {{storage?: function(): IDBFactory, now?: function(): number, createRoom?: function(object=): object}} [options]
 *   Gives the browser's storage; the time in ms; and createRoomMap, or one like it.
 * @returns {{follow: function({device: (string|null), frame: (string|null), mapStamp: (number|null)}): void,
 *   compare: function(object): (object|null), save: function(object, {now: boolean}=): boolean, clear: function(): void,
 *   moved: function(): void}}
 *   follow says which device the scans come from, the name of the grid's frame and the stamp the map began at; null for
 *   one that is not known keeps the last. Once all are known the device's saved room is loaded, once. It is deleted when
 *   it belongs to another frame or map, is more than KEPT_MS old or cannot be used.
 *   compare takes a scan as createRoomMap's compareMoved does. With the SCANS_COMPARED-th scan after the loading it
 *   gives the saved room, or deletes it when one of those scans has fewer than LEAST_POINTS points to compare, less than
 *   LEAST_MATCHED of the points compared match it, or more match it with the scans moved by one of MOVES or turned by one
 *   of TURNS. null otherwise. A room that another page has saved since the loading is not deleted with the loaded one.
 *   save stores a createRoomMap, in place of the device's saved room, when the last one was SAVE_EVERY_MS ago or `now` is
 *   true, and gives whether it did or will. Nothing is saved until the saved room was given or dropped. While another save
 *   is on its way only a save with `now` is taken: the room is stored, as it is then, when that one has ended. A save that
 *   fails leaves the saved room as it was, and is the last.
 *   clear deletes the saved room, and gives up the one that is loaded or compared. moved does the same, but nothing
 *   before the loading has begun.
 *   Without storage nothing is given or saved. Failures are said on the console.
 */
export function createRoomCache({ storage = () => globalThis.indexedDB, now = Date.now, createRoom = createRoomMap } = {}) {
    const place = { device: null, frame: null, mapStamp: null }
    let database = null
    let stage = 'waiting'
    let saved = null
    let loadedMs = null
    let compared = { scans: 0, points: 0, fewest: Infinity, matched: 0, moved: PLACES.map(() => 0) }
    let savedMs = null
    let saving = false
    let next = null
    let failed = false
    let removeLater = false

    async function open() {
        const factory = storage()
        if (!factory) throw new Error('no IndexedDB')
        const request = factory.open(DATABASE, 1)
        request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'device' })
        return answerOf(request)
    }

    function opened() {
        database ??= open()
        return database
    }

    /** Do one thing to the store, and `then` another with its result, and wait until both are kept. */
    async function access(mode, act, then = () => {}) {
        const transaction = (await opened()).transaction(STORE, mode)
        const done = new Promise((resolve, reject) => {
            transaction.oncomplete = resolve
            transaction.onabort = () => reject(transaction.error)
        })
        const store = transaction.objectStore(STORE)
        const [result] = await Promise.all([answerOf(act(store), (answer) => then(answer, store)), done])
        return result
    }

    function fail(error) {
        if (!failed) console.warn('The room is not kept across reloads:', textOf(error))
        failed = true
    }

    function settle() {
        stage = 'settled'
        saved = null
        savedMs = now()
    }

    function remove() {
        access('readwrite', (store) => store.delete(place.device)).catch(fail)
    }

    /** Delete the room that was loaded, unless another one is stored in its place. */
    function removeLoaded() {
        const { device } = place
        access('readwrite', (store) => store.get(device), (record, store) => {
            if (record?.savedMs === loadedMs) store.delete(device)
        }).catch(fail)
    }

    function isUsable(record) {
        return record.format === FORMAT && record.frame === place.frame && record.mapStamp === place.mapStamp
            && Math.abs(now() - record.savedMs) <= KEPT_MS
    }

    async function load() {
        stage = 'loading'
        try {
            await opened()
        } catch (error) {
            fail(error)
            settle()
            return
        }
        let record
        try {
            record = await access('readonly', (store) => store.get(place.device))
            if (stage !== 'loading') return
            loadedMs = record?.savedMs
            if (record && isUsable(record)) {
                saved = createRoom({ saved: record })
                stage = 'comparing'
                return
            }
        } catch (error) {
            if (stage !== 'loading') return
            console.warn('The saved room cannot be used:', textOf(error))
            if (!record) remove()
        }
        settle()
        if (record) removeLoaded()
    }

    async function store(room) {
        saving = true
        savedMs = now()
        try {
            const record = { ...place, format: FORMAT, savedMs, ...room.save() }
            await access('readwrite', (kept) => kept.put(record))
        } catch (error) {
            fail(error)
        }
        saving = false
        const waiting = next
        next = null
        if (waiting && !failed) store(waiting)
    }

    function clear() {
        settle()
        next = null
        if (place.device === null) removeLater = true
        else remove()
    }

    return {
        follow({ device, frame, mapStamp }) {
            place.device = device ?? place.device
            place.frame = frame ?? place.frame
            place.mapStamp = mapStamp ?? place.mapStamp
            if (removeLater && place.device !== null) {
                removeLater = false
                remove()
            }
            if (stage === 'waiting' && Object.values(place).every((part) => part !== null)) load()
        },
        compare(scan) {
            if (stage !== 'comparing') return null
            const { compared: points, matched } = saved.compare(scan)
            const moved = saved.compareMoved(scan, PLACES)
            compared = {
                scans: compared.scans + 1,
                points: compared.points + points,
                fewest: Math.min(compared.fewest, points),
                matched: compared.matched + matched,
                moved: compared.moved.map((count, i) => count + moved[i]),
            }
            if (compared.scans < SCANS_COMPARED) return null
            const room = saved
            settle()
            const matches = compared.fewest >= LEAST_POINTS && compared.matched >= LEAST_MATCHED * compared.points
            if (matches && compared.moved[0] === Math.max(...compared.moved)) return room
            removeLoaded()
            return null
        },
        save(room, { now: atOnce = false } = {}) {
            if (stage !== 'settled' || failed) return false
            if (Object.values(place).some((part) => part === null)) return false
            if (!atOnce && Math.abs(now() - savedMs) < SAVE_EVERY_MS) return false
            if (saving && !atOnce) return false
            if (saving) next = room
            else store(room)
            return true
        },
        clear,
        moved() {
            if (stage !== 'waiting') clear()
        },
    }
}
