# Copilot Instructions

This file provides guidance to AI coding assistants when working with code in this repository.

## Project Overview

EdgeFirst WebUI is a **static HTML/JavaScript application** (no build step, no bundler, no package.json) that provides real-time visualization for EdgeFirst Maivin and Raivin embedded AI platforms. It is served by the [WebSRV](https://github.com/EdgeFirstAI/websrv) Rust backend (typically found as a sibling directory at `../websrv`), which bridges Zenoh pub/sub to WebSocket streams.

WebSRV is a Rust native server built with `cargo-zigbuild` for cross-compilation. The typical deployment target is `aarch64-unknown-linux-gnu` (ARM64 Linux on Maivin/Raivin devices), buildable from any platform including macOS.

## Development Commands

```bash
# Lint (requires Node.js + npm dependencies installed)
npx eslint src/ tests/
# (skips vendored libraries; reports existing findings in older page files; the synchronization modules and tests/ lint clean)

# Unit tests for the pure modules (Node.js 22+, no npm install; quote the glob)
node --test "tests/unit/*.test.mjs"

# Deploy to device for testing (target has ~/webui cloned)
# No restart needed — WebSRV serves static files directly, changes are immediate
rsync -av src/ torizon@maivin.local:~/webui/src/

# No build step — all files in src/ are served directly as static assets
```

### Building WebSRV (sibling project at ../websrv)

WebSRV is a Rust server cross-compiled with cargo-zigbuild for ARM64 Linux targets:

```bash
cd ../websrv
cargo zigbuild --target aarch64-unknown-linux-gnu --release

# After deploying a new websrv binary, restart the service on the device
ssh torizon@maivin.local sudo systemctl restart websrv
```

## Architecture

### No Build Pipeline

All JavaScript is vanilla ES6 modules loaded via `<script type="module">`. Third-party libraries (Three.js, Leaflet, Tailwind CSS) are vendored directly in `src/js/` and `src/css/`. There is no npm, no bundler, no transpilation.

### Data Flow: Zenoh → WebSocket → Browser

The WebSRV backend subscribes to Zenoh topics and bridges them to WebSocket endpoints. The browser connects to WebSocket URLs like `/api/rt/camera/h264` and receives **CDR-serialized binary messages** (ROS 2 Common Data Representation). The `Cdr.js` module deserializes these into typed arrays for rendering.

### Key Modules (src/js/)

| Module | Role |
|--------|------|
| `stream.js` | H.264 WebSocket → WebCodecs VideoDecoder → Three.js CanvasTexture pipeline. Handles reconnection with exponential backoff. |
| `SmartVideoManager.js` | Tiled 4K video: probes 4 tile endpoints, falls back to single stream, upgrades seamlessly via `onUpgrade` callback. Decodes tiles to bitmaps, merges only tiles with the same `header.stamp` (via `TileAssembler`, at most one merge per 60 ms, i.e. 15 fps) and delivers `onMergedFrame(stampMs, bitmap)`. |
| `stamp.js` | `header.stamp` to milliseconds, CDR header stamp reader, `StampTracker` (chunk sequence to stamp), `DISCONTINUITY_MS` (2 s). Pure. |
| `StampBuffer.js` | Stamp-ordered sample buffer with exact/nearest lookups; `selectDerived` (model: exact stamp, bounded hold) and `selectSensor` (LiDAR/radar: nearest within half a period); both drop samples the displayed frame can no longer reach, so retention follows the display lag up to the buffer capacity. Pure. |
| `PlayoutClock.js` | Learns per-stream arrival lag and derives the playout delay (max 1 s; streams over 2 s off are ignored). Pure. |
| `FrameSync.js` | Holds decoded camera frames for the playout delay and releases the frame that is due; a full queue releases its oldest frame; never goes back to an older stamp. Pure. |
| `TileAssembler.js` | Groups 4K tiles by exact stamp; emits complete groups, or partial groups after 100 ms, holding a group that is ready inside the merge interval. Pure. |
| `SyncedVideo.js` | `createSyncedVideo()`: video playout for the camera, segmentation and combined pages; `tick()` returns the displayed stamp, `reportSync()` publishes `window.overlaySync`. |
| `serviceCache.js` | Global `window.serviceCache` singleton. Polls `/api/services/status` every 5s, caches in localStorage, notifies listeners via callbacks. Use `isServiceEnabled(name)` / `isServiceRunning(name)` to gate UI features. |
| `status.js` | Navbar status indicators (Live/Degraded/Replay/Stopped). Recorder status polling. Service status dialog. |
| `navbar.js` | Shared navbar component injected via `createNavbar()`. Recording button, MCAP dialog, mode indicator, theme toggle. |
| `theme.js` | ThemeManager IIFE on `window.ThemeManager`. Handles light/dark/auto with CSS custom properties and localStorage persistence. |
| `Cdr.js` | CDR (Common Data Representation) deserializer for binary WebSocket messages from Zenoh. |
| `boxes.js` | 2D bounding box overlay rendering on Canvas. |
| `segOverlay.js` | Segmentation mask WebGL overlay for the segmentation and combined pages. |
| `lidar.js` | 3D LiDAR point cloud viewer using Three.js with orbit controls and multiple color modes. |
| `pointLayer.js` | `createPointLayer()`: round points sized by distance in one Three.js `Points` object whose buffers are updated in place. Used by the LiDAR page and the camera page's LiDAR overlay. |
| `lidarColors.js` | LiDAR colour modes for both pages: colour and visibility of each point, with the fixed 0-30 m distance scale. Pure. |
| `drawingBuffer.js` | `drawingBufferSize()`: size of the camera page's drawing buffer from the displayed stage and the pixel ratio. Pure. |
| `lidarOverlay.js` | `createLidarOverlay()`: the camera page's LiDAR points as a WebGL pass with a pinhole camera from the calibration. |
| `routeStrip.js` | Strip of floor along a planned path, new-route detection and the length drawn solid in each planner state. Pure. |
| `routeLayer.js` | `createRouteLayer()`: the animated planned path as Three.js meshes, from a strip, the planner's state and a clock. Independent of the view. |
| `routeOverlay.js` | `createRouteOverlay()`: the route layer over the Navigation page's camera image, on a transparent WebGL canvas with a pinhole camera from the calibration. |
| `layout3d.js` | `createLayout3d()`: the part of the Navigation page only its 3D layout uses. `navigation.js` imports it when the layout is first shown; nothing else that `navigation.js` imports may import the 3D modules. |
| `nav3d.js` | `createNav3d()`: the Navigation page's 3D view: scene, viewpoints and the floor point under a click. Draws with `floorLayer.js`, `robotLayer.js`, `routeLayer.js`, `pointLayer.js` and `glowPass.js`. |
| `glowPass.js` | `createGlowPass()`: draws a scene in linear light with a glow around its bright parts. |
| `scanWorker.js` | Web Worker with its own connection to `fusion/lidar` or `lidar/points`: decodes whole scans, keeps them by stamp, places the one to show in the grid's frame, finds the people in it and runs `roomMap.js`. No DOM or Three.js. |
| `packedCloud.js` | `decodePackedAsync()` and `decodePacked()`: decoder of the packed point clouds websrv sends for `?format=packed`. Only `scanWorker.js` asks for them, on point cloud topics: the parameter turns WebSocket compression off. Pure. |
| `scanTiming.js` | `createScanTiming()`: times of the scans of one connection, and the pings that compare the clocks. Run in `scanWorker.js`. Pure (connection, clock and timers injectable). |
| `roomMap.js` | `createRoomMap()`: one coloured point for each 3 cm cell that scans have hit, up to 1.2 million, until five scans in a row see past it; `createRoomWatch()`: when it must be cleared. A picture for the 3D view only: nothing else may read it. Pure. |
| `roomCache.js` | `createRoomCache()`: the room of each device in IndexedDB between visits, compared with the first three scans before it is used. Run in `scanWorker.js`. Pure (storage, clock and room injectable). |
| `roomLayer.js` | `createRoomLayer()`: the room's points in one Three.js `Points` object, uploaded by changed range. |
| `pictureReader.js` | `createPictureReader()`: reads the video back at 480 x 270 for each scan, or fewer when that takes over 4 ms a scan. Pure (canvas and clock injectable). |
| `peopleLabels.js` | `findPeople()`: the points of each labelled person in a scan, cleaned within the label radius; `parseClassRadius()`: a radius from fusion's `CLASS_RADIUS`. Pure. |
| `personSurface.js` | `personSurface()`: triangles through one person's points, with gaps where the scan has none. Pure. |
| `peopleTrack.js` | `createPeopleTrack()`: the people of each scan and their places between scans. Pure. |
| `peopleLayer.js` | `createPeopleLayer()`: people's surfaces, points and label radius rings, in 3D or over the camera image. |
| `scanFeed.js` | The page's side of `scanWorker.js`; opens the stream only while the 3D view is shown. Pure (worker injectable). |
| `poseTrack.js` / `tfTracks.js` | Poses by stamp, interpolated and carried on for 100 ms, for one transform and for chains of `tf` and `tf_static`. Pure. |
| `sceneClock.js` | Display time without a video, for the 3D view. Pure. |
| `navQuality.js` | Drawing levels of the 3D view and the `?quality=` parameter. Pure. |
| `streamTiming.js` | Per-scan timing of the point cloud stream for `/lidar?timing=true`: clock offset from pings, matching timing messages by stamp, `window.streamTiming.report()`. Pure except `startStreamTiming()`, which takes the window as an argument. |
| `grid.js` | Radar point cloud viewer on a polar range/bearing grid with source, colour mode, and elevation controls. |
| `pointColors.js` | Shared colour helpers (Turbo, distance, cluster ID, diverging speed, theme-aware fixed) for the LiDAR and Radar viewers; re-exports the pure maps from `colorMaps.js`. |
| `colorMaps.js` | Turbo, distance, neutral grey and diverging colour maps. Pure. |
| `projection.js` | Rigid transforms from `/tf_static`, sensor→camera optical matrix and pinhole projection for the camera page overlays. Pure. |
| `reconnectingSocket.js` | Binary WebSocket with exponential-backoff reconnect; `stop()` cancels a pending reconnect and closes the socket, and at most one socket is open at a time. Used by the camera page overlays. Pure (WebSocket and timers injectable). |
| `topicGate.js` | Topic-availability gating for the camera page sensor overlays from `GET /api/topics/status` (5 s polls of websrv's periodic topic sampling; `available` is used directly), with the service-enabled fallback for websrv without the endpoint. Pure. |
| `serviceGate.js` | Service-enabled gating decision for page sections (enabled shows, disabled hides and stops a running overlay, unknown keeps the current state). Pure. |
| `radarOverlay.js` | Radar camera overlay: colour modes and field detection, saved settings, per-point colours and projected frame. Pure. |
| `pointcloud2.js` | ROS PointCloud2 message parser for LiDAR and radar data. |
| `vocabulary.js` | Shared code tables read from messages (PointField datatypes, planner states, navigation reason codes and subjects, controller modes, states and verdicts, robot modes), each mirroring its authority; checked against `tests/unit/fixtures/vocabulary.json`, which `.github/scripts/vocabulary.sh` regenerates from the pinned source. Never number a code anywhere else. Pure. |
| `viewMirror.js` | View-only mirror option (none/horizontal/vertical/both) for the camera, LiDAR and radar pages: scale factors, CSS transform and saved setting. The mirror is applied to the drawn view, never to sensor data. Pure. |

### Service-Enabled Gating Pattern

UI elements (home page cards, settings cards, overlay options) are conditionally shown based on whether the backing EdgeFirst service is **enabled** (configured in systemd), not just running. Use `window.serviceCache.isServiceEnabled('serviceName')` — never hard-code MAIVIN/RAIVIN platform checks.

The camera page sensor overlay sections (LiDAR, radar) are the exception: they follow whether websrv has seen their topic in its periodic sampling (`GET /api/topics/status`, see `topicGate.js`), so a publisher run by hand or a replay is also offered, and fall back to the service-enabled state on websrv without that endpoint. Home page and settings cards still use the enabled state.

The canonical service list lives in `serviceCache.js` as `ALL_SERVICES`. Don't duplicate it in other files. A service asked about only to show or hide its page, and not listed by the status views, goes in `GATING_ONLY_SERVICES` there instead (the costmap service for the Navigation page).

### REST API Endpoints (provided by WebSRV)

- `POST /api/services/status` — body: `{ services: [...] }`, returns status array
- `GET /api/replay/status` — returns replay state text
- `GET /api/recorder/status` — returns recorder state text
- `GET /api/rt/<topic>` — WebSocket upgrade for real-time Zenoh topics

### Rendering Stack (Camera Page)

Five composited layers, bottom to top, each drawn for the stamp of the displayed video frame (see Temporal Synchronization in ARCHITECTURE.md):
1. **Video texture** — WebGL `ProjectedMaterial` on Three.js plane
2. **Segmentation overlay** — WebGL shader over the uncompressed masks
3. **LiDAR points** — second WebGL pass in the video's renderer, with a pinhole camera
4. **Bounding boxes** — Canvas 2D overlay
5. **Radar points** — Canvas 2D projected overlay

### Segmentation Mask Data

Instance segmentation masks arrive as **sigmoid probabilities quantized to uint8** (0 = background, 255 = foreground) with `boxed: true` for per-instance ROI crops. The shaders apply `smoothstep(0.5, 0.65)` to threshold and anti-alias mask edges. The mask pipeline is: HAL `materialize_segmentations` → sigmoid → uint8 quantize → CDR → WebSocket → GPU texture → shader threshold.

### Test IDs

All interactive UI elements use `data-testid="<page>-<element>-<name>"` attributes (e.g., `camera-toggle-segmentation`, `lidar-color-mode`). Maintain this convention for new elements. Full reference in TESTING.md.

## Testing with Playwright on Device

The WebUI runs on physical devices with self-signed certificates. All UI elements have `data-testid` attributes for automated interaction — see TESTING.md for the full reference of available test IDs and Playwright examples.

### Browser Session Management

**Reuse a single browser context** — do not open new windows/contexts for each action. On the first navigation, create one context with `ignoreHTTPSErrors: true` (self-signed certs) and reuse it for all subsequent interactions:

```js
// First call — create context and navigate
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();
await page.goto('https://maivin.local/camera');

// Subsequent calls — reuse the same page
await page.goto('https://maivin.local/config/settings');
```

### Interacting with UI Elements

Use `data-testid` selectors to interact with page elements. Toggles and checkboxes are standard HTML inputs and can be clicked via Playwright's `click()`:

```js
await page.click('[data-testid="camera-toggle-segmentation"]');
await page.click('[data-testid="index-card-camera"]');
```

### Stream Timing

After navigating to a visualization page, wait ~5s for video/WebSocket streams to connect. After enabling overlays (segmentation, bounding boxes), wait ~5s for model data to arrive.

### Inspecting Live Data

The page's own `CdrReader` can be dynamically imported inside `page.evaluate()` to parse live WebSocket messages for debugging:

```js
await page.evaluate(async () => {
    const { CdrReader } = await import('/js/Cdr.js');
    // Open a WebSocket and parse CDR messages...
});
```

### Deploy Before Testing

`rsync -avz src torizon@<device>:webui/` — changes are served immediately, no restart needed.

## Conventions

- Copyright header on every source file: `// Copyright (C) 2025 Au-Zone Technologies Inc. All Rights Reserved.` + SPDX identifier
- Global state via `window.*` (e.g., `window.serviceCache`, `window.ThemeManager`, `window.isPlaying`)
- WebSocket URLs include `?compress=false` for H.264 streams (already compressed) and LiDAR point clouds (barely compress; deflate on the device cannot keep up with 10 Hz)
- Tailwind CSS classes used inline; custom styles in `src/css/theme.css` via CSS custom properties
- Changelog follows [Keep a Changelog](https://keepachangelog.com/) format in CHANGELOG.md
