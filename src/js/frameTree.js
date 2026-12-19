// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { tfToMatrix, invertRigidTransform, multiplyMatrices } from './projection.js'

const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])

/**
 * Create a store of frame-to-frame transforms.
 * @returns {{
 *   set: (parentFrame: string, childFrame: string, translation: {x:number,y:number,z:number}, rotation: {x:number,y:number,z:number,w:number}) => void,
 *   remove: (parentFrame: string, childFrame: string) => void,
 *   matrix: (targetFrame: string, sourceFrame: string) => Float64Array | null,
 *   frames: () => string[]
 * }}
 *   set stores the pose of childFrame in parentFrame (metres, unit quaternion), replacing any
 *   earlier pose for the pair. remove drops the pose stored for the pair, if any; both frames
 *   stay listed. matrix returns the 4x4 column-major matrix mapping points in
 *   sourceFrame to targetFrame, or null when the frames are not connected. frames lists every
 *   frame name seen.
 */
export function createFrameTree() {
    // adjacency: frame -> Map(neighbour -> matrix mapping points in the neighbour to this frame)
    const adjacency = new Map()

    function link(frame, neighbour, matrix) {
        if (!adjacency.has(frame)) adjacency.set(frame, new Map())
        adjacency.get(frame).set(neighbour, matrix)
    }

    return {
        set(parentFrame, childFrame, translation, rotation) {
            const childToParent = tfToMatrix(translation, rotation)
            link(parentFrame, childFrame, childToParent)
            link(childFrame, parentFrame, invertRigidTransform(childToParent))
        },

        remove(parentFrame, childFrame) {
            adjacency.get(parentFrame)?.delete(childFrame)
            adjacency.get(childFrame)?.delete(parentFrame)
        },

        matrix(targetFrame, sourceFrame) {
            if (!adjacency.has(targetFrame) || !adjacency.has(sourceFrame)) {
                return targetFrame === sourceFrame ? new Float64Array(IDENTITY) : null
            }
            const reached = new Map([[sourceFrame, new Float64Array(IDENTITY)]])
            const queue = [sourceFrame]
            for (let i = 0; i < queue.length; i++) {
                const frame = queue[i]
                if (frame === targetFrame) return reached.get(frame)
                for (const [next, nextToFrame] of adjacency.get(frame)) {
                    if (reached.has(next)) continue
                    reached.set(next, multiplyMatrices(invertRigidTransform(nextToFrame), reached.get(frame)))
                    queue.push(next)
                }
            }
            return null
        },

        frames() {
            return [...adjacency.keys()]
        },
    }
}
