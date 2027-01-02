// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { paintMockBackground } from './mockBackground.js'
import { imageFit } from './pathView.js'

/** How long a live video may show one frame before it counts as stopped, in ms. */
export const VIDEO_STALL_MS = 1000

function paintWaiting(ctx, { widthPx, heightPx }, colors) {
    ctx.save()
    ctx.fillStyle = colors.letterbox
    ctx.fillRect(0, 0, widthPx, heightPx)
    ctx.font = '16px system-ui, sans-serif'
    ctx.fillStyle = colors.overlayText
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('Waiting for camera', widthPx / 2, heightPx / 2)
    ctx.restore()
}

function paintFrame(ctx, size, image, camera, colors) {
    const fit = imageFit(size, camera?.width ?? image.width, camera?.height ?? image.height)
    ctx.save()
    ctx.fillStyle = colors.letterbox
    ctx.fillRect(0, 0, size.widthPx, size.heightPx)
    ctx.drawImage(image, fit.x, fit.y, fit.width, fit.height)
    ctx.restore()
}

/**
 * Path view backdrop for a live source: the camera video, or a "Waiting for camera" placeholder.
 * @param {{displayStampMs: function(): (number|null), frame: function(): (CanvasImageSource|null)}|null} [video]
 *   displayStampMs advances the video to the frame that is due and returns its header stamp in ms; frame is that
 *   frame, or null before the first one.
 * @param {{now?: function(): number}} [options] Clock in ms, performance.now by default.
 * @returns {{paint: function(CanvasRenderingContext2D, {widthPx: number, heightPx: number}, object, object): boolean,
 *   displayStampMs: function(): (number|null), picture: {stampMs: function(): (number|null),
 *   draw: function(CanvasRenderingContext2D, {width: number, height: number}): void}}}
 *   paint(ctx, size, viewModel, colors) fills the canvas: the frame
 *   scaled to the rectangle the view model's camera image fits, its own size without a camera, or the placeholder
 *   without a frame or while the video is stopped; it returns whether it painted a frame. colors holds `letterbox`
 *   and `overlayText` CSS colours. displayStampMs is the video's, null without a video. The video is stopped,
 *   and displayStampMs null, once displayStampMs has returned one stamp for more than VIDEO_STALL_MS; calls more
 *   than half of that apart start the count again. picture.draw stretches the frame over a canvas and picture.stampMs is
 *   its stamp: the last displayStampMs, null without a frame.
 */
export function createLiveBackdrop(video = null, { now = () => performance.now() } = {}) {
    let stampMs = null
    let sinceMs = 0
    let askedMs = null
    let stopped = false
    return {
        paint(ctx, size, viewModel, colors) {
            const image = stopped ? null : video?.frame() ?? null
            if (image) paintFrame(ctx, size, image, viewModel.camera, colors)
            else paintWaiting(ctx, size, colors)
            return image !== null
        },
        displayStampMs() {
            const next = video?.displayStampMs() ?? null
            const t = now()
            if (next !== stampMs || askedMs === null || t - askedMs > VIDEO_STALL_MS / 2) sinceMs = t
            stampMs = next
            askedMs = t
            stopped = next !== null && t - sinceMs > VIDEO_STALL_MS
            return stopped ? null : next
        },
        picture: {
            stampMs: () => (stopped || !video?.frame() ? null : stampMs),
            draw(ctx, { width, height }) {
                ctx.drawImage(video.frame(), 0, 0, width, height)
            },
        },
    }
}

/**
 * Path view backdrop for the mock transport: the simulated floor and people seen through the camera, drawn for
 * the transport's latest step.
 * @param {{truth: function(): object, displayStampMs: function(): (number|null)}} transport A mock transport.
 * @returns {{paint: function(CanvasRenderingContext2D, {widthPx: number, heightPx: number}, object, object): boolean,
 *   displayStampMs: function(): (number|null), picture: {stampMs: function(): (number|null),
 *   draw: function(CanvasRenderingContext2D, {width: number, height: number}, object): void}}}
 *   paint(ctx, size, viewModel, colors) fills the canvas, with the
 *   placeholder while the view model has no camera, no grid or no transform between them, and returns whether it
 *   painted the scene; colors as for paintMockBackground. displayStampMs is the transport's. picture.draw(ctx, size,
 *   {camera, cameraFromFloor, labels, colors}) fills a canvas with the scene of the stamp picture.stampMs() for a camera
 *   of the view model, with cameraFromFloor the matrix from the floor's frame to the camera's.
 */
export function createMockBackdrop(transport) {
    return {
        paint(ctx, size, viewModel, colors) {
            const { camera, grid, frames } = viewModel
            const cameraFromFloor = camera && grid ? frames.matrix(camera.frameId, grid.header.frameId) : null
            if (!cameraFromFloor) {
                paintWaiting(ctx, size, colors)
                return false
            }
            const scene = {
                truth: transport.truth(),
                cameraFromFloor,
                k: camera.k,
                imageWidth: camera.width,
                imageHeight: camera.height,
                labels: viewModel.labels,
            }
            paintMockBackground(ctx, size, scene, colors)
            return true
        },
        displayStampMs: () => transport.displayStampMs(),
        picture: {
            stampMs: () => transport.displayStampMs(),
            draw(ctx, { width, height }, { camera, cameraFromFloor, labels, colors }) {
                const scene = { truth: transport.truth(), cameraFromFloor, k: camera.k, imageWidth: camera.width, imageHeight: camera.height, labels }
                paintMockBackground(ctx, { widthPx: width, heightPx: height }, scene, colors)
            },
        },
    }
}
