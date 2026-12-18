// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
import { paintMockBackground } from './mockBackground.js'
import { imageFit } from './pathView.js'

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
 * @returns {{paint: function(CanvasRenderingContext2D, {widthPx: number, heightPx: number}, object, object): void,
 *   displayStampMs: function(): (number|null)}} paint(ctx, size, viewModel, colors) fills the canvas: the frame
 *   scaled to the rectangle the view model's camera image fits, its own size without a camera, or the placeholder
 *   without a frame; colors holds `letterbox` and `overlayText` CSS colours. displayStampMs is the video's, null
 *   without a video.
 */
export function createLiveBackdrop(video = null) {
    return {
        paint(ctx, size, viewModel, colors) {
            const image = video?.frame() ?? null
            if (image) paintFrame(ctx, size, image, viewModel.camera, colors)
            else paintWaiting(ctx, size, colors)
        },
        displayStampMs: () => video?.displayStampMs() ?? null,
    }
}

/**
 * Path view backdrop for the mock transport: the simulated floor and people seen through the camera, drawn for
 * the transport's latest step.
 * @param {{truth: function(): object, displayStampMs: function(): (number|null)}} transport A mock transport.
 * @returns {{paint: function(CanvasRenderingContext2D, {widthPx: number, heightPx: number}, object, object): void,
 *   displayStampMs: function(): (number|null)}} paint(ctx, size, viewModel, colors) fills the canvas, with the
 *   placeholder while the view model has no camera, no grid or no transform between them; colors as for
 *   paintMockBackground. displayStampMs is the transport's.
 */
export function createMockBackdrop(transport) {
    return {
        paint(ctx, size, viewModel, colors) {
            const { camera, grid, frames } = viewModel
            const cameraFromFloor = camera && grid ? frames.matrix(camera.frameId, grid.header.frameId) : null
            if (!cameraFromFloor) {
                paintWaiting(ctx, size, colors)
                return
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
        },
        displayStampMs: () => transport.displayStampMs(),
    }
}
