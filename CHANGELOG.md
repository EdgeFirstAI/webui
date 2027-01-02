# Changelog

All notable changes to EdgeFirst WebUI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- A Navigation page and home tile (EDGEAI-3065). The page shows the camera video with the planned path and goal drawn on the floor, beside a top-down map of the costmap ahead of the module: floor seen as free, floor remembered as free, obstacles, tracked people and the plan. A click on the map or on the floor in the video sets the planner's goal, and banners report the planner state, an incomplete path and an obstructed sensor. The page needs the EdgeFirst costmap and planner services and a websrv with the navigation goal route. The web UI and websrv have no authentication, so anyone who can reach the unit on the network can set the goal: keep the unit on a closed private network until authentication is added (EDGEAI-3229).
- The Navigation page follows a map that stays fixed to the floor while the robot moves (EDGEAI-3227). The map is drawn with the robot's heading up, the robot marker is placed from the pose the costmap sends with each map, and the path, goal and video clicks use the floor height the map carries. The simulated data gains a scene with a robot turning a corner.
- The Navigation page shows why the planner changed or stopped its path (EDGEAI-3227). The state banner reads the reason the planner sends, such as "Rerouting around person", "Goal blocked by person" or "No way through: blocked by an obstacle", with a second line when unseen floor lies ahead on the path. The page reads the planner and costmap status messages in their layout with reasons as well as the released one.
- The Navigation page shows what the robot's controller is doing (EDGEAI-3241). A line under the planner's banner names the mode of the robot (offline, MANUAL, AUTO, HOLD or E-STOP) and the controller's state with its reason, such as "Robot in AUTO · Driving", "Stopped for an obstacle", "Paused until the robot is in AUTO" or "Paused: driven from the transmitter". While the controller will drive to a goal, the goal hint says so. The line is absent on a unit without the controller service, and the simulated data carries a controller status.
- The Navigation page has a Preview and Drive switch for the robot's controller (EDGEAI-3241). In Preview the path to a goal is planned and shown and the robot is not driven; switching to Drive drives the robot to the goal it holds and to each goal set afterwards. The switch shows the mode the controller reports, so every open page agrees, and is absent while the controller reports none. A mode the controller does not report three seconds after it is asked for is flagged, and of several asked for in quick succession the last one is the one sent last. In Preview the line under the banner reads "Preview: the path is not driven". The simulated data answers the switch.
- The Navigation page has a Stop button for the robot's controller (EDGEAI-3241). Stop holds the operator's stop: the robot stops and the drive to its goal ends. Stop only ever stops, however often it is clicked, and is on the page whether or not the controller reports its status; a stop the controller does not report as held three seconds after the click is flagged, even when its request is still unanswered. While the stop is held the line under the banner reads "Stop held by an operator" and a separate "Release stop" button is shown, on every open page; after the release a new goal is needed to drive again. A Stop clicked while a release is on its way is sent again after it, so the stop is what stays.
- A request the Navigation page sends to the unit, such as a goal, a mode or a stop, fails when it is not answered within ten seconds, so that one that stalls is reported and does not hold up the next (EDGEAI-3241).
- A Navigation Settings page and tile under Settings (EDGEAI-3231). The page sets how the module is mounted (height above the floor, headroom), the size of the robot (radius, preferred distance from obstacles, free radius round it), the reach and memory of the map, and the planner's goal range, field of view and path options. It checks each value against what the costmap and planner services accept before saving, saves only the values that changed, and says which service a save restarts. The tile is shown when the costmap service is enabled.
- The LiDAR page opened with `?timing=true` measures its point cloud stream. `window.streamTiming.report()` gives, for each scan, when websrv received and wrote it and when the page received, decoded and drew it, with the offset between the device and browser clocks, frame intervals, long tasks and memory. Without the parameter the page is unchanged. The websrv times need a websrv that supports `timing=true`.

- The planned path over the camera on the Navigation page is animated. It has bright edges and a soft glow, and pulses move along it toward the goal while the planner is following it. A new route sweeps out from the robot while the old one fades to blue. Remembered floor keeps its dashes and the part being replanned stays faded. The path is drawn still when the system asks for reduced motion, and as a flat ribbon in a browser without WebGL 2.

