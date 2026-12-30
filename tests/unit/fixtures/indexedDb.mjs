// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/** As browsers report a storage without room: with a name and no message. */
const quotaExceeded = () => Object.assign(new Error(''), { name: 'QuotaExceededError' })

/**
 * An in-memory stand-in for `indexedDB` with the calls the room's cache makes. What a transaction writes is kept when it
 * completes, all of it or none, and transactions run in the order they were made.
 * @returns {{open: function(string, number): object, kept: Map<string, Map<string, object>>, fault: (string|null),
 *   writes: number}}
 *   kept holds the records of each store. writes counts the records given to put. fault is what goes wrong from then on:
 *   `refused` open throws, `blocked` open fails, `silent` open never answers, `full` a put fails, `aborted` a transaction
 *   that writes is undone after its requests succeeded, `cut` one never completes, `unreadable` a get fails, `undeletable` a
 *   delete fails.
 */
export function createIndexedDb() {
    const kept = new Map()
    let queue = Promise.resolve()
    const storage = { open, kept, fault: null, writes: 0 }

    function transaction(name, mode) {
        const steps = []
        const made = { error: null, objectStore: () => store }
        const request = (act) => {
            if (mode === 'readonly' && act.writes) throw new Error('read only')
            const asked = { result: undefined, error: null }
            steps.push({ asked, act })
            return asked
        }
        const writing = (act) => Object.assign(act, { writes: true })
        const store = {
            get: (key) => request((records) => {
                if (storage.fault === 'unreadable') throw new Error('unreadable')
                return structuredClone(records.get(key))
            }),
            put(record) {
                storage.writes++
                const copy = structuredClone(record)
                return request(writing((records) => {
                    if (storage.fault === 'full') throw quotaExceeded()
                    records.set(copy[kept.get(name).keyPath], copy)
                }))
            },
            delete: (key) => request(writing((records) => {
                if (storage.fault === 'undeletable') throw new Error('undeletable')
                records.delete(key)
            })),
        }
        queue = queue.then(() => new Promise((done) => {
            setImmediate(() => {
                const records = new Map(kept.get(name))
                for (const { asked, act } of steps) {
                    try {
                        asked.result = act(records)
                        asked.onsuccess?.()
                    } catch (error) {
                        asked.error = error
                        made.error = error
                        asked.onerror?.()
                        made.onabort?.()
                        done()
                        return
                    }
                }
                if (storage.fault === 'aborted' && mode === 'readwrite') {
                    made.error = quotaExceeded()
                    made.onabort?.()
                    done()
                    return
                }
                if (storage.fault === 'cut' && mode === 'readwrite') {
                    done()
                    return
                }
                for (const key of [...kept.get(name).keys()]) if (!records.has(key)) kept.get(name).delete(key)
                for (const [key, record] of records) kept.get(name).set(key, record)
                made.oncomplete?.()
                done()
            })
        }))
        return made
    }

    function open() {
        if (storage.fault === 'refused') throw new Error('refused')
        const asked = { result: null, error: null }
        setImmediate(() => {
            if (storage.fault === 'silent') return
            if (storage.fault === 'blocked') {
                asked.error = new Error('blocked')
                asked.onerror?.()
                return
            }
            asked.result = {
                createObjectStore(name, { keyPath }) {
                    kept.set(name, Object.assign(new Map(), { keyPath }))
                },
                transaction,
            }
            if (kept.size === 0) asked.onupgradeneeded?.()
            asked.onsuccess?.()
        })
        return asked
    }

    return storage
}

/** Lets everything that the storage was asked for happen. */
export async function settled() {
    for (let i = 0; i < 20; i++) await new Promise((next) => { setImmediate(next) })
}
