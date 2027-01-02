# Testing Guide

This document covers testing procedures for the EdgeFirst WebUI, including environment setup, manual testing workflows, and future test automation.

## Prerequisites

### Supported Platforms

Testing should be performed on EdgeFirst-supported hardware:

| Platform | Description |
|----------|-------------|
| **Maivin** | EdgeFirst Maivin AI camera platform |
| **Raivin** | EdgeFirst Raivin radar+camera platform |
| **i.MX 8M Plus EVK/FRDM** | NXP evaluation kit or freedom board |
| **i.MX 95 EVK/FRDM** | NXP evaluation kit or freedom board |

### Required Components

Testing the WebUI requires both the frontend and backend running together:

```mermaid
flowchart LR
    subgraph Target["Target Device"]
        WS[WebSRV]
        WUI[WebUI Files]
        SVC[Perception Services]
    end

    subgraph Host["Test Machine"]
        BR[Web Browser]
    end

    BR <-->|HTTPS| WS
    WS --> WUI
    WS <--> SVC
```

## Environment Setup

### 1. Start Perception Services

The WebUI requires EdgeFirst Perception services to be running and publishing data. See the [EdgeFirst Perception Topics](https://doc.edgefirst.ai/test/perception/topics/) documentation for details.

**Core services:**

```bash
# Check service status
sudo systemctl status camera model

# Start core services
sudo systemctl start camera
sudo systemctl start model
```

The `model` service should be configured with a detection or segmentation model. See the EdgeFirst documentation for model configuration.

**Optional services (hardware-dependent):**

```bash
# Radar (requires Raivin)
sudo systemctl start radarpub

# Lidar (requires Ouster or Robosense LiDAR)
sudo systemctl start lidarpub

# IMU (requires Maivin or Raivin)
sudo systemctl start imu

# GPS/GNSS (requires Maivin or Raivin)
sudo systemctl start navsat

# Sensor fusion (requires radarpub or lidarpub running)
sudo systemctl start fusion
```

### 2. Configure WebSRV

Ensure WebSRV is configured to serve the WebUI:

```bash
# Check current configuration
cat /etc/default/webui

# Verify DOCROOT points to WebUI location
# Default: /usr/share/webui
# Custom: /home/torizon/webui or /usr/local/share/webui
```

### 3. Start WebSRV

```bash
# Start the webui service (includes websrv)
sudo systemctl start webui

# Check status
sudo systemctl status webui

# View logs for troubleshooting
sudo journalctl -u webui -f
```

### 4. Access WebUI

From a browser on the same network:

```
https://<device-hostname>.local
# or
https://<device-ip-address>
```

Accept the self-signed certificate when prompted.

## Manual Testing Workflows

### Home Page Verification

1. Navigate to the home page (`/`)
2. Verify the visualization cards are displayed
3. Confirm device-specific features appear (radar on Raivin)
4. Test navigation to each visualization page

**Expected behavior:**
- Cards display with icons and descriptions
- Theme toggle works (light/dark)
- Status bar shows service health

### Camera Stream Testing

1. Navigate to Camera view (`/camera`)
2. Verify H.264 video stream displays
3. Toggle each overlay on/off via the control panel:
   - **Segmentation**: Toggle on, verify mask overlay appears
   - **Bounding Boxes**: Toggle on, verify boxes with labels/confidence
   - **LiDAR Points**: Toggle on, verify projected points appear
   - **Radar Points**: Toggle on, verify projected radar targets appear on the objects they belong to
4. Test LiDAR overlay color modes (Distance, Cluster, Vision Class, etc.)
5. In Cluster mode, test Noise/Ground filter checkboxes
6. Test radar overlay colour modes: Fixed (the colour picker appears and changes the dots), Range, and Speed, Power and RCS when the radar publishes those fields
7. Reload the page and verify the radar colour mode and fixed colour are restored and the radar toggle starts off, like the other overlays
8. With the radar overlay on, stop the radar publisher (`sudo systemctl stop radarpub`): within about 20 s (websrv reports the topic gone once it has not been seen for 15 s, sampled every 10 s, and the page polls every 5 s) the Radar Points section hides and the overlay stops (`radar` leaves `window.overlaySync.streams`). Start it again (`sudo systemctl start radarpub`): the section returns once websrv's next sampling cycle sees the topic (up to about 15 s) with the overlay off. A radarpub started by hand outside systemd also shows the section. The LiDAR Points section follows `lidar/points` the same way. On websrv without `/api/topics/status` (4.3.0 and older) the sections follow `systemctl enable`/`disable` of radarpub and lidarpub instead, within about 5 s
9. Verify tile upgrade: if 4K tiles are available, video should upgrade automatically

**Expected behavior:**
- Video renders smoothly without artifacts
- Overlay toggles show/hide each layer independently
- Bounding boxes track objects correctly
- Labels show class names and confidence
- LiDAR points are round, larger when nearer, sharp on a high-density screen, and lie under the bounding boxes
- LiDAR points stay on the same objects when the view is mirrored and when the window is resized while streaming
- The video stays sharp at a browser zoom of 80%, after a resize, and after the window moves to a screen with another pixel ratio
- LiDAR points in cluster mode: noise (id=0) renders grey, not a hue color
- In non-cluster modes, noise/ground points are NOT filtered even if checkboxes were unchecked
- Radar points are larger than LiDAR dots; turning the radar overlay off clears them and removes `radar` from the statistics box, and `window.overlaySync.radarDeltaMs` becomes `null`
- With the radar overlay on, `window.overlaySync.radarDeltaMs` stays within half the radar period plus 10 ms (37.5 ms at 18 Hz)
- `radarDeltaMs` and `lidarDeltaMs` stay non-null even when `streams.radar.lagMs` or `streams.lidar.lagMs` is below -3000 ms (the displayed video several seconds behind the sensor); `window.overlaySync.horizonMisses` stays 0 unless the lag exceeds about 10 s for radar or 6 s for LiDAR
- If tiles are available, video upgrades to 4K and the old fallback texture is disposed
- In 4K tile mode the video keeps moving (up to the merge limit of one frame per 60 ms, 15 fps from 30 fps tiles) even when tiles are lost; a lost tile leaves its quadrant showing the previous picture for that frame

### Combined View Testing

1. Navigate to Combined view (`/combined`)
2. Verify three panels display: video, segmentation, radar grid
3. Check segmentation mask aligns with video
4. Confirm radar points update in real-time

**Expected behavior:**
- All three streams synchronized
- Mask colors match object classes
- Grid shows occupied cells

### 3D LiDAR View Testing

1. Navigate to LiDAR view (`/lidar`)
2. Verify "LiDAR Unavailable" message shows when `lidarpub` is not running
3. Test orbit controls (drag to rotate, scroll to zoom)
4. Verify point cloud renders with colour mapping
5. Test colour mode selector: Fixed, Distance, Cluster, Vision Class
6. Check fusion warning appears when Vision Class or Cluster selected but service unavailable
7. Test cluster filter toggles: uncheck Noise to hide noise points, uncheck Ground to hide ground points
8. Verify toggles only appear in Cluster colour mode
9. Verify toggle state is preserved when switching modes

**Expected behavior:**
- LiDAR card only appears on home page when `lidarpub` is enabled
- "LiDAR Unavailable" overlay when `lidarpub` is enabled but not running
- Smooth 3D navigation with orbit controls
- Points are round, larger when nearer, and sharp on a high-density screen
- Distance mode: Turbo colourmap over a fixed 0 to 30 m; the colour of a still object does not change from scan to scan
- Memory in the browser's task manager stays steady over 10 minutes of streaming
- Fixed mode: Single colour (lavender dark / deep purple light)
- Cluster mode: Distinct colours per cluster ID (requires cluster topic)
- Vision Class mode: Segmentation mask colours per class (requires fusion topic)

### Stream Timing Testing

1. Open `/lidar?timing=true` with the LiDAR publishing
2. After about 5 s, run `window.streamTiming.report()` in the browser console
3. Run `window.streamTiming.reset()`, then `report()` again
4. Open `/lidar` without the parameter

**Expected behaviour:**
- `scans` has one entry per scan received, with `arrivedMs` ≤ `decodedMs` ≤ `drawnMs`; `drawnMs` is `null` for a scan replaced before it was drawn
- With a websrv that supports `timing=true`, `receivedNs` and `writtenNs` are set and `offset.samples` rises by one a second up to 60; with an older one they stay `null` and 0, and the page draws as usual
- After `reset()`, `startedMs` is the time of the reset and `scans` holds only later scans
- Without the parameter `window.streamTiming` is undefined, the connection address has no `timing` and the page sends no messages on it

### Navigation Path Testing

The Navigation page runs without a device on simulated data. Serve `src/` with any static file server and open `/navigation.html?source=mock&layout=split`:

```bash
cd src && python3 -m http.server 8000 --bind 127.0.0.1
```

Choose the scene in the bar at the top, or with `&scene=` in the address. Repeat in both themes and in the layouts Side by side, Tabs and Map inset:

1. "Empty floor": the path has bright edges and pulses that move toward the goal
2. "Box placed on the plan": while replanning the pulses stop and the path past the box is faded; then the new route sweeps out from the robot and the old one fades to blue
3. "Goal behind a standing person": the path stops short of the goal and has no pulses
4. "Person crossing the plan": edges are dashed where the path crosses remembered floor
5. "Robot turning a corner": the pulses do not jump while the robot drives
6. "Planner stops publishing": the path disappears when the banner reads "Stale". Click "Clear goal" in another scene: the path disappears at once
7. Click the floor on the path, beside it and near the left, right and bottom edges of the image; the goal moves to each click. In the browser console, `getComputedStyle(document.getElementById('navigation-canvas-route')).pointerEvents` is `none`
8. Turn on the system's reduced-motion setting; the path is drawn whole and nothing on it moves
9. In the browser console, run `document.getElementById('navigation-canvas-route').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`; the flat gold ribbon replaces the animated path
10. Reload and run `lose = document.getElementById('navigation-canvas-route').getContext('webgl2').getExtension('WEBGL_lose_context')`, then `lose.loseContext()` and `lose.restoreContext()`; the ribbon appears, then the animated path returns and follows new plans
11. Resize the window to a wide and to a tall shape, and move it to a screen with another pixel ratio; the path stays on the floor between the module and the goal, and nothing of it is drawn outside the image
12. In the developer tools, override `js/routeLayer.js` with a copy whose `void main() {` lines are misspelt and reload; the console reports the shader and the flat ribbon is drawn
13. Start the browser with WebGL off (Chrome: `--disable-gpu --disable-3d-apis`); the flat ribbon is drawn

### Navigation 3D Testing

Serve `src/` as above and open `/navigation.html?source=mock&layout=3d`. Repeat in both themes; the scene is dark in both and the controls follow the theme.

1. "Robot turning a corner": the scan, the map and the path move smoothly with the robot, a trail of thin dots follows it, and a wave runs through the scan about every two seconds
2. Choose Chase, Above and Close-up; drag to orbit, and turn the wheel or pinch to zoom; choosing a viewpoint again resets the view
3. Click the floor; the goal moves to the click. Drag and come back to where the drag began; the goal stays
4. Swap; the path view fills the area with the banners and notes over it and the 3D view is inset
5. Open the legend; every colour in the scene is explained
6. "Person crossing the plan": the Trail control is disabled with "Needs odometry"
7. "Planner stops publishing": the banner reads "Stale" and the path disappears
8. Choose another layout; the browser's network view shows no scan stream on a device. Choose 3D again; the scan returns
9. Add `&quality=0` to `&quality=4`; the image gets coarser and from 3 on has no glow
10. In the browser console, run `document.getElementById('navigation-canvas-3d').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`; the side by side layout is shown with a note
11. Turn on the system's reduced-motion setting; the wave, the pulses and the ring do not move
12. Clear the site's stored data and open `/navigation.html?source=mock`; the 3D layout is shown. Choose Side by side and open the same address again; side by side is shown, and with the browser's network view open none of `layout3d.js`, `nav3d.js` and `scanWorker.js` is requested until 3D is chosen. Add `&layout=3d`; the 3D layout is shown
13. Block requests for `layout3d.js` in the browser's developer tools and open the 3D layout; the side by side layout is shown with a note, and Stop, Preview, Drive and Clear goal work
14. With "Robot turning a corner", choose another layout for three seconds and then 3D again; the trail has no gap
15. "Person beside a chair" and "Person in front of a wall": the person is a red surface with red points and a red ring on the floor; the chair and the wall stay teal. Turn on "Labels as published": there is no ring or surface, and the points behind and under the person turn red too
16. "Two people 0.6 m apart": there are two people, each with a ring
17. "Person the camera misses for a second": the person keeps their colour and ring from 3 to 4 s and from 6 to 7 s, while the list of obstacles reads "unknown"
18. Swap with "Person standing on the plan": people are see-through red over the camera, the path passes behind them, and the ring is on the floor. Turn "Label radius" off; the rings go in both views
19. On a device, save `CLASS_RADIUS` as `person=0.8` and come back to the page; the rings are 0.8 m in radius. With `none` there are no rings
20. "Robot driving through a room": the walls and the floor fill in behind the live scan in the colours of the walls over the camera, stay when the scan has moved on, and are soft blue where the camera has not looked
21. "Person walking through a room": nothing of the person stays where they have walked
22. "Odometry jump in a room": at 7 s the room goes and a new one fills in where the walls are now
23. "Robot driving through a room", paused at 10 s: switch "Room" off and on, choose another layout and then 3D again, and hide the page and come back; the room is as before. Click "Clear room"; it goes, and fills in again once the scene runs
24. "Person crossing the plan": the Room control and "Clear room" are disabled, with "Needs odometry", and there is no room
25. "Robot driving through a room" with "Loop" off, at 12 s: reload the page; the whole room is there within a second of the first scan, in the same colours. Click "Clear room" and reload at once; only what the scans show now is there
26. Reload as in step 25 after choosing "Block all cookies" for the site in the browser; the room fills in from the start and the console says that it is not kept
27. On a device, let the room fill in and reload; it is back at once. Restart the costmap service and reload; it is not
28. With the browser console open on step 20, `navDebug.layout3d.pictureReader.readMs` is the average time of reading the picture; when it is over 4, `scansPerRead` is more than 1
29. On a device, open the 3D layout with the browser's network view open; the address of the scan stream ends in `?format=packed`, its binary messages start with `PCPK`, and a text message with `ack` follows each. With a WebSRV that doesn't pack scans that stream ends after its first scan and a second one is opened whose address ends in `?compress=false`; its messages are larger, no `ack` is sent, and the view looks the same
30. On a device that stands still with a map that is fixed to the floor, stop the model service, stand in view for five seconds and walk away; your shape in the room is gone about a second after you left, and the walls and the furniture stay

### Configuration Pages Testing

1. Navigate to Settings (`/config/settings`)
2. Test each configuration page:
   - Recorder: Start/stop recording, verify file creation
   - Camera: Modify settings, verify camera restarts
   - Services: Check status indicators match actual state
3. Save configurations and verify persistence

**Expected behavior:**
- Forms load current values
- Save operations succeed
- Services restart when required

### Recording Workflow Testing

1. Navigate to Recorder page (`/config/recorder`)
2. Start a recording
3. Verify recording indicator in navbar
4. Stop recording
5. Confirm MCAP file appears in recordings list
6. Test playback of recorded file
7. Test download functionality

**Expected behavior:**
- Recording starts/stops cleanly
- Files listed with correct timestamps
- Playback reproduces recorded data

### Theme Testing

1. Click theme toggle in navbar
2. Verify all pages render correctly in both themes
3. Check diagrams and charts adapt colors
4. Test system preference detection (auto mode)

**Expected behavior:**
- Consistent styling across all pages
- No unreadable text or invisible elements
- Smooth transitions between themes

## Browser Compatibility

Test on supported browsers:

| Browser | Minimum Version | Notes |
|---------|-----------------|-------|
| Chrome | 94+ | Full support |
| Edge | 94+ | Full support |
| Firefox | 97+ | WebCodecs flag may be required |
| Safari | 16.4+ | Limited WebCodecs support |

### Browser-Specific Tests

- **WebCodecs**: Verify hardware video decoding works
- **WebGL**: Confirm 3D rendering performs well
- **WebSockets**: Check real-time streams connect
- **Local Storage**: Verify theme preference persists

## Test Checklist

### Smoke Test (Quick Verification)

- [ ] Home page loads
- [ ] Camera stream displays video
- [ ] Status bar shows green/live
- [ ] Theme toggle works
- [ ] At least one config page loads

### Full Test Suite

**Navigation:**
- [ ] All visualization pages accessible
- [ ] All configuration pages accessible
- [ ] Navbar renders on all pages
- [ ] Back/forward browser navigation works

**Video Streaming:**
- [ ] Single stream mode works
- [ ] Tiled 4K mode works (if supported)
- [ ] Fallback to single stream works
- [ ] Frame rate is acceptable

**AI Visualization:**
- [ ] Detection boxes render
- [ ] Box colors are consistent per object
- [ ] Segmentation mask displays
- [ ] Mask aligns with video

**Sensors:**
- [ ] Radar points render on the Radar page (Raivin)
- [ ] Radar page Source/Colour/Elevation controls update the view
- [ ] Lidar points render
- [ ] GPS map shows position
- [ ] IMU orientation displays

**Configuration:**
- [ ] All forms load current values
- [ ] Changes save successfully
- [ ] Service restarts work
- [ ] Validation prevents invalid input

**Recording:**
- [ ] Start recording works
- [ ] Stop recording works
- [ ] File list updates
- [ ] Download works
- [ ] Playback works
- [ ] Delete works

## Unit Tests

The stamp, buffer, clock, frame and tile modules, and the overlay modules (`projection.js`, `radarOverlay.js`, `colorMaps.js`, `reconnectingSocket.js`, `topicGate.js`, `serviceGate.js`, `viewMirror.js`, `lidarColors.js`, `drawingBuffer.js`, `routeStrip.js`) and `streamTiming.js`, are pure and covered by `node --test` unit tests in `tests/unit/`. They need Node.js 22 or later and no `npm install`:

```bash
node --test "tests/unit/*.test.mjs"
```

`pointLayer.js`, `lidarOverlay.js`, `routeLayer.js` and `routeOverlay.js` import Three.js, which loads in Node.js without a browser; their tests check the buffers, the uniforms, the matrices and the pixels the points land on, not the shaders. `tests/unit/fixtures/pointCloud.mjs` encodes PointCloud2 messages for them.

`tests/unit/fixtures/packed/` holds point clouds as published (`.cdr`) and packed (`.packed`, `.deflated.packed`), the same files as in WebSRV's tests. `packedCloud.test.mjs` decodes them and checks them against `SHA256SUMS`; don't change them on one side only. Two of its tests need a Node.js that rejects bytes after a compressed stream, as browsers do, and are skipped on Node.js 22. `tests/unit/fixtures/packedCloud.mjs` packs other clouds for the tests.

`tests/unit/navigationPage.test.mjs` runs `navigation.js` on `navigation.html` with simulated data, in the stand-in for a browser in `tests/unit/fixtures/page.mjs`. It checks the notes, the controls, the scan stream and the modules loaded, not the images.

Quote the glob; Node 24 does not accept a bare directory argument.

`tests/unit/vocabulary.test.mjs` checks the code tables in `src/js/vocabulary.js` against `tests/unit/fixtures/vocabulary.json`, a snapshot of each table's authority at a pinned release. Check the snapshot against the authority, or regenerate it after raising the pin in the script, with:

```bash
.github/scripts/vocabulary.sh --check
.github/scripts/vocabulary.sh
```

Lint the sources and tests with:

```bash
npx eslint src/ tests/
```

The command skips the vendored libraries listed in `eslint.config.js` and still reports findings in older page files; the synchronization modules and `tests/` lint clean.

## Test Automation

The WebUI includes semantic test IDs on key elements to enable automated testing with tools like Selenium, Playwright, or Cypress.

### Test ID Convention

Elements use `data-testid` attributes with consistent naming:

```
data-testid="<page>-<element>-<name>"
```

**Examples:**
- `index-card-camera` - Camera card on home page
- `index-card-gps` - GPS card on home page
- `settings-card-recorder` - Recorder card on settings page
- `settings-card-services` - Services card on settings page

### Available Test IDs

**Home Page (`index.html`):**
- `index-card-camera`
- `index-card-combined`
- `index-card-lidar` (visible when `lidarpub` enabled)
- `index-card-segmentation`
- `index-card-grid`
- `index-card-gps`
- `index-card-imu`

**Camera Page (`camera.html`):**
- `camera-viewport` - Main viewport container
- `camera-stage` - Container of the video and overlay canvases (mirrored by the Mirror option)
- `camera-player` - Video canvas, which also holds the LiDAR points
- `camera-boxes` - Bounding box overlay canvas
- `camera-radar-overlay` - Radar projection overlay canvas
- `camera-controls` - Overlay control panel
- `camera-controls-header` - Control panel header
- `camera-overlay-segmentation` - Segmentation section
- `camera-toggle-segmentation` - Segmentation toggle checkbox
- `camera-overlay-box2d` - Bounding boxes section
- `camera-toggle-box2d` - Bounding boxes toggle checkbox
- `camera-options-box2d` - Bounding box sub-options
- `camera-box2d-labels` - Show labels checkbox
- `camera-box2d-confidence` - Show confidence checkbox
- `camera-overlay-lidar` - LiDAR overlay section
- `camera-toggle-lidar` - LiDAR toggle checkbox
- `camera-options-lidar` - LiDAR sub-options
- `camera-lidar-color-mode` - LiDAR colour mode selector
- `camera-lidar-cluster-filters` - Cluster filter container
- `camera-lidar-noise` - Noise filter checkbox
- `camera-lidar-ground` - Ground filter checkbox
- `camera-overlay-radar` - Radar overlay section
- `camera-toggle-radar` - Radar toggle checkbox
- `camera-options-radar` - Radar sub-options
- `camera-radar-color-mode` - Radar colour mode selector (Fixed, Range, and Speed, Power, RCS when present)
- `camera-radar-color` - Radar fixed colour picker (shown in Fixed mode)
- `camera-view-mirror` - Mirror section
- `camera-mirror` - View mirror selector (Off, Horizontal, Vertical, Both); mirrors the video and overlays together, saved across reloads
- `camera-unavailable` - Camera unavailable overlay

**LiDAR Page (`lidar.html`):**
- `lidar-viewport` - 3D viewport container
- `lidar-controls` - Controls container (dropdown + cluster filters)
- `lidar-color-mode` - Colour mode selector (Fixed, Distance, Cluster, Vision Class)
- `lidar-cluster-filters` - Noise/Ground filter checkboxes (visible in Cluster mode)
- `lidar-show-noise` - Noise filter checkbox
- `lidar-show-ground` - Ground filter checkbox
- `lidar-mirror` - View mirror selector (Off, Horizontal, Vertical, Both); mirrors the drawn point cloud, saved across reloads
- `lidar-fusion-warning` - Warning banner when fusion data unavailable
- `lidar-unavailable` - Overlay when LiDAR data is not being received

**Segmentation Page (`segmentation.html`):**
- `segmentation-container` - Main container
- `segmentation-viewport` - Viewport wrapper
- `segmentation-player-div` - Player container
- `segmentation-player` - Video canvas
- `segmentation-boxes` - Overlay canvas

**Combined Page (`combined.html`):**
- `combined-container` - Main container
- `combined-viewport` - Viewport wrapper
- `combined-player-div` - Player container
- `combined-player` - Video canvas
- `combined-boxes` - Overlay canvas
- `combined-grid-div` - Grid container
- `combined-grid` - Grid canvas

**GPS Page (`gps.html`):**
- `gps-data` - Data overlay container
- `gps-timeout` - Timeout status indicator
- `gps-latitude` - Latitude display
- `gps-longitude` - Longitude display
- `gps-btn-refresh` - Refresh button
- `gps-map` - Map container

**IMU Page (`imu.html`):**
- `imu-data` - Data overlay container
- `imu-timeout` - Timeout status indicator
- `imu-roll` - Roll display
- `imu-pitch` - Pitch display
- `imu-yaw` - Yaw display
- `imu-btn-reset` - Reset orientation button

**JPEG Page (`jpeg.html`):**
- `jpeg-timeout` - Timeout status indicator
- `jpeg-image-container` - Image container
- `jpeg-image` - JPEG image element

**Radar Page (`grid.html`):**
- `grid-main-container` - Main container
- `grid-viewport` - 3D viewport container
- `grid-controls` - Controls container (dropdowns + toggles)
- `grid-source` - Source selector (Radar Targets, Radar Clusters, Fusion Radar)
- `grid-color-mode` - Colour mode selector (Fixed, Distance, plus Speed/Power/RCS/Cluster/Vision Class/Track ID/Instance ID when the stream carries the field)
- `grid-elevation-filter` - Elevation toggle container
- `grid-show-elevation` - Elevation checkbox (draw points at their `z` height instead of flat on the grid)
- `grid-bg-filter` - Draw Background toggle container (visible in Vision Class mode when a background class is detected)
- `grid-show-background` - Draw Background checkbox
- `grid-mirror` - View mirror selector (Off, Horizontal, Vertical, Both); mirrors the drawn grid and points, saved across reloads
- `grid-fusion-warning` - Hint banner when the selected source is not publishing
- `grid-unavailable` - Overlay when radar data is not being received

**Navigation Page (`navigation.html`):**
- `navigation-canvas-path` - Camera image with the goal, corridor and obstacle points; takes the goal clicks
- `navigation-canvas-route` - Animated path over it; passes clicks through, hidden while WebGL 2 is not available
- `navigation-select-layout` - Layout: `split`, `tabs`, `inset` or `3d`
- `navigation-note-3d` - Note under the layout when 3D is chosen and cannot be shown: WebGL 2 is not available, or the view stopped or could not start
- `navigation-canvas-3d` - 3D view; dragged, zoomed and clicked for a goal
- `navigation-switch-viewpoint` - Group of the viewpoint buttons
- `navigation-button-viewpoint-chase`, `navigation-button-viewpoint-above`, `navigation-button-viewpoint-close` - Viewpoints; `aria-pressed` marks the last one chosen
- `navigation-button-swap` - Swaps the 3D view and the path view
- `navigation-legend-3d` - Legend, closed by default; `navigation-button-legend` opens it
- `navigation-toggle-trail` - Trail of the module; disabled without odometry, when `navigation-note-trail` reads "Needs odometry"
- `navigation-toggle-pulse` - Wave through the scan
- `navigation-toggle-rings` - "Label radius": rings around people in the 3D layout, on by default
- `navigation-toggle-published` - "Labels as published": people's points as labelled, without cleaning or rings; off by default
- `navigation-toggle-room` - "Room": surfaces seen since the room was cleared, on by default; disabled without odometry, when `navigation-note-room` reads "Needs odometry"
- `navigation-button-clear-room` - Empties the room; disabled without odometry
- `navigation-banner-obstructed-3d`, `navigation-banner-state-3d`, `navigation-note-advisory-3d`, `navigation-note-controller-3d`, `navigation-note-map-3d`, `navigation-note-pinhole-3d`, `navigation-note-frames-3d` - Banners and notes of the 3D layout, over whichever view is the main one, with the texts of those over the path view and the map
- `navigation-note-scan` - "No live scan"
- `navigation-note-camera` - "No camera"

**Settings Page (`config/settings.html`):**
- `settings-card-recorder`
- `settings-card-camera`
- `settings-card-model`
- `settings-card-lidar` (visible when `lidarpub` enabled)
- `settings-card-radar` (visible when `radarpub` enabled)
- `settings-card-fusion` (visible when `fusion` enabled)
- `settings-card-services`
- `settings-card-studio`

**Fusion Configuration Page (`config/fusion.html`):**
- `fusion-input-source` - Late fusion input preset (radar, LiDAR, both, custom)
- `fusion-lidar-warning` - Banner when LiDAR fusion is selected but `lidarpub` is not enabled
- `fusion-class-radius` - Class radius per label, in metres
- `fusion-class-radius-error` - Why the entered class radius is refused; empty when it is accepted
- `#saveConfig` - Save button (same as other config pages)

Manual checks: load `/config/fusion` with fusion enabled; confirm GET fills
`RADAR_PCD_TOPIC` and vision topics; switch input source to LiDAR, save, reload;
enter a non-empty `MODEL` path to reveal the early/mid fusion model section.

**Toasts (every page):**
- `toast-container` - Notification container. Created on the first toast and
  then left in the DOM; it is hidden rather than removed once the last toast
  goes, so **do not wait for it to disappear** — count `toast-message`
  instead. It is a popover, so it renders in the browser's top layer and
  stays visible and clickable above an open modal `<dialog>`; while one is
  open the container is reparented inside it, so do not assume it is a child
  of `<body>`.
- `toast-message` - One notification, and the element to assert on. Carries
  `data-level` of `success`, `info`, `warning` or `error`.
- `toast-close` - Dismiss button on a notification.
- `toast-dismiss-all` - Bulk dismiss, shown once three or more are stacked.

**Recordings dialog (navbar, every page):**
- `recordings-list-scanning` - "Scanning…" marker on a recording the server is still scanning (listed with `scanning: true`, no duration or topics yet). While one is shown the list refreshes every 2 s; the marker disappears when the scan finishes.
- `recordings-details-scanning` - "Scanning…" in place of the duration in the details of a recording being scanned.
- `recordings-details-clock-steps` - Number of clock steps excluded from the duration.

Success and info toasts clear themselves after 5 seconds and warnings after
10, so a test that asserts on one should read it promptly. Errors stay until
dismissed. Toasts stack rather than replace: four failures in a row leave
four `toast-message` elements.

```js
// Save a configuration and read the outcome
await page.click('#saveConfig');   // config pages have no test IDs yet
const toast = page.locator('[data-testid="toast-message"]');
await expect(toast).toHaveAttribute('data-level', 'success');
```

### Selenium Example

```python
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

# Setup
driver = webdriver.Chrome()
driver.get("https://maivin.local")

# Accept self-signed certificate (browser-specific handling required)

# Navigate using test IDs
camera_card = WebDriverWait(driver, 10).until(
    EC.element_to_be_clickable((By.CSS_SELECTOR, "[data-testid='index-card-camera']"))
)
camera_card.click()

# Verify page loaded
assert "camera" in driver.current_url

# Navigate to settings
driver.get("https://maivin.local/config/settings")

# Click recorder settings
recorder_card = driver.find_element(By.CSS_SELECTOR, "[data-testid='settings-card-recorder']")
recorder_card.click()

driver.quit()
```

### Playwright Example

```javascript
const { test, expect } = require('@playwright/test');

test('navigation flow', async ({ page }) => {
  // Navigate to home
  await page.goto('https://maivin.local');

  // Click camera card
  await page.click('[data-testid="index-card-camera"]');
  await expect(page).toHaveURL(/camera/);

  // Navigate to settings
  await page.goto('https://maivin.local/config/settings');

  // Verify settings cards visible
  await expect(page.locator('[data-testid="settings-card-recorder"]')).toBeVisible();
  await expect(page.locator('[data-testid="settings-card-services"]')).toBeVisible();
});
```

### Overlay Synchronization

The camera, segmentation and combined pages publish `window.overlaySync` every animation frame with `displayedStampMs`, `delayMs`, `streams` and a `<name>DeltaMs` for each overlay the page reports (`modelDeltaMs` and `lidarDeltaMs` on `/camera`, `modelDeltaMs` on `/segmentation`, `modelDeltaMs` and `radarDeltaMs` on `/combined`). A delta is the displayed frame's stamp minus the stamp of the overlay sample drawn with it, or `null` when no sample is drawn. Sample it from Playwright with the model running:

```js
await page.goto('https://maivin.local/camera')
await page.click('[data-testid="camera-toggle-box2d"]')
await page.waitForTimeout(10000)
const samples = []
for (let i = 0; i < 50; i++) {
    samples.push(await page.evaluate(() => ({ ...window.overlaySync })))
    await page.waitForTimeout(100)
}
const model = samples.map(s => s.modelDeltaMs).filter(d => d !== null)
if (model.some(d => d < 0)) throw new Error('overlay newer than frame')
```

**Expected behavior:**
- `modelDeltaMs` is never negative. The model runs slower than the camera (about 8-11 Hz against 30 fps), so it is 0 on frames the model processed and a small positive hold, typically one or two frame intervals (33 or 67 ms), on the others.
- `lidarDeltaMs` and `radarDeltaMs` are within half the sensor period plus 10 ms of zero in either direction.
- `delayMs` settles at the lag of the slowest enabled overlay and never exceeds 1000. On `/camera` with every overlay off it is 0 and the video is live; `/segmentation` and `/combined` keep the delay of the model (and radar) stream while it arrives.

#### Clock Step

A step of the device wall clock must not leave overlays missing or misplaced. With `/camera` open and overlays on, on the device:

```bash
sudo systemctl stop chronyd
sudo date -s "+1 hour"
# observe the page, then
sudo date -s "-1 hour"
```

Restore time synchronization afterwards:

```bash
sudo systemctl start chronyd && sudo chronyc waitsync 30 0.5
```

A bare `chronyc makestep` right after starting chronyd can leave the clock wrong for about 10 seconds until a time source is selected, so wait for synchronization instead.

**Expected behavior:**
- After each step the overlays recover within about 2 seconds with no page reload.
- Once recovered, `modelDeltaMs` is non-negative again and `delayMs` returns to its previous value.
- In the recording details dialog, a recording made across a step reports its duration without the step and shows how many clock steps were excluded (`recordings-details-clock-steps`).

### Future Automation Recommendations

1. **Visual Regression Testing**: Use tools like Percy or Chromatic to detect UI changes
2. **Performance Testing**: Monitor frame rates and stream latency
3. **Cross-Browser Matrix**: Automate testing across Chrome, Firefox, Edge
4. **Device Farm**: Test on actual Maivin/Raivin hardware in CI/CD
5. **WebSocket Mocking**: Create mock servers for isolated frontend testing

### Adding New Test IDs

When adding new UI elements, follow the convention:

```html
<a href="/new-page" data-testid="index-card-newfeature">New Feature</a>
```

Use lowercase, hyphens for word separation, and include the page context.

## Troubleshooting

### No Video Stream

1. Check camera service is running: `systemctl status camera`
2. Verify Zenoh connectivity: `zenoh-cli scout`
3. Check browser console for WebSocket errors
4. Try different browser (Chrome recommended)

### Services Not Starting

1. Check service logs: `journalctl -u <service> -n 50`
2. Verify hardware connections (camera, radar, lidar)
3. Check device permissions
4. Review EdgeFirst documentation for platform-specific setup

### Configuration Not Saving

1. Check WebSRV logs for errors
2. Verify file permissions on config files
3. Ensure service has write access to `/etc/default/`

### WebSocket Connection Failed

1. Verify WebSRV is running: `systemctl status webui`
2. Check firewall allows ports 80/443
3. Confirm HTTPS certificate is accepted
4. Check browser console for errors

## Related Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) - System architecture
- [WebSRV TESTING.md](https://github.com/EdgeFirstAI/websrv/blob/main/TESTING.md) - Backend testing
- [EdgeFirst Perception Topics](https://doc.edgefirst.ai/test/perception/topics/) - Service configuration