- A 3D layout on the Navigation page, chosen under Layout or with `?layout=3d`. It shows the robot, the live LiDAR scan, the floor map, the goal and the planned path, point for point as published, with the path view inset and a button to swap the two. It has Chase, Above and Close-up viewpoints; dragging orbits, the wheel or a pinch zooms, and a click on the floor sets the goal. A trail shows where the module has been when the map is fixed to the floor, a wave through the points shows that new scans arrive, and a legend explains the colours. The LiDAR stream is open only while this layout is shown. Detail is lowered when frames take more than 33 ms on average, not counting the first seconds and the refresh interval of a 30 Hz display, and `?quality=0` to `4` holds a level. A robot model is drawn when the device serves `/models/robot.json`. Without WebGL 2, or when the 3D view cannot start, the page shows the side by side layout and says so. The simulated data gains a whole LiDAR scan.

- People in the 3D layout of the Navigation page are red surfaces and points, in 3D and see-through over the camera, where the path passes behind them. Labels that reach the floor, a wall or furniture near a person are taken off, points of the person that were missed are added, and a person the camera misses is kept for up to 1.2 s. A red ring on the floor shows the label radius, the `person` entry of fusion's `CLASS_RADIUS` or 0.5 m when it is not set; "Label radius" turns the rings off. "Labels as published" shows the labels as fusion sends them. The simulated data gains scenes with a person beside a chair, a person in front of a wall, two people 0.6 m apart and a person the camera misses for a second.

- The room stays on screen in the 3D layout of the Navigation page: surfaces the LiDAR has hit in three scans are kept as points in the camera's colours, soft blue where the camera has not looked, and brighter where they reflect more. People are left out. "Room" hides it and "Clear room" empties it; it is also emptied when the map starts again or the odometry jumps, and holds up to 1.2 million points. It needs a map that is fixed to the floor. The room is a picture: the planner, goals and alerts do not use it. The simulated data gains scenes with a drive through a room, a person walking through one and a jump of the odometry, with walls in the simulated picture.

- A point of the room in the 3D layout of the Navigation page is removed once the LiDAR sees past it in five scans in a row, so people the camera did not label leave nothing behind. Where the LiDAR does not look, or gets no return, the room stays as it is. A saved room does not bring removed points back.

- The room in the 3D layout of the Navigation page comes back when the page is loaded again. It is saved in the browser every 10 s, when the page is hidden and when it is left, one room for each device, for up to a day. A saved room is used only for the same map and only when the first three scans match it; otherwise it is deleted. "Clear room" deletes the saved room too. Without browser storage the room starts empty, as before. The status of the simulated costmap says when its map began.

- The Fusion settings page has a "Class radius" field. It sets the radius in metres around each detected object within which LiDAR points take its class, as comma-separated `label=metres`. Empty uses the default, `person=0.5`, and `none` turns it off. A value the fusion service would refuse is not saved, and the reason is shown under the field. It needs a fusion service with the `CLASS_RADIUS` setting.

### Changed

- The Navigation page opens in the 3D layout when the browser has no saved layout for it. A layout that was saved, and one named with `?layout=`, are used as before; `?layout=split` opens the map beside the camera view. Without WebGL 2 the page shows side by side.
- The 3D layout of the Navigation page receives its LiDAR scans packed and compressed from a WebSRV that offers it, at a fraction of the size. Coordinates are within 1 mm of the published ones up to 65 m from the sensor. With a WebSRV that doesn't pack scans, or in a browser that can't inflate them, it receives plain scans without compression, as before; with such a WebSRV it makes a second connection for that.
- People are red instead of orange in every view of the Navigation page.
- The LiDAR page and the camera page's LiDAR overlay draw round points that are larger when nearer and sharp on high-density screens, up to a pixel ratio of 2.
- Distance colours on the LiDAR page span a fixed 0 to 30 m, as on the camera page, instead of the distance of each scan's farthest point.
- The camera page draws LiDAR points with WebGL over the video, under the bounding boxes instead of over them. Nearer points cover farther ones, instead of later points covering earlier ones, and points less than 1 cm in front of the camera are not drawn. A point centred just outside the image shows only the part of its dot inside the image, or nothing on a GPU that discards points by their centre. The `camera-lidar-overlay` canvas is removed.
- The camera page draws its video at the displayed size times the screen's pixel ratio, from 1920×1080 up to 3840×2160, instead of always at 1920×1080.
- The LiDAR page keeps its point buffers from scan to scan instead of creating new ones for each.

