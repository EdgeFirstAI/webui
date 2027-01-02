# EdgeFirst WebUI Architecture

**Version:** 2.0
**Author:** Sébastien Taylor <sebastien@au-zone.com>
**Last Updated:** 2026-03-11

## Overview

The EdgeFirst WebUI is a browser-based real-time visualization platform for the EdgeFirst Maivin and Raivin embedded AI platforms. It provides web-based access to:

- **H.264 Camera Streams** including tiled 4K video
- **AI Model Outputs** including detection boxes and segmentation masks
- **Sensor Point Clouds** from radar and lidar
- **GPS/IMU Data** for location and orientation
- **System Configuration** and service management
- **MCAP Recording** with EdgeFirst Studio integration

The WebUI is a static HTML/JavaScript application served by the [WebSRV](https://github.com/EdgeFirstAI/websrv) Rust backend server. Together, they form the EdgeFirst web visualization stack.

## System Architecture

```mermaid
flowchart TB
    subgraph Browser["Web Browser"]
        UI[WebUI HTML/JS]
        WC[WebCodecs H.264]
        WGL[WebGL/Three.js]
    end

    subgraph WebSRV["WebSRV Backend"]
        HTTP[Static File Server]
        WS[WebSocket Handlers]
        API[REST API]
        ZC[Zenoh Client]
    end

    subgraph Services["EdgeFirst Services"]
        CAM[Camera Service]
        MDL[Model Service]
        RAD[Radar Publisher]
        LID[Lidar Publisher]
        NAV[NavSat Service]
        IMU[IMU Service]
        FUS[Fusion Service]
        REC[MCAP Recorder]
    end

    Browser <-->|HTTPS/WSS| WebSRV
    WebSRV <-->|Zenoh Pub/Sub| Services
```

The WebSRV acts as a **Zenoh-to-WebSocket bridge**: browsers connect via WebSocket, WebSRV subscribes to Zenoh topics, and messages are streamed to all connected clients using CDR binary serialization.

## Technology Stack

### Frontend (WebUI)

| Component | Technology | Purpose |
|-----------|------------|---------|
| 3D Rendering | Three.js r186, three-spritetext 1.10.0 | WebGL scene rendering |
| 2D Overlays | Canvas API | Bounding boxes, labels |
| Video Codec | WebCodecs API | Hardware-accelerated H.264 |
| Styling | Tailwind CSS 3.4.17 (Play CDN build), daisyUI 3.9.4 | Responsive design |
| Maps | Leaflet 1.9.4, tinyworldmap (offline tiles) | GPS visualization |
| Messages | @foxglove/cdr 3.5.1 | CDR deserialization |

### Backend (WebSRV)

| Component | Technology | Purpose |
|-----------|------------|---------|
| Web Framework | Actix-web | Async HTTP/WebSocket server |
| Message Bus | Zenoh | EdgeFirst service integration |
| Recording | MCAP | Data capture and playback |
| TLS | OpenSSL | HTTPS/SSL encryption |

## Data Flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as WebSRV
    participant Z as Zenoh
    participant S as Services

    B->>W: WebSocket connect /api/rt/camera/h264?compress=false
    W->>Z: Subscribe camera/h264
    S->>Z: Publish H.264 frames
    Z->>W: Forward messages
    W->>B: Stream CDR binary data
    B->>B: Decode and render
```

### WebSocket Topics

HTTP paths stay under `/api/rt/…`. WebSRV maps the path remainder to a bare
Zenoh application key (`camera/h264`); the session namespace prefixes the
hostname on the wire (`{hostname}/camera/h264`).

**Video Streaming:**
- `/api/rt/camera/h264?compress=false` → `camera/h264` — Single H.264 stream
- `/api/rt/camera/h264/{tl,tr,bl,br}?compress=false` → `camera/h264/{tl,tr,bl,br}` — Tiled 4K quadrants

**AI Outputs:**
- `/api/rt/model/output/` → `model/output` — Unified model output (boxes + masks)

**LiDAR & Fusion:**
- `/api/rt/lidar/points/` → `lidar/points` — Raw LiDAR point cloud (PointCloud2)
- `/api/rt/lidar/clusters/` → `lidar/clusters` — Enriched LiDAR with cluster/class IDs
- `/api/rt/fusion/lidar/` → `fusion/lidar` — Fused lidar data
- `/api/rt/{fusion/lidar,lidar/points}/?format=packed` → the same topics with each scan packed, for the 3D view of the Navigation page (see Packed scans)
- `/api/rt/tf_static/` → `tf_static` — Static transforms (`base_link` → LiDAR, radar and camera optical extrinsics)
- `/api/rt/camera/info/` → `camera/info` — Camera intrinsics

**Sensors:**
- `/api/rt/radar/targets/` → `radar/targets` — Radar point cloud
- `/api/rt/fusion/radar/` → `fusion/radar` — Fused radar data
- `/api/rt/gps/` → `gps` — GPS position
- `/api/rt/imu/` → `imu` — IMU orientation

### Priority Queuing

- **High Priority** (capacity=16): Segmentation masks
- **Low Priority** (capacity=1): All other topics (only latest frame kept)

### Stream Timing

The LiDAR page opened as `/lidar?timing=true` measures the trip of each scan of the topic it draws. `streamTiming.js` holds the measurements and `lidar.js` reports events to it. Without the parameter the page opens its connections without `timing`, sends no messages on them and adds nothing to `window`.

- The point cloud connection is opened with `timing=true` added. websrv then follows each scan's binary message with a text message holding the scan's stamp, the device time it was received from Zenoh and the device time it was written to the connection. The page matches it to the scan by `sec` and `nanosec`.
- The page sends `{"ping": <page time>}` once a second on that connection, and websrv answers with the same value and its own time. The offset between the two clocks is taken from the shortest round trip of the last 60, and its uncertainty is half that round trip.
- For each scan the page records when the binary message arrived, when its fields were decoded and when the first animation frame that drew it began. A scan replaced by a newer one before a frame has `drawnMs: null`.
- It also records the intervals between animation frames, long tasks and, every 10 s, the JavaScript heap size, the last two where the browser reports them.
- `window.streamTiming.report()` returns the measurements as a plain object and `window.streamTiming.reset()` empties the lists and restarts from now, keeping the clock offset. Changing to a colour mode that draws another topic also resets, so a report covers one topic. The lists keep the last 20 000 scans, long tasks and heap samples and the last 200 000 frame intervals.
- A websrv that does not send timing messages leaves `receivedNs`, `writtenNs` and the offset `null`. Text messages the page does not know are ignored.

## Video Streaming

### Tiled 4K Architecture

```mermaid
graph TB
    subgraph Camera["4K Camera (3840x2160)"]
        FULL[Full Frame]
    end

    subgraph Tiles["H.264 Tile Streams"]
        TL[Top-Left 1920x1080]
        TR[Top-Right 1920x1080]
        BL[Bottom-Left 1920x1080]
        BR[Bottom-Right 1920x1080]
    end

    subgraph Browser["Browser Reconstruction"]
        SYNC[Tile Synchronizer]
        CANVAS[Composite Canvas]
    end

    FULL --> TL & TR & BL & BR
    TL & TR & BL & BR --> SYNC
    SYNC --> CANVAS
```

The SmartVideoManager handles tile detection and synchronization:
- 5-second detection timeout
- Minimum 2 tiles required for tile mode
- Falls back to single stream if unavailable
- Tiles are decoded to bitmaps and grouped by `header.stamp` by `TileAssembler`; a merged frame is built only from tiles of the same frame and takes that frame's stamp. A group is merged once all tiles have arrived or, with the tiles it has, 100 ms (three tile periods at 30 fps) after its first tile; the merged canvas is persistent, so a lost tile leaves the previous picture in its quadrant. Only the newest ready group is merged, older ones are closed, and late tiles of an already merged stamp are discarded. Merging is limited to one merged frame per 60 ms, which is 15 fps from 30 fps tiles; a group ready sooner is held and merged on the first tile after the interval unless a newer group is ready by then. A tile more than 2 s from the last merged stamp counts as a clock step only once most tile streams show the new time, or once no tile of the old time has arrived for 100 ms (so a step is still followed when some tile streams have stopped), so one lagging stream cannot reset the merge while the others keep delivering
- Merged frames are delivered as `onMergedFrame(stampMs, bitmap)`
- Callback-based upgrade: `onUpgrade(tileTexture)` swaps the material texture and disposes the fallback

## Temporal Synchronization

The camera, segmentation and combined pages draw each overlay for the camera frame it belongs to instead of the newest sample received. Frames are held briefly so the overlays for a frame have arrived by the time it is shown.

### Stamp Contract

- Acquisition time is carried in `header.stamp` (`sec` and `nanosec`, both uint32) and equals the Zenoh sample timestamp to within NTP64 resolution. The UI reads the CDR header, so the WebSocket protocol carries no separate timestamp.
- Camera-derived outputs (`model/output`, `model/info`) carry the exact `header.stamp` of the camera frame they were computed from.
- LiDAR and radar carry their own acquisition stamps, which never equal a camera stamp.
- `stampToMs(sec, nanosec)` in `stamp.js` converts a stamp to milliseconds since the Unix epoch; identical stamps give identical numbers, so the value is safe as an exact-match key.
- H.264 chunks are tagged with a sequence number and `StampTracker` recovers the stamp from `VideoFrame.timestamp`, so each decoded frame carries its own stamp however many frames the decoder holds in flight.

### Modules

| Module | Role |
|--------|------|
| `stamp.js` | `stampToMs`, `readHeaderStampMs`, `StampTracker` and the `DISCONTINUITY_MS` constant (2000 ms). |
| `StampBuffer.js` | Per-stream buffer ordered by stamp with `exact`, `atOrBefore` and `nearest` lookups, plus the `selectDerived` and `selectSensor` policies, which also drop samples the displayed frame can no longer reach. |
| `PlayoutClock.js` | Learns how late each stream arrives and derives the playout delay. |
| `FrameSync.js` | Holds decoded camera frames until the playout delay has passed and releases the frame that is due; never releases a frame older than the last one released. |
| `TileAssembler.js` | Groups decoded 4K tiles by exact `header.stamp` and emits complete groups, or partial groups after 100 ms, at most one per `minIntervalMs`. |
| `SyncedVideo.js` | `createSyncedVideo()` wires `SmartVideoManager`, `FrameSync` and `PlayoutClock`; `tick()` draws the due frame and returns its stamp. |

The stamp, buffer, clock, frame and tile modules, and the overlay modules `projection.js`, `radarOverlay.js`, `colorMaps.js`, `reconnectingSocket.js`, `topicGate.js`, `serviceGate.js`, `viewMirror.js` and `lidarColors.js` (see Camera Page Sensor Overlays and LiDAR Points), import nothing that touches the DOM, WebGL or Three.js, so they are unit tested with `node --test`.

### Overlay Selection Policy

Each animation frame the page calls `video.tick()`, which returns the stamp of the frame now on screen, and selects every enabled overlay against that stamp.

| Stream | Pages | Buffer capacity (horizon) | Selection |
|--------|-------|-----------------|-----------|
| Model output | camera, segmentation, combined | 64 (6.3 s at 10 Hz) | The result with the exact frame stamp; otherwise the newest earlier result, held for up to two model periods (clamped to 50-250 ms, 250 ms when the period is unknown). Never a result newer than the frame. |
| LiDAR points and clusters | camera | 64 (6.3 s at 10 Hz) | The sample nearest the frame stamp within half the sensor period plus 10 ms (60 ms until the period is known). No sample inside the tolerance means no overlay. |
| Radar | camera, combined | 192 (10.5 s at 18 Hz) | The same nearest-sample rule as LiDAR. |

Retention follows the display lag rather than a fixed count. Each selection drops the samples stamped before the displayed frame's reach (the frame stamp minus the selection tolerance or the 250 ms model hold, minus a 1 s margin); displayed stamps only move forward, so those samples can never be selected again. A buffer therefore holds about the display lag plus 1 s: around a second when the video is live, more when the displayed video runs seconds behind the sensors (seen on loaded or headless clients, where streams more than 2 s out of line do not delay the video). The capacity is a memory cap that bounds the horizon: a frame more than about capacity × period behind the newest sample finds nothing, and the page counts such misses in `window.overlaySync.horizonMisses`. LiDAR clouds are the largest samples, so their cap allows a few seconds beyond the 2-3 s lags observed, and is only reached while the display lags that far.

The model runs slower than the camera, so a frame the model did not process shows the held result of the last processed frame. Overlays disappear once nothing inside the window remains, so boxes and points do not stay on screen after detections or points stop. On `/combined` the distance and speed labels on each box follow the radar sample selected for the displayed frame. The bird's-eye radar grid on `/combined` shows the latest radar data.

`lidar.html` and `grid.html` are single-sensor views with no video to align to, so they intentionally show the latest sample.

### Playout Delay

`PlayoutClock` records `arrival - stamp` for every message of each observed stream over a window of 60 samples. The offsets mix the browser clock with the device clock, but only differences between streams are used, so the clock skew cancels.

```text
lag(stream)   = p95(offsets of stream) - median(offsets of camera)
delay         = clamp(0, 1000 ms, max over enabled overlay streams of (lag + tolerance + 10 ms))
```

`tolerance` is the sensor selection tolerance for LiDAR and radar and 0 for the model. `FrameSync` releases the newest queued frame that has waited at least `delay` since it arrived and drops older frames. Its queue holds 30 frames (12 in 4K tile mode, where frames are large); when the queue is full its oldest frame is released even if not yet due, so a delay longer than the queue spans (12 frames at 15 merged frames per second is about 800 ms) shortens the effective delay instead of freezing the video. A frame is dropped for capacity only when another arrives while the queue is full, that is when no `tick()` ran in between. A frame whose stamp is at or before the last released one (decoded frames can reach the page out of order on a loaded client) is closed on arrival, so displayed stamps never go backwards. The cost is bounded by `DISCONTINUITY_MS`: after a released frame up to 2 s ahead of the stream, or a real backward step smaller than 2 s, no frame is shown until the stream passes the last shown stamp, for at most 2 s.

- A stream with no arrival for more than 2 s is ignored.
- A stream whose lag against the camera exceeds 2 s (`DISCONTINUITY_MS`) is treated as being in another clock domain, which is what a clock step looks like until the camera catches up. It is reported in the statistics but does not contribute to the delay. The trade-off is that a stream that is genuinely more than 2 s late contributes no delay.
- The delay is capped at 1000 ms.
- On `/camera`, turning an overlay off removes its stream from the clock (`model` for boxes and segmentation, `lidar` and `lidarEnriched` for LiDAR, `radar` for radar), so with every overlay off the delay is 0 and the video is live. `/segmentation` and `/combined` observe the model (and radar) stream for as long as it arrives, so their delay follows that stream's lag and falls to 0 only after the stream has been silent for more than 2 s.

### Discontinuity Handling

The device wall clock can step forward or backward at any moment. Stamps further than `DISCONTINUITY_MS` (2 s) from the previous sample of the same stream are a step, not data:

- `StampBuffer` and `FrameSync` flush what they hold and start again from the new stamp; `FrameSync` also treats a frame more than 2 s from the last released stamp as a step.
- `TileAssembler` restarts once most tile streams have delivered a tile of the new time, or once no tile of the old time has arrived for 100 ms; until then those tiles are held aside.
- `PlayoutClock` discards a stream's offsets when a new offset is more than 2 s from their median and relearns.

Overlays recover without a page reload.

### Diagnostics

`createSyncedVideo().reportSync(selections)` publishes `window.overlaySync` every animation frame: `displayedStampMs`, `delayMs`, `streams` (per-stream `lagMs` and `samples`), `horizonMisses` on `/camera` and `/combined` (selections that found nothing because the frame was older than a full buffer), and, for each selection the page reports, `modelDeltaMs`, `lidarDeltaMs` or `radarDeltaMs`. A delta is the displayed stamp minus the selected sample's stamp, or `null` when no sample is selected. `/camera` reports `modelDeltaMs`, `lidarDeltaMs` and `radarDeltaMs` (each `null` while its overlay is off) and also shows the delay and per-stream lag in a statistics box.

## Visualization Pages

### Primary Views

| Page | Description |
|------|-------------|
| `index.html` | Home page with visualization selector |
| `camera.html` | Camera stream with segmentation, bounding box, LiDAR and radar overlays |
| `lidar.html` | 3D LiDAR point cloud with colour modes and cluster filtering |
| `combined.html` | Split view: video, segmentation, radar grid |
| `grid.html` | Radar point cloud on a polar range/bearing grid with source, colour mode, and elevation controls |
| `segmentation.html` | Segmentation mask only |
| `jpeg.html` | JPEG camera viewer |
| `gps.html` | GPS map tracking |
| `imu.html` | IMU orientation display |
| `navigation.html` | Planned path over the camera image, beside a top-down map of the costmap, or a 3D view |

### Configuration Pages

Located under `/config/`:

| Page | Purpose |
|------|---------|
| `recorder.html` | MCAP recording and Studio upload |
| `camera.html` | Camera device settings |
| `model.html` | Model configuration |
| `lidarpub.html` | LiDAR publisher settings |
| `radarpub.html` | Radar publisher settings |
| `fusion.html` | Sensor fusion settings |
| `gpsd.html` | GPS daemon settings |
| `services.html` | Service status and control |
| `settings.html` | General settings hub |

#### Which Options a Page Exposes

A page exposes exactly the options its service accepts, minus the Zenoh
transport settings (`CONNECT`, `LISTEN`, `MODE`, `NO_MULTICAST_SCOUTING`),
which are deployment topology rather than user configuration and are managed
outside the web UI.

The authority is the service's own `clap` argument definitions — every
control's key, type, allowed values and documented default comes from there,
not from the shipped `.default` file, which may lag. A control whose key the
service does not accept is worse than useless: since WebSRV 4.2.0 appends
keys that are absent from the file, it writes a dead line into
`/etc/default/*` on every save. Before then such a key was silently dropped,
which is how nine of them survived unnoticed.

Topic names (`*_TOPIC`), frame IDs, profiling switches (`TRACY`,
`TOKIO_CONSOLE`) and replay/debug paths are deliberately not exposed. They
are pipeline plumbing or developer tooling, not operator settings.

`gpsd.html` is the exception: gpsd is a Debian package rather than an
EdgeFirst service, so its options cannot be checked against source in this
tree.

**A blank control means "use the service default."** It posts `KEY=""`, and
every service scrubs empty environment variables bound to its own arguments
before `clap` sees them, so the default applies. This is load-bearing: clap
treats a present-but-empty variable as a supplied value, so without the
scrub `JPEG=""` would be "a value is required" and `MIRROR=""` an invalid
enum, and a page of untouched controls would stop the service from starting.

The exception is a variable on a service's `KEEP` list, where `""` is the
documented "leave empty to disable" sentinel and is preserved rather than
scrubbed. All four of fusion's — `LIDAR_OUTPUT_TOPIC`, `RADAR_OUTPUT_TOPIC`,
`VISION_MODEL_TOPIC`, `MODEL_INFO_TOPIC` — are topics, and so are not
exposed. Any future control for a `KEEP` variable must treat blank as
*disabled*, not as *default*.

#### Saving a Configuration

The seven service pages save through `js/configSave.js`, which owns the whole
`POST /api/config/{service}` round trip. It takes the service name and the
values, and returns `{ ok, level, message, body }`. Pages hide their loading
overlay and show `message`; `saveServiceConfig` never rejects, so no page
needs a `.catch` to avoid a stuck overlay.

`fileName` is added by the helper rather than by each page. WebSRV requires
it to match the `{service}` URL segment and answers 400 when they disagree —
deriving both from one argument leaves no way for a page to get it wrong.

WebSRV answers in JSON for every outcome, and the status code alone does not
say whether the save worked:

| Response | `level` | Shown to the user |
|----------|---------|-------------------|
| 200, `applied`, `restarted` | success | Saved and restarted. |
| 200, `applied`, not running | success | Saved; the service was not running, so it was not restarted. |
| 200, `restart_error` | warning | Saved, **but the unit failed to come back up**, with the systemd detail. |
| 200, not `applied` | info | No changes to save. |
| 400 with `rejected` | error | Each refused key and why. Nothing was written. |
| 400/404/500 with `error` | error | The message, plus the paths tried on a 404. |
| Transport failure or timeout | error | The server could not be reached, or did not answer in 30 s. |

The `restart_error` row is the reason `response.ok` is not enough on its own:
the file is written before the restart is attempted, so a restart failure
cannot be reported as an HTTP error without misreporting the write.

When a save reports keys under `unmatched`, those keys existed nowhere in the
file — active or commented — and were appended as new lines. The helper names
them in the message, since a key that matches nothing is usually a settings
page and a service that disagree about a variable's name.

## Combined Visualization

```mermaid
flowchart TB
    subgraph Streams["Data Streams"]
        H264[H.264 Video]
        MASK[Segmentation Mask]
        BOXES[Detection Boxes]
        LIDAR[LiDAR Points]
        RADAR[Radar Targets]
    end

    subgraph Rendering["Camera Page Render Layers (bottom to top)"]
        L1[1. Video Texture - WebGL ProjectedMaterial]
        L2[2. Segmentation Overlay - WebGL Shader]
        L3[3. LiDAR Points - WebGL Points]
        L4[4. Bounding Boxes - Canvas 2D]
        L5[5. Radar Points - Canvas 2D]
    end

    H264 --> L1
    MASK --> L2
    BOXES --> L4
    LIDAR --> L3
    RADAR --> L5
```

Each layer streams independently with proper z-ordering for composited visualization.

### Camera Page Sensor Overlays

The LiDAR and radar overlays place sensor points on the 1920×1080 image with the pinhole model. LiDAR points are a second WebGL pass in the video's renderer, under the bounding boxes. Radar points are drawn on their own 2D canvas (`#radar-overlay`) on top, which is cleared every frame and when the overlay is turned off. Either overlay can be on alone.

- **Extrinsics:** both overlays read `/tf_static`, which repeats every transform about once a second. The matrix from sensor to camera optical frame is `inv(T_base_camera_optical) * T_base_sensor`, where the sensor transform is the child frame containing `lidar` or `radar` (radarpub publishes `base_link` → `radar` from `RADAR_TF_VEC`/`RADAR_TF_QUAT`) and the camera transform prefers `camera_optical` over `base_link_optical`. The math lives in `projection.js`.
- **Intrinsics:** `fx`, `fy`, `cx` and `cy` come from the `K` matrix of the first calibrated `/camera/info` message.
- **Topic gating:** the LiDAR section is shown once websrv has seen `lidar/points` in its periodic topic sampling and the radar section once it has seen `radar/targets`, whoever publishes them (a systemd service, a publisher started by hand, or a replay). websrv samples its known topics at start-up and every `refresh_ms` (10 s) and reports a topic `available` when it was seen within the last 15 s, so its answer already covers one missed cycle. `camera.js` polls `GET /api/topics/status?topics=lidar/points,radar/targets` every 5 s and uses `available` directly: a section shows when its topic is available and hides when websrv reports it gone, that is when its last sighting is more than 15 s old. While the overlay is on its own samples keep it available, so it hides about 15-20 s after the publisher stops; with the overlay off the last sighting can already be up to about 12 s old when the publisher stops, so it hides 3-20 s after. While an overlay is on, a sample of its own stream within the last 3 s also counts as available. A topic websrv has not sampled yet (`last_seen_ms: null`) keeps a visible section visible for one `refresh_ms` plus 5 s, so a restarted websrv or a newly requested topic does not flash it; hidden sections stay hidden until their topic is available. Unknown response fields are ignored. When a section hides with its overlay on, the toggle is turned off, which closes the overlay's sockets and removes its stream from the playout clock; when the topic returns the section shows with the overlay off. Both sections start hidden and nothing changes before the first response, so they never flash. Errors after a successful poll hold the current state and polling continues.
- **Fallback for older websrv:** if the first poll gets a 404, a non-JSON answer (websrv 4.2 and 4.3 serve their HTML fallback) or a network error, the sections follow the service-enabled gate instead (`lidarpub` and `radarpub` enabled in systemd, refreshed through `serviceCache.registerUpdateCallback`; `serviceGate.js`), the endpoint is no longer polled, and it is tried once more after 60 s in case websrv was upgraded. The decisions live in `topicGate.js`.
- **Shared calibration sockets:** the `/tf_static` and `/camera/info` sockets stay open while either overlay is on and close, forgetting the camera calibration, when both are off.
- **Reconnects:** every overlay socket (`/tf_static`, `/camera/info`, LiDAR, enriched LiDAR and radar) is a `reconnectingSocket.js` handle that reconnects with backoff from 1 s doubling to 8 s. Turning an overlay off calls `stop()`, which also cancels a pending reconnect, so toggling during a backoff never leaves a second socket behind.
- **Missing calibration:** when the radar transform, camera transform or intrinsics have not arrived 5 s after the radar overlay is turned on, the page logs one warning naming what is missing and draws no radar points. Radar is still buffered and observed for the playout delay.
- **Clipping:** radar points behind the camera, with non-finite coordinates, or whose dot lies wholly outside the image are skipped.

LiDAR overlay (`lidarOverlay.js`):

- The points stay in the sensor frame in the buffers. The sensor→camera matrix is the points' transform, and a camera at the optical origin uses `pinholeProjectionMatrix()` from `projection.js`, which gives the same pixels as `projectToImage()`.
- The buffers are written only when the selected scan or a colour setting changes; a change of calibration changes only the matrices.
- Points nearer than 0.01 m or farther than 1000 m along the optical axis, behind the camera or with non-finite coordinates are not drawn. Nearer points cover farther ones.
- Points are not corrected for the robot's motion between the scan and the frame.
- The renderer's drawing buffer is the stage's displayed size times the screen's pixel ratio, with the ratio held between 1 and 2, the width between 1920 and 3840 and the height between 1080 and 2160 (`drawingBufferSize()` in `drawingBuffer.js`). It follows changes of the stage's size and of the ratio. The points' smallest diameter follows the buffer's height, so it stays the same on the image.
- A point centred just outside the image shows the part of its dot that reaches into it, unless the GPU discards points by their centre.

Radar overlay (`radarOverlay.js` for the logic, `camera.js` for the wiring):

| Colour mode | Offered when | Scale |
|-------------|--------------|-------|
| Fixed | always | The colour from the colour picker (default `#ff00ff`). |
| Range | always | Turbo over 0-30 m of sensor range, the same scale as the LiDAR Distance mode. |
| Speed | `speed` field present | Diverging: negative (approaching) towards blue, zero grey, positive (receding) towards red, normalised by the fastest point in the sample with a 1 m/s floor, as on the radar grid page. |
| Power, RCS | `power` or `rcs` field present | Turbo stretched over the sample's minimum to maximum, as on the radar grid page. |

A mode whose field is missing from a sample falls back to Range. Points are filled circles with a 6 px radius and a dark outline, drawn farthest first; LiDAR points are smaller, from 4 px up. The page parses each radar sample once and rebuilds the projected points only when the selected sample, the calibration or the colour settings change. A sensor→camera matrix is recomputed only when the values of its own transform or the camera's change, so the once-a-second `/tf_static` repeats do not invalidate the cache. The colour mode and fixed colour persist in `localStorage` under `camera.radarOverlay`; like every `/camera` overlay, the radar overlay starts off on each page load.

## LiDAR Points

The LiDAR page and the Camera page's LiDAR overlay draw with the same two modules.

- `pointLayer.js`: `createPointLayer({ capacity, added, light })` owns one Three.js `Points` object with position, colour and visibility buffers. `update()` copies a scan into them in place. A scan larger than the capacity replaces the buffers once with ones at least twice as large. Points are round, with a diameter set by `setSize()` in metres that scales with distance and never falls below a minimum number of pixels times the renderer's pixel ratio, nor exceeds the largest point the GPU draws. Their edges are smoothed by the canvas's samples (alpha to coverage), or by blending when the browser gives it none. Points hide what is behind them, or with `added` add their light to it, and `light` gives a shader function for their colour. The LiDAR page's renderer uses the screen's pixel ratio, at most 2; the Camera page's uses 1.
- `lidarColors.js`: the colour modes. It fills the colour and the visibility of each point from the positions, the mode's field and the page's palette. Distance colours span a fixed 0 to 30 m, so a colour means the same distance in every scan. The Noise and Ground filters, and the points the Camera page leaves out (background, no track, no instance), clear the point's visibility.

| | LiDAR page | Camera page |
|---|---|---|
| Diameter | 0.04 m | 0.025 m |
| Smallest diameter | 2 px dark theme, 3 px light theme | 4 px of the 1920×1080 image |
| Palette | Follows the theme | One palette |

PointCloud2 fields are found by name and points are stepped by `point_step`, so clouds with extra or missing fields are read.

## Navigation Path

The Navigation page draws the planned path over the camera image with three modules.

- `routeStrip.js`: `buildStrip()` turns the points of a path into a strip of floor with the distance along it in metres, `isNewRoute()` tells a new route from a small change of the plan (any point more than 0.28 m from the plan before it), and `solidLength()` gives how much of a plan is drawn solid in each planner state. Pure.
- `routeLayer.js`: `createRouteLayer()` owns the shader and its state. `update()` takes a strip, the plan it stands for, the planner's state and an animation clock. The layer draws in the space of the strip's points and has no knowledge of the camera or the page.
- `routeOverlay.js`: `createRouteOverlay()` draws the layer on `navigation-canvas-route`, a transparent WebGL 2 canvas over the 2D canvas of the path view. Its camera has the calibration of the real one. The strip has the exaggerated curve of the 2D ribbon. Clicks pass through to the 2D canvas.

The 2D canvas holds the video, corridor, goal and obstacle points (`drawPath()` in `pathView.js`). `drawPath()` leaves out its own ribbon while the overlay is working. Without WebGL 2, while the context is lost, or when the shader does not compile, the overlay hides its canvas and `drawPath()` draws the ribbon.

| Planner state | Path over the camera |
|---|---|
| Following | Bright edges and a soft glow, with pulses 1.2 m apart moving toward the goal at 1.6 m/s |
| Replanning | No pulses; faded past the length known to be clear |
| Path incomplete | No pulses; ends where the plan ends |
| No goal, with a plan | No pulses |
| Any other state | Not drawn; the last path is removed at once |

- **Remembered floor** has dashed edges in the text colour. It is looked up where the plan is, not where the curve is drawn.
- **A new route** sweeps out from its start in 0.9 s while the one before it fades to soft blue over 1.3 s. A route that comes less than 0.9 s after another new one starts at the length already shown, and is whole when the first sweep would have ended, so no path is short of its end for longer than one sweep. Any other change of the plan updates the strip in place, and the pulses keep their places on the floor.
- **Reduced motion:** with the system setting on, the path has no pulses, sweep or fade.

## Navigation in 3D

The 3D layout of the Navigation page draws the robot, the live scan, the people in it, the room, the floor map, the goal and the planned path on `navigation-canvas-3d`, in the frame of the costmap's grid.

```mermaid
flowchart LR
    Topic["fusion/lidar<br/>or lidar/points"] -->|WebSocket| Worker["scanWorker.js<br/>(Web Worker)"]
    Layout["layout3d.js"] <-->|"scanFeed.js"| Worker
    State["navState.js<br/>every other topic"] --> Page["navigation.js"]
    Page -->|"import()"| Layout
    Layout --> View["nav3d.js"]
    View --> Glow["glowPass.js"] --> Canvas["navigation-canvas-3d"]
```

| Module | Role | Three.js |
|---|---|---|
| `layout3d.js` | The part of the page only this layout uses: joins the modules below to the page's state, transport and controls | Yes |
| `nav3d.js` | The scene, its camera and the floor point under a click | Yes |
| `glowPass.js` | Draws the scene in linear light, adds the glow and finishes the image | Yes |
| `floorLayer.js`, `robotLayer.js` | The dots of the grid; the robot as a marker or a model | Yes |
| `scanWorker.js` | Its own connection to the scan topic: decodes scans, keeps them by stamp, places the one to show in the grid's frame, finds the people in it and runs the room | No |
| `packedCloud.js` | Decodes packed scans. Run in the worker | No |
| `scanTiming.js` | When each scan was received and decoded, and the pings that compare the clocks. Run in the worker | No |
| `peopleLabels.js`, `personSurface.js` | Which points are a person's; the surface through them. Run in the worker | No |
| `peopleTrack.js` | The people of each scan and their places between scans | No |
| `peopleLayer.js` | People's surfaces, points and rings, for the 3D view and for the canvas over the camera | Yes |
| `roomMap.js` | The room: one coloured point for each 3 cm cell that scans have hit, and when it must be cleared. Run in the worker | No |
| `roomCache.js` | The room between visits, in the browser's IndexedDB: when it is saved, and when a saved one is used. Run in the worker | No |
| `roomLayer.js` | The page's copy of the room's points, for the 3D view | Yes |
| `pictureReader.js` | Reads the video back for the scans, small and within a time budget | No |
| `scanFeed.js`, `scanTopic.js` | The page's side of the worker; the choice of topic and the address of its stream | No |
| `poseTrack.js`, `tfTracks.js`, `scenePose.js` | Poses between samples, for one transform, for a chain of them and for the module | No |
| `sceneClock.js` | Display time without a video | No |
| `scanPulse.js`, `poseTrail.js`, `navQuality.js`, `viewpoint.js`, `viewGestures.js`, `robotModel.js` | The wave through the scan, the trail, the drawing level, the viewpoint, pointer input and the robot model's format | No |

3D is the default layout. `?layout=` in the address goes before the saved layout, and the saved layout before the default. `navigation.js` imports `layout3d.js` when the layout is first shown; with another layout the page loads none of the modules in the table. The page's controls are bound before that.

The path is drawn by `routeLayer.js` without the exaggerated curve of the path view. The scan and the trail are drawn by `pointLayer.js`, with points that add their light.

### Time and frames

- The display time is the stamp of the video frame on screen. While the layout is shown the playout clock also observes the scan topic. Without a video, and on simulated data, `sceneClock.js` follows the newest grid smoothly, at least 100 ms behind the newest scan.
- Poses are interpolated between samples. Past the newest one a pose carries on at its last speed for 100 ms and is then held.
- The module is drawn at the `costmap/pose` of the grid, moved as the transforms moved since. Without one, or while the map is stale, it is drawn where the transforms have it. A click on the floor is checked from the pose drawn.
- In a frame fixed to the floor a scan is shown only with a pose for its stamp. A scan more than 500 ms from the display time is not drawn, and none is when no scan has arrived for 1 s.
- In a frame that moves with the robot there is no trail and its control is disabled. The trail is cleared when the frame or the map's start stamp changes and when the pose jumps more than 1 m between two messages. It goes on while another layout is shown or the page is hidden, and starts when the 3D layout is first shown.

### People

- **Points.** The points labelled "person" are grouped by track, or by instance without one. The nearest of a group's points, those less than the radius beyond the 15th percentile of the group's range, give the centre as their median x and median y. The group's points within the radius of the centre stay. Points without a label join when they are within the radius and in a 0.1 m floor cell at or beside one that holds a near point within 0.3 m of the centre. Only heights from 0.10 to 2.2 m above the costmap's floor are taken.
- **Hold.** A person who loses the labels is kept for up to 1.2 s after the last ones, when at least two scans in the 1.2 s up to those had them and while ten unlabelled points remain within 0.3 m of the centre. The scans need not follow each other: for 1.2 s after their last labels a person is remembered without being shown. Scans that are passed over, because the page draws more slowly than they arrive, count too. The centre follows the median of those points, taken three times in each scan. A labelled person within the radius of the centre ends the hold.
- **Same person.** Labels are those of a person seen before when they have the same track, else when theirs is the nearest centre within the radius of the person's last one. The instance number is not used: it can change from scan to scan.
- **Surface.** Each person's points are resampled as a small range image seen from the sensor, and neighbours at most 0.075 m apart in range are joined. Where the scan has no points there is no surface.
- **Ring.** The ring is on the floor at the label radius: it shows which points can carry the person's label. Only the robot and people hide it.
- **Between scans** a person moves to their centre in the next scan by the rules for poses above.
- **Over the camera** the same people are see-through on `navigation-canvas-route`, and the path passes behind them. `layout3d.js` hands them to `routeOverlay.js`; the other layouts draw no people there.

The radius is the `person` entry of `CLASS_RADIUS` in `GET /api/config/fusion`, read when the layout is first chosen and when the page gets the focus.

| `CLASS_RADIUS` | Radius |
|---|---|
| `person=0.4` | 0.4 m |
| Missing, empty, malformed or not readable | 0.5 m |
| `none`, or no `person` entry | None: the labels are shown as published, without rings |

This is the saved setting; fusion uses a new one after it restarts. "Labels as published" shows the points exactly as labelled, without surfaces, hold or rings.

### Room

The room is the surfaces that scans have hit since it was last cleared. It is a picture and not a map: the worker sends it to `roomLayer.js`, and nothing else on the page reads it.

- **Points.** Each scan the display time has passed is added once, placed with the pose of its stamp. When the transforms are late, that pose is carried on for up to 100 ms at the last speed, and a scan placed with it is not moved when the transform arrives, so its points can lie a few centimetres off until the room is cleared or they are removed. A 3 cm cell gets its point in the third scan that hits it; several hits in one scan count once. Left out are people, by the same cleaned labels as above, with everything from 0.05 to 2.2 m above the floor within the label radius plus 0.15 m of their centre, so a wall beside someone who stands still stays empty until they move; points up to 0.75 m from the sensor and points more than 2.55 m above the floor. "Labels as published" does not change what is left out. With `CLASS_RADIUS` set to `none` only the points labelled as people are left out, with nothing around them. While the model's classes are not known, every point with a class is left out.
- **Removed.** A point goes once five scans in a row see past it, and its cell then starts again without hits. The worker keeps the nearest return of each scan in squares of about 1° of direction from the sensor, from all returns, also those of people and those too near or too high for the room. A scan sees past a point when there are returns in the point's square and in those to its left, to its right, above and below it, and all returns in it and in the eight squares around it are farther than the point by more than 0.1 m plus 2% of its distance. A nearer return, no return in one of those five squares and a hit on the cell each start the count again, so what is hidden, out of view, within about 1° of the edge of the view or beside a direction that gives no return stays. Something within that distance in front of a surface stays too, such as the lowest 10 to 15 cm above the floor. A thing in view that is narrower than the gap between two beams, such as a post 2 to 3 cm wide at 4 m, can lose its points while the sensor stands still and no beam hits it; they come back after three scans that hit it. Each scan looks at 200,000 points in turn and at those the last scan saw past, so in a full room a point goes up to ten scans after the LiDAR first sees past it. Cells without a point keep their hits.
- **Limit.** The room holds 1.2 million points. A full room replaces the point whose cell was hit longest ago. The worker also remembers the last million cells hit fewer than three times.
- **Colour.** `pictureReader.js` reads the video frame nearest to a scan at 480 x 270 pixels, and the worker looks each hit cell up in it with the camera's pose at the frame's own stamp. A cell takes the first colour the camera sees and moves 20% of the way at each later scan. A cell behind a person, or behind a point left out around them, takes none. No picture is read while the newest transform of the camera is more than 100 ms older than the picture. Until the camera has seen it a point is soft blue. Lens distortion is not taken into account. When the picture cannot be read back the room grows without colours.
- **Brightness** is the `reflect` field of the point. Without that field all points are equally bright.
- **Messages.** The worker sends new, recoloured and removed points as runs of slots. Runs at most 64 slots apart are sent as one, with the unchanged slots between them. A run without a new or removed point carries colours only. The slot of a removed point is sent with 1,000,000 m for x, y and z, where nothing is drawn, and the next new point takes it. Each message carries the number of slots the page has after it.
- **Drawing.** The points lie behind the live scan and the marks on the floor. Nothing above the floor is drawn within the label radius of a person on the screen. From level 4 every other point is drawn.
- **Cleared** by a change of the grid's frame or of the map's start stamp, a pose jump of more than 1 m between two messages, "Clear room", or a restart of the simulated data. The page clears its copy with the first frame it draws for another grid frame or map, and leaves out what the worker sent for the one before. While another layout shows or the page is hidden the room stays but does not grow; the worker still gets the poses, the grid's frame and the map's start stamp, so that a jump or another map clears it and a drive does not.
- **Saved** in the browser's IndexedDB, in the database `edgefirst-navigation`, by the worker: every 10 s while scans are added, when the page is hidden and when it is about to be left. The saved room has the points with their colour and brightness and the cells hit fewer than three times, both in the order they were last hit. It takes 16 bytes a point and 12 bytes a waiting cell, so at most about 31 MB. There is one for each device, the page's `location.host`, and one for the simulated data of that address. Each save replaces the last in one transaction, so a save that is cut short leaves the one before. When the 3D view stops with an error, what was added after the last save is lost. With two pages open the last to save is kept whole.
- **Used again** when the page is loaded and the grid's frame and the map's start stamp are the same as when it was saved, at most a day ago, and only after the next three scans have been compared with it. Compared are the points the room takes that are more than 0.25 m above the floor; each of the three scans must have at least 500 of them, and at least 65% of all of them must lie within 6 cm of a point of the saved room. Every eighth of these points is also compared after moving the scans by 10, 20 and 30 cm each way along x and y, and after turning them by 1°, 2° and 3° each way about the sensor; none of these may match better than the scans where they are. The room then takes the place of what the page has gathered meanwhile, and the worker sends it as one run. Otherwise it is deleted without having been shown. "Clear room" and every other clear delete the saved room as well. While the map's start stamp is not known, nothing is saved or used.
- **What the comparison can tell.** It finds a room that lies far off, not one that is only a few centimetres off, or about 10 cm off and turned by about 1° as well. Of rooms saved 2 s and 12 s before and moved on purpose, on recorded drives, these still passed: moved along x or y, 40% by 5 cm, 9 of 3380 by 10 cm, 1 of 3380 by 14 cm and none by 20 or 30 cm; turned about the sensor, 39% by 0.5°, 4 of 1690 by 1° and none by 2°, 3° or 5°; both, 7% by 10 cm and 1°, and 1 of 6760 by 20 cm and 2°. Where the walls run at 45° to x and y, more pass that are moved along the walls or across them: 70% by 5 cm, 2% by 10 cm, 16 of 3380 by 14 cm, 2 of 3380 by 20 cm and none by 30 cm. Of the rooms that lay right and matched at 65%, 12 of 715 were dropped because the moved or turned scans matched better. The scans are moved and turned along the floor plane only, so the comparison does not tell a room that is too high or too low: 1316 of 1690 rooms passed that were 10 cm too high or too low, and 1025 of 1690 by 20 cm.
- **Without storage,** because it is blocked, full or fails, the room works as described above and is not kept; the console says so once.
- **Off** in a frame that moves with the robot, where the controls are disabled and read "Needs odometry". With "Room" switched off no picture is read, nothing is added, and the points are kept.

Reading the video back is timed. When it takes more than 4 ms on average over the last ten times, it is done for every second scan, over 8 ms for every third, and so on. The points do not depend on it. `navDebug.layout3d.pictureReader` has `readMs` and `scansPerRead`.

A room takes about 95 MB in the worker, whatever its number of points, and 20 MB in the page and again on the graphics adapter. The worker allocates its part when the room is first possible: at the first message for a frame fixed to the floor with the floor's height known and "Room" on. The page allocates its part with the first points. If the worker cannot allocate it, there is no room and the scan is shown as before. While a saved room is compared the worker holds a second one.

### Packed scans

The worker opens the scan topic with `?format=packed`. WebSRV then sends each scan as one packed message: a header, then x, y and z as 16-bit steps of 2 mm or more from the point before, then every other field at its full width, with the bytes of equal weight together and the body compressed. The header gives the size of a step. A decoded coordinate is within half a step of the published one, and all other values are the same.

- **Which form:** each binary message is looked at by itself. One that starts with `PCPK` is packed. Any other is read as a plain PointCloud2.
- **A WebSRV that doesn't pack:** when the first scan of a connection is plain, the worker leaves it out, closes the connection and at once opens the topic with `?compress=false` instead. It keeps that connection until it is lost, and then asks for packed scans again. WebSRV before 4.4.1 compresses plain scans for each viewer when the address lacks `compress=false`, which is too slow for 10 scans a second. A plain scan after a packed one is a cloud that WebSRV could not pack; the connection stays.
- **A browser that can't inflate:** without `DecompressionStream` for `deflate-raw` the worker opens the topic with `?compress=false` from the start.
- **Other pages** don't ask for packed scans.
- **Decoding** runs in the worker. A compressed body is inflated with the browser's `DecompressionStream`, a few kilobytes at a time, and rejected as soon as it is longer than the header says. A header that promises more than its body can inflate to is rejected before anything is allocated for it. Scans are kept in the order they came.
- **Confirmation:** the worker sends `{"ack":{"sec":…,"nanosec":…}}` with the scan's stamp once a packed scan is decoded. WebSRV sends no further scan while two are unconfirmed. A packed scan that is rejected is confirmed too, one with more than 1,048,576 points or 64 MiB of body among them. When its stamp can't be read, or the message is too short for the mark, the worker closes the connection, which opens again after a second. Plain scans are not confirmed.
- **Timing:** `open` with `timing: true` adds `timing=true` to the address. The worker then sends a ping every second and reports each scan's size as received, whether it was packed, when it arrived, when it was decoded, and when WebSRV received and wrote it. The page doesn't ask for this.

### Load

The scan stream is open only while the layout is shown and the page is visible. The page uses `fusion/lidar`, or `lidar/points` when only that one is published.

| Level | Largest pixel density | Glow | Room points |
|---|---|---|---|
| 0 | 2 | Yes | All |
| 1 | 1.5 | Yes | All |
| 2 | 1 | Yes | All |
| 3 | 1 | No | All |
| 4 | 1 | No | Half |

The page starts at level 0 and goes to the next level that looks different on the screen when frames take more than 33 ms on average for two seconds. It never goes back. The first 5 seconds after the layout is shown, or after the page becomes visible again, are not measured. At level 4 every frame is drawn. At the other levels, when frames are 33 to 40 ms apart, seven frames are left undrawn: if they still come 1/30 s apart, that is the refresh interval of the display, and the limit becomes 1.1 times that interval until the layout or the page is hidden. `?quality=` holds a level.

Without WebGL 2, while the context is lost, or when a shader does not compile, the page shows the side by side layout with a note, and the saved layout stays 3D. The same happens, until the page is loaded again, when the 3D modules do not load, or when starting or drawing the view throws an error.

### Robot model

The robot is a plate as large as the footprint with an arrow toward its front, and a box at the module's place and height. When the device serves `/models/robot.json`, that model is drawn instead:

```json
{
  "binary": "robot.bin",
  "offset": [0, 0, 0],
  "yaw": 0,
  "parts": { "body": { "v": [0, 1200], "i": [19200, 3600], "e": [33600, 800] } }
}
```

`binary` is an address relative to the description. `offset` in metres and `yaw` in radians place the model from the floor under the module, x forward, y left and z up. Each part gives `[byte offset, count]` into the little-endian binary: `v` for vertices of four 32-bit floats (x, y, z and a tone), `i` for unsigned 32-bit triangle indices and `e`, optional, for points along the edges, laid out as vertices. Byte offsets are multiples of four. Tone 0 is the body, 1 the sensor module and 2 a dark part.

## Service Status

```mermaid
stateDiagram-v2
    [*] --> Live: All services running
    Live --> Degraded: Some services down
    Live --> Replay: Playback started
    Degraded --> Live: Services restored
    Replay --> Live: Playback stopped
    Live --> Stopped: All sensors stopped
    Stopped --> Live: Services started
```

**Status Indicators:**
- **Green** - Live Mode (all critical services running)
- **Amber** - Degraded Mode (some services down)
- **Blue** - Replay Mode (MCAP playback active)
- **Red** - Stopped (all sensors stopped)

## Notifications

Every page reports outcomes through `window.showToast(message, level)`, defined
in `js/toast.js` and loaded ahead of `navbar.js` on all pages. It replaced
`alert()`, which blocked the page until acknowledged, rendered unstyled and
outside the theme, and could show only one result at a time — a second failure
had to wait for the first to be clicked away.

Four levels drive the accent colour, the ARIA role and how long a toast lives:

| Level | Lifetime | Role | Used for |
|-------|----------|------|----------|
| `success` | 5 s | `status` | A save applied, signing out of Studio |
| `info` | 5 s | `status` | Nothing to do — the file already held these values |
| `warning` | 10 s | `alert` | Applied with a caveat — saved but the unit did not restart |
| `error` | until dismissed | `alert` | Nothing was applied, or the request failed |

An error carries detail the user has to act on — a rejected save names every
refused key and why — so it waits to be dismissed, as `alert()` did. Toasts
stack rather than replace, so several failures in a row each stay readable
instead of overwriting one another. A bulk dismiss appears once three are
showing.

Surviving an open modal `<dialog>` takes two separate things, and several
callers report from inside one — the MCAP file browser and the play options
modal among them.

*Painting.* A modal dialog renders in the browser's top layer, above every
ordinary stacking context, so a plain fixed toast is painted behind it whatever
its `z-index`. The container is a **popover**, which shares that top layer.

*Interaction.* `showModal()` additionally makes everything outside the dialog's
subtree **inert**, and inert content cannot be clicked. A popover parented to
`<body>` is therefore visible above an open dialog but its dismiss button does
nothing — which strands an error toast, because errors wait to be dismissed.
The container instead follows the topmost modal dialog, moving inside it while
one is open and back to `<body>` when it closes, so it stays in the non-inert
subtree. A `MutationObserver` on the `open` attribute catches a dialog opened
*after* a toast is already showing, and re-enters the top layer so the dialog
does not paint over it.

Browsers without popover support fall back to fixed positioning, correct
everywhere except on top of an open dialog.

Styling lives in `css/theme.css` and uses the existing `--color-status-*`
tokens, so toasts follow light, dark and auto themes with no extra work.

## Theme System

The WebUI supports light and dark themes via CSS custom properties:

```mermaid
flowchart LR
    USER[User Preference] --> TM[Theme Manager]
    SYS[System Preference] --> TM
    TM --> CSS[CSS Variables]
    CSS --> UI[UI Components]
    TM --> LS[Local Storage]
```

Theme selection follows priority: user preference > system preference > default (light).

## Browser Requirements

- **WebCodecs API** - Hardware H.264 decoding (Chrome 94+, Edge 94+)
- **WebGL 2.0** - Three.js rendering
- **WebSockets** - Real-time streaming
- **ES6 Modules** - Native module support
- **Popover API** - Toast notifications above modal dialogs (Chrome 114+, Edge
  114+); older browsers fall back to fixed positioning

## Deployment

The WebUI and WebSRV are deployed together:

1. **WebUI** - Static files served from `--docroot` directory
2. **WebSRV** - HTTPS server on port 443 (HTTP redirects from 80)

Default locations:
- `/usr/share/webui` (system, read-only)
- `/home/torizon/webui` (user customizations)
- `/usr/local/share/webui` (local installs)

Configure via `/etc/default/webui` with `DOCROOT` variable.

## Related Documentation

- [WebSRV Architecture](https://github.com/EdgeFirstAI/websrv/blob/main/ARCHITECTURE.md)
- [EdgeFirst Documentation](https://doc.edgefirst.ai/)
- [TESTING.md](TESTING.md) - Testing procedures