### Fixed

- Cluster and Track ID modes on the LiDAR and Radar pages colour IDs of 2147483648 and above instead of drawing them grey.
- Points hidden by the Noise and Ground filters on the LiDAR page return at once on a change to Distance or Fixed mode.
- The Model settings page describes the empty `DELEGATE` choice as "Automatic" and no longer as "CPU only". With it, the model service runs a `.tflite` model on the NPU if it can, otherwise on the CPU, and a `.dvm` model on the Ara240.

## [4.8.1] - 2026-10-21

### Changed

- PointCloud2 field datatype codes come from one table in `src/js/vocabulary.js`, mirroring `edgefirst-schemas` `sensor_msgs::point_field`, instead of constants local to the parser. A unit test checks the table against a snapshot of the schemas v4.0.0 values, and `.github/scripts/vocabulary.sh --check` checks the snapshot against that release (EDGEAI-2200).

### Fixed

- The camera page LiDAR overlay and the LiDAR page request `lidar/points`, `lidar/clusters` and `fusion/lidar` with `?compress=false`. With permessage-deflate on, websrv delivered fewer than 10 clouds per second, so the overlay lag grew by about 85 ms every second until playout stopped waiting for it and the overlay disappeared; uncompressed, the lag stays at about 140 ms. websrv 4.4.1 also skips compression for these topics.
- The LiDAR overlay recovers when websrv closes a stream whose Zenoh subscriber ended (websrv 4.4.1): the socket reconnects with a new subscriber instead of staying open without data.

## [4.8.0] - 2026-10-07

### Added

- A view-only Mirror option (Off, Horizontal, Vertical, Both) on the camera, LiDAR and radar pages (EDGEAI-2021). The camera page mirrors the video and all overlays together; the LiDAR and radar pages mirror the drawn scene. Sensor data is not changed, labels stay readable, and the choice is remembered per page across reloads.

### Removed

- The Mirror settings on the LiDAR and radar service configuration pages (EDGEAI-2021). Saving either page comments out a legacy `MIRROR` entry, so a publisher that still reads it stops mirroring.

## [4.7.0] - 2026-10-05

### Added

- The camera page can draw radar targets over the video ("Radar Points"), projected with the radar and camera extrinsics from `/tf_static` and drawn for the radar sample nearest the displayed frame. Points are coloured by a fixed colour from a colour picker, by range, by speed (approaching blue, receding red) or by power or RCS when the radar publishes them. The colour mode and colour are remembered across reloads. The overlay is offered once websrv has seen `radar/targets` in its periodic topic sampling, including from a publisher started by hand or a replay, and is withdrawn when the topic has been gone for a full sampling cycle; on websrv without `/api/topics/status` it is offered while radarpub is enabled.

### Changed

- The camera page offers the LiDAR overlay only once websrv has seen `lidar/points` in its periodic topic sampling (on websrv without `/api/topics/status`, while lidarpub is enabled). A LiDAR or radar overlay that is on is turned off and hidden when its topic has been gone for a full sampling cycle.

### Fixed

- Turning a camera page overlay off while its connection was waiting to reconnect no longer leaves a second connection running when the overlay is turned back on.
- LiDAR, radar and model overlays are still drawn when the displayed video runs several seconds behind them (as on a loaded client): their buffers now keep what the displayed frame can reach, up to about 6 s for LiDAR and model results and 10 s for radar, instead of a fixed number of samples (about 3.5 s).

## [4.6.0] - 2026-10-05

### Changed

- Camera, segmentation and combined pages draw each overlay for the frame it belongs to: model results by exact frame stamp (held across frames the model skipped), LiDAR and radar by nearest acquisition stamp. The video waits only as long as the slowest enabled overlay needs (at most 1 s), and the camera page returns to live when its overlays are off.
- 4K tile mode builds each frame only from tiles of the same frame; when a tile is lost the frame is shown after 100 ms with that quadrant keeping its previous picture, instead of the frame being dropped. A frame that arrives while the 15 fps merge limit is in effect is held for the next slot instead of being dropped, so a newer complete frame is preferred over an older partial one, and the limit now gives 15 fps rather than about 11.
- When the playout delay is longer than the held frames span, the video shows the oldest held frame instead of dropping it, so the effective delay shrinks rather than the video freezing.
- Vendored libraries updated: three.js r152 → r186 (its addons, previously a mix of r152 to r170, now all r186), three-spritetext 1.8.2 → 1.10.0, Leaflet 1.7.1 → 1.9.4, @foxglove/cdr 3.3.0 → 3.5.1, Tailwind CSS Play CDN build 3.4.5 → 3.4.17, daisyUI 3.7.5 → 3.9.4, the tinyworldmap offline map to its 2024-04-27 data (adds lakes and US, Australian and Canadian state borders; 1.27 MB → 643 KB), and the Font Awesome stylesheet on the GPSD and Services settings pages 6.0.0-beta3 → 7.3.1. three.js is now served as `js/three.js` and `js/three.core.js`.

### Fixed

- The video could flicker between pictures about a second apart when decoded frames reached the page out of order; a frame older than the one shown is now discarded.
- In 4K tile mode, one tile stream running more than 2 s behind the others was taken for a clock step and kept resetting the merge.
- Decoded video frames could carry the next frame's timestamp when the decoder had more than one frame in flight.
- Bounding boxes and LiDAR dots no longer stay on screen after detections or points stop.
- Overlays recover without a reload after the device clock is stepped.
- Radar distance and speed labels on the combined page follow the radar sample matched to the displayed frame.

### Added

- Recording details show the duration without clock steps and how many were excluded.
- The recordings list marks recordings the server is still scanning with "Scanning…" (`recordings-list-scanning`) and refreshes every 2 s until the scan finishes; their details show "Scanning…" for the duration (`recordings-details-scanning`).
- `window.overlaySync` reports the displayed frame stamp, playout delay and per-overlay stamp offsets on the camera, segmentation and combined pages for automated checks.
- Unit tests for the stamp, buffer, playout, frame and tile modules, run with `node --test "tests/unit/*.test.mjs"`.

### Removed

- `TemporalSync.js`, replaced by `FrameSync.js` and `PlayoutClock.js`.

## [4.5.0] - 2026-09-16

### Removed

- Nine configuration controls that wrote keys no service reads: the LiDAR
  page's Zenoh Wait Before Drop; the Fusion page's Radar Input Topic,
  Occlusion Angle Limit and Occlusion Range Limit; and the Model page's
  `ENGINE`, `TRACK_HIGH_CONF`, `MASK_COMPRESSION`,
  `VIV_VX_ENABLE_CACHE_GRAPH_BINARY` and `VIV_VX_CACHE_BINARY_GRAPH_DIR`.
  These were inert while WebSRV could only rewrite keys already present in
  a file; WebSRV 4.2.0 appends absent keys, so each had begun writing a
  dead line into `/etc/default/*` on every save.
- The Model page's commented-out `DECODER_MODEL` control, and the live
  fetch line that populated it. Model has no such option.

### Added

- Thirty-eight settings the services accept that no page exposed. Camera
  gains JPEG quality and the two 4K tiling settings. LiDAR gains sensor
  type, mirroring, and new Ground Filtering, Clustering and Robosense
  sections. Model gains the TFLite delegate, track score, class filter and
  SSD mode. Radar gains mirroring and the frame transforms. Fusion gains
  its engine, the model decoder, threshold, grid size and polar settings,
  logits, background index, maximum model age, the occupancy grid and 3D
  box sources, and the four tracking controls. Recorder gains recording
  duration and hostname stripping, and now exposes every option it accepts.
- Sensor Type on the LiDAR page, which selects between the Ouster and
  Robosense settings the page already showed but never let anyone switch
  between.

### Changed

- Every control's key, type, allowed values and default now come from the
  service's own `clap` argument definitions rather than from the shipped
  `.default` file, which can lag behind the code.
- Leaving a control blank means "use the service default". Blank posts
  `KEY=""`, which every service treats as unset, so the default applies.
- Fusion settings page (`config/fusion`) now matches the fusion service
  environment file: late-fusion PCD and vision topics, optional BEV fusion
  model pipeline (shown only when `MODEL` is set), and Zenoh options. A single
  **Late fusion input** control sets radar vs LiDAR PCD topics and
  `BBOX3D_SRC` (EDGEAI-733). Removed invalid occlusion limits and the
  nonexistent `RADAR_INPUT_TOPIC` field; saves use correct env key names for
  WebSRV.

## [4.4.0] - 2026-09-07

### Fixed

- Configuration pages reported a successful save when the service had failed
  to restart. WebSRV writes the file before attempting the restart, so a
  failed restart arrives as `restart_error` on an HTTP 200; the pages checked
  only `response.ok` and so announced success for a service that was down.
  The restart failure and its systemd detail are now shown.
- `camera.html`, `fusion.html` and `radarpub.html` gave no feedback at all on
  a successful save — the success branch was empty — and `model.html` and
  `recorder.html` showed nothing on success either. All seven pages now
  report the outcome.
- A failed save said only "Error saving configuration". The per-key reasons
  WebSRV returns under `rejected` — an invalid key, a value carrying a
  control character, a refused loader variable — are now listed, along with
  the note that the file was left unchanged.
- A missing configuration file (404) and a server error (500) were reported
  with the same generic message as a rejected value. Each is now described,
  and a 404 lists the paths that were tried.
- A save that never reached the server, or hung, left the "Saving
  configuration..." overlay up indefinitely. Requests now time out after 30
  seconds and always clear the overlay.

### Added

- `js/configSave.js`, a shared save path for the seven service configuration
  pages. It performs the request, parses the JSON body WebSRV returns for
  every outcome, and hands the page a single message to display.
- Keys that WebSRV appended because they appeared nowhere in the
  configuration file, active or commented, are named in the save message.
  A key that matches nothing usually means the settings page and the service
  disagree about a variable's name.
- `js/toast.js`, a shared notification bar used across the whole WebUI.
  `window.showToast(message, level)` shows a card below the navbar in one of
  four levels: `success` and `info` clear after 5 seconds, `warning` after
  10, and `error` stays until dismissed, since a failed save names the keys
  the user has to correct. Toasts stack rather than replace, so several
  failures in a row each stay readable, and a bulk dismiss appears once
  three are showing. Styling follows the existing
  `--color-status-*` theme tokens, so it tracks light, dark and auto.

### Changed

- The pages no longer send `fileName` themselves. `saveServiceConfig` derives
  it from the service name it is already given, so it cannot disagree with
  the `{service}` URL segment — a mismatch that WebSRV now rejects with 400.
- Every `alert()` in the WebUI is now a toast. `alert()` blocked the page
  until it was acknowledged, rendered outside the theme, and could show only
  one result at a time — a second failure had to wait for the first to be
  clicked away. This covers all seven configuration pages, the services page,
  recording start and stop, MCAP playback and deletion, and the switch back
  to live mode. `confirm()` is unchanged: it asks a question the code
  branches on, which a toast cannot do.
- Configuration pages now colour the save outcome by its severity. The
  `level` that `saveServiceConfig` had been returning since it was added was
  discarded by every caller, so a failed restart looked the same as a clean
  save.
- The MCAP dialog's own toast implementation is gone, replaced by the shared
  one. It was bottom-centred, hardcoded to a dark palette regardless of
  theme, and had no notion of severity.
- Two messages were never shown at all: signing out of EdgeFirst Studio and
  cancelling its login dialog both called `window.showToast` behind a
  `typeof` guard, and nothing ever defined it. Both now appear.
- A failed MCAP delete names the file. "Error deleting file" alone did not
  say which one, which matters when several are deleted in succession.

### Removed

- Bulk delete in the MCAP recordings dialog, along with its Select All
  checkbox, per-row checkboxes and selection count. It was a placeholder
  rather than a working implementation. Recordings are deleted one at a
  time until it is built properly; per-file delete, upload and playback
  are unaffected.

## [4.3.0] - 2026-09-02

### Added
- Radar page (`grid.html`) controls matching the LiDAR viewer: a Source
  dropdown (Radar Targets, Radar Clusters, Fusion Radar), a Colour dropdown
  whose Speed, Power, RCS, Cluster, Vision Class, Track ID and Instance ID
  modes appear only when the stream carries the field, and an Elevation
  toggle that lifts points off the grid plane by their `z` value.
- "Radar Unavailable" overlay and per-source hint banner when the selected
  radar stream is not publishing.
- `pointColors.js` shared colour helpers (Turbo, distance, cluster ID,
  diverging speed, theme-aware fixed colour) used by both the LiDAR and
  Radar pages.

### Fixed
- Radar page never drew the radar point cloud: the grid renderer was
  initialised with point drawing disabled, so only the polar grid appeared
  even while `radar/targets` was publishing.

### Changed
- Radar points render as a single `THREE.Points` cloud with round 8–9 px
  sprites (versus 3–4 px on the LiDAR page) so sparse radar returns stand out.
- Polar grid lines are lighter and semi-transparent with fainter half-metre
  rings, the fan spans ±70° so bearing labels sit on 0°, ±20°, ±40°, ±60°,
  range labels every 2 m, and the camera frames the full 0–20 m fan.
- Radar page background and grid colours follow the light/dark theme.

## [4.2.0] - 2026-08-31

### Changed
- Camera config Mirror dropdown defaults to **Both** (vflip+hflip) for the
  upside-down Maivin/Raivin sensor mount.
- Fusion config default radar input topic is `radar/clusters` (no `rt/`
  prefix), matching the hostname-namespaced Zenoh keys from EDGEAI-1396.
  Browser WebSocket URLs stay under `/api/rt/…`; WebSRV maps that HTTP path
  to the bare application key.

## [4.1.1] - 2026-05-25

### Changed

- Migrated `combined.js` and `segmentation.js` from the legacy split `/detect/boxes2d/` + `/detect/mask/` topics to the unified `/model/output/` `Model.msg` published by the EdgeFirst `model` service
- Extracted the camera page's shader-based segmentation overlay into a reusable `segOverlay.js` module that handles both instance (`boxed=true`) and semantic masks
- `combined.js` falls back to `Box.distance` / `Box.speed` (populated by the fusion service in the unified Model.msg) when radar projection data is unavailable
- MCAP recorder config now records `/model/output` in place of `/model/boxes2d` and `/model/mask_compressed`

### Removed

- Legacy parsers `boxes.js` (`Detect.msg`) and `mask.js` (compressed semantic-tensor mask) — superseded by `model.js` parsing the unified `Model.msg`
- `ProjectedMask.js` THREE.js material — replaced by the shader in `segOverlay.js`
- `fzstd.js` zstd decoder — masks are now uncompressed, with compression handled by the WebSocket transport layer
- Orphaned `module.js` WASM/zstd codec shim
- Defensive zstd-encoding throw in `model.js` (the encoding field is always empty in the new schema)

## [4.1.0] - 2026-05-25

### Added

- TemporalSync module for camera-model frame synchronization with an ImageBitmap ring buffer, EMA-based latency estimation, and adaptive buffer sizing
- Camera page integration of TemporalSync to align decoded video frames with model overlays via ROS timestamp correlation
- Temporal sync stats HUD on camera page showing model latency, throughput, and buffer depth (`data-testid="camera-sync-stats"`)
- `onMergedFrame` callback and latest ROS timestamp tracking in SmartVideoManager for tile-mode temporal sync
- Separate `fallbackH264StreamFunc` parameter in `SmartVideoManager.init()` so tile and fallback streams can use different decode pipelines
- `captureFrames` mode and ROS timestamp passthrough (`rosTimeSec`, `rosTimeNsec`) in `stream.js` for ImageBitmap-based frame capture

### Fixed

- Blank tile-mode composites during TemporalSync integration — tiles continue to use canvas-drawing `h264Stream` while only the fallback stream uses `captureFrames`
- ImageBitmap leak in TemporalSync when `releaseCallback` is null (both uncalibrated passthrough and calibrated release paths now close bitmaps)

## [4.0.1] - 2026-03-12

### Fixed

- Replaced hardcoded class 0 = background with dynamic detection via ModelInfo `/model/info/` topic
- Segmentation mask class indices now align 1:1 with bounding box labels (no off-by-one offset)
- LiDAR vision_class mode no longer skips or grays out class 0 unconditionally

### Added

- "Draw Background" toggle on camera and LiDAR pages (hidden by default, shown when background detected)
- ModelInfo singleton subscribes to `/api/rt/model/info/` for label-aware background detection
- Implicit background detection via output_shape class dimension exceeding label count

## [4.0.0] - 2026-03-11

### Added

- Camera page overlay controls for segmentation, bounding boxes, and LiDAR projection
- Model output CDR parser for bounding boxes and instance segmentation masks
- LiDAR cluster noise/ground filter toggles
- Track ID and instance ID colour modes for LiDAR point clouds
- Shared PointCloud2 parser with fusion topic support and dynamic colour modes
- Camera card on home page with missing device config handling
- GitHub Actions release workflow for automated archive and release notes
- Copilot instructions with architecture overview and Playwright testing guide

### Changed

- **Breaking:** Replaced MAIVIN/RAIVIN device-type checks with dynamic service-enabled gating across dashboard, settings, recorder, and status pages
- Unified segmentation into single shader-based toggle
- Smoothstep confidence threshold (0.50–0.65) for segmentation mask anti-aliasing
- Video stream starts immediately without tile probe delay

### Removed

- **Breaking:** Obsolete config pages (detect, segment, webui, vpkui)
- Device-type based service filtering — all services now shown regardless of platform

### Fixed

- Left-right mirroring in 3D LiDAR point cloud view
- Rendering frustum culling issues on camera page
- Correct `rt/model/` topic paths for bounding boxes and segmentation masks
- Vision class colour mode bugs in LiDAR viewer

## [3.8.0] - 2026-02-26

### Added

- Dedicated `/lidar` 3D point cloud viewer with Four colour modes: Fixed, Distance, Cluster, Vision Class
- Theme-aware point cloud rendering (turbo colourmap dark, boosted contrast light)
- "LiDAR Unavailable" overlay when `lidarpub` is enabled but not streaming data
- Fusion warning banner when Cluster or Vision Class mode lacks upstream data
- `data-testid` attributes on LiDAR page elements for automated testing

### Changed

- LiDAR card on home page now shown when `lidarpub` is enabled (configured) rather than only when running
- Home page cards reactively update when service statuses change
- Updated TESTING.md with `/lidar` routes, test IDs, and colour mode documentation

### Removed

- `/combined_lidar` multi-panel view replaced by focused `/lidar` viewer

## [3.7.0] - 2026-02-05

### Added

- ThemeManager for light/dark/auto theme switching with system preference detection
- CSS custom properties system for consistent theming across all pages
- Theme-aware widget components with unified styling
- Neural mesh animated background for dark mode
- Test IDs (`data-testid` attributes) on UI elements for test automation
- TESTING.md with manual testing workflows and Selenium/Playwright examples

### Changed

- Standardized all UI components to use CSS variables instead of hardcoded colors
- Simplified ARCHITECTURE.md with mermaid diagrams, removed implementation details
- Updated README.md with clear project overview and WebSRV relationship
- Improved navbar with theme toggle button and consistent styling
- Enhanced MCAP dialog styling for dark mode compatibility

### Fixed

- Dark mode styling consistency across all pages
- NeuralMesh z-index layering issues
- Widget card hover states and visual feedback

## [3.6.1] - 2026-02-03

### Changed

- Updated license from AGPL-3.0 to Apache-2.0
- Added SPDX license headers and copyright notices to all source files

## [3.6.0] - 2026-02-03

### Added

- EdgeFirst Studio integration UI for MCAP uploads
- MCAP upload to EdgeFirst Studio with real-time progress tracking
- Authentication flow for EdgeFirst Studio (login/logout)
- Upload status indicators and cancellation support

### Changed

- Applied EdgeFirst branding refresh
- Improved XSS protection with consistent sanitization
- Better port handling and validation

### Fixed

- Studio integration auth status and logout functionality
- Upload completion detection
- AGTG uploading improvements

## [3.5.5] - 2025-12-15

### Fixed

- Standardized renderOrder for mask overlays with depthWrite disabled

## [3.5.4] - 2025-12-15

### Fixed

- Corrected renderOrder to ensure mask is always drawn above video

## [3.5.3] - 2025-09-26

### Changed

- Updated /fusion/targets to /fusion/radar and /fusion/lidar endpoints

## [3.5.2] - 2025-09-22

### Fixed

- Model filename display when names contain spaces
- Added fallback to h264 when tiles are not present

## [3.5.1] - 2025-08-06

### Fixed

- Various bug fixes and improvements
