# RescueLink — Offline Disaster Response & Emergency Communication Network

React + Vite + TypeScript PWA with three portals (Citizen, Rescue Team, Command Center) and a local HTTPS Wi-Fi relay.
**Offline-First Core (Optional Online Map Tiles):** data lives in IndexedDB (Dexie) on each device, and no cloud, account,
external API or AI is used. The only internet requests are map tiles, and only while a device is online.
(One opt-in exception, off unless you add your own key: [Google Maps](#google-maps-opt-in-off-by-default).)

**Not certified for life-critical use. BLE/LoRa are not validated on real hardware.**

## Quick start
```bash
npm install
npm run dev          # http://localhost:5173
npm test             # 300 unit/integration tests (Vitest)
npm run build        # type check + production PWA build
npm run lan          # build + local HTTPS Wi-Fi relay on port 8443
npm run e2e          # Playwright tests (first time: npx playwright install chromium webkit firefox)
```
Login pages are switched off (`LOGIN_ENABLED` in `src/config.ts`): the app opens straight into the portals, with a
Citizen / Rescue / Command switcher.

## How messages travel
| Label in the app | What it really is |
|---|---|
| **LAN HTTPS Relay (Live)** | Devices on the same Wi-Fi or hotspot, through your relay computer. A star network |
| **Direct device link (Live)** | Browsers on the same Wi-Fi or hotspot talking straight to each other (WebRTC, no internet server). The relay introduces them; the link stays up if the relay program stops. Not a radio mesh, and new links need the relay. Rehearsed with desktop browser engines, not yet on a real phone |
| **Air-Gapped QR Relay (Live)** | Signed packets shown as QR codes and scanned by another device's camera |
| **BLE / LoRa Adapters (Simulated / Protocol Adapter Only)** | Protocol drivers, tested against mocks only. No bridge firmware is shipped |
| **Disaster Simulator (Virtual Nodes)** | Virtual devices for training. Nothing is transmitted |

With nothing connected an SOS shows **SOS STORED LOCALLY — WAITING FOR COMMUNICATION NODE** and is sent when a link returns.
It is never shown as delivered without an acknowledgement.

## Test on a real phone
You need the relay computer and the phone on the same Wi-Fi or hotspot. The computer needs `openssl` (included with macOS and
most Linux). No internet is needed.

### 1. Start the relay (on the computer)
```bash
npm run lan
```
Keep the window open. It prints the app addresses, the **pairing code**, a QR code and the certificate fingerprint.
Allow incoming connections if the operating system asks.

### 2. Open the setup page
- On the computer: `https://localhost:8443/setup` (shows the certificate buttons, the pairing QR and the code).
- On the phone: `https://<computer-IP>:8443/setup` (certificate buttons only; the pairing code is never sent to other devices).

The browser warns the first time. Continue, then install the certificate.

### 3. Trust the Root CA (once per phone)
Compare the SHA-256 fingerprint with the one in the relay terminal before trusting it.

**iPhone / iPad**
1. In Safari, tap **iPhone / Android certificate**, then **Allow**.
2. Settings → General → VPN & Device Management → install the profile.
3. Settings → General → About → Certificate Trust Settings → switch on **RescueLink Local Root CA**.

**Android** (menu names vary by phone)
1. Download the certificate.
2. Settings → Security → Encryption & credentials → Install a certificate → **CA certificate**.
3. Choose the downloaded file, then fully close and reopen the browser.

The file on the computer is `server/.cert/RescueLink-Root-CA.pem`. The private key next to it must never be shared or committed.
Remove the certificate from the phone when you no longer use this relay.

### 4. Pair and install
1. Scan the QR code on the computer's setup page with the phone camera, or type the code in **Settings → Wi-Fi relay**.
2. Install the app: Share → Add to Home Screen (iPhone) or menu → Install app (Android).
3. Open the installed app once while still on the Wi-Fi. On iPhone it has its own storage, so type the pairing code again in
   its Settings, and do step 5 there.

The pairing code changes every time the relay restarts. To keep one code:
```bash
RESCUELINK_TOKEN=CHOOSE-YOUR-CODE npm run lan
```
(8–64 letters, digits, `-` or `_`. Anyone who has it can use the relay.)

### 5. Provision every device (required)
**Devices refuse unsigned, altered or revoked messages.** The one exception: an SOS from a citizen phone that was never set
up is accepted and marked **Unverified**. That phone gets no receipt, and its voice note, replies and status updates need
setup. Anyone with the pairing code can send such an alert, so check unverified ones before acting. Rescue and command
devices must be set up.
1. Command device: Settings → Network security → **Initialize authority**. Note the authority fingerprint.
2. Command → Teams → **Register team** for each rescue team.
3. Each other device: Settings → Network security → **Create enrolment request**, and pass the code to the command device.
4. Command device: paste it, choose the role (and the team for rescue devices) → **Issue bundle**.
5. Device: paste the bundle, type the fingerprint, **Import bundle**.

Use separate devices or separate browsers for the three roles: two tabs of one browser share the same data.

### 6. Check offline reopen
Turn on Airplane Mode, force-close the installed app and open it again. The app and its data should still be there.
For device-to-device messages, turn Wi-Fi back on (internet is still not needed).

## Standby relay (optional)
Run a second computer with its own relay, then let the first one allow it:
```bash
RESCUELINK_STANDBY=https://<standby-IP>:8443 npm run lan
```
On each device, paste the standby's pairing link in **Settings → Wi-Fi relay → Standby relay pairing link**.
The app switches over when the main relay stops answering and re-sends what is waiting. Each phone must also trust the
standby computer's Root CA. A fixed `RESCUELINK_TOKEN` on the standby avoids re-pasting the link after it restarts.

## Maps
1. **Online (optional):** Street (OpenStreetMap), Satellite (Esri World Imagery) and Dark (CARTO), chosen on the map.
   No key is needed. The provider sees which areas are viewed, and each has its own fair-use terms; check them before a real
   deployment. Build with `VITE_ONLINE_MAP=false` to never contact them.
2. **Bundled offline world:** country outlines and major city names (approximate positions) in every region, with a
   **Find a city** box and a **World** button. Used when offline or when tiles fail. Streets are built in for Hyderabad only.
3. **Offline street maps (`.pmtiles`):** vector (Protomaps basemap schema) or raster packs.

To add a `.pmtiles` pack, prepare it while you still have internet, from a source whose licence allows offline use, then either:
- **Import on one device:** Settings → Offline maps → **Import Offline Map Pack (.pmtiles)**; or
- **Share from the relay:** copy the file into `server/maps/`, restart `npm run lan`, and download it in Settings → Offline maps
  on each device.

The pack is stored on the device. No street pack is bundled. Check free storage first: city packs can be large.

Bundled points of interest: hospitals around Hyderabad from OpenStreetMap (unverified) and **SAMPLE** shelters that are
placeholders, not real shelters. Replace them with your own GeoJSON before real use. See [MAP_DATA_SETUP](docs/MAP_DATA_SETUP.md).

## Field features
- **QR relay** button (top bar): show waiting packets as QR codes, or scan them with a camera, photo or pasted text.
- **Hazard zones:** draw them on the command map; they are sent to other devices.
- **Shelters:** capacity and supply reports from rescue and command.
- **Voice note:** up to 10 seconds attached to an SOS.
- **Check-in timer:** optional for rescue teams; the command center shows an overdue alert.
- **Blackout mode** (◐): dark screen, no animation, less frequent polling.
- **Notifications and vibration** for high-priority SOS and assignments, where the browser supports them and permission is given.
- **Languages:** English, Telugu and Hindi for the main citizen and rescue screens and the survival guide.
  The Telugu and Hindi text still needs review by a native speaker with first-aid knowledge.

## Security in short
Messages are encrypted with a provisioned network key (AES-GCM) and signed by per-device certificates issued by your command
device, with revocation. The relay needs the pairing code and does not read or store messages. This is **not end-to-end
encryption**. Anyone on the Wi-Fi can load the app page, so use a network you control. See [SECURITY](docs/SECURITY.md).

## Try the mesh on one machine
Open `http://localhost:5173/?node=citizen` and `http://localhost:5173/?node=command` in two windows (separate databases).
Provision as in step 5, then send an SOS. It travels over the *Local tabs* channel, a development aid, not a radio.

## Verification status
**Verified by software:** 300 Vitest tests; 18 of 19 Playwright tests (the Firefox smoke test cannot launch on the build machine); headless Chromium rehearsals of two and three devices through the
real HTTPS relay.
**Not verified:** a real phone (certificate install, camera QR scanning, microphone, notifications, installed-app reopen),
physical Bluetooth/LoRa hardware, load and multi-day operation.

## Google Maps (opt-in, off by default)
Not part of the offline-first design: it is an external API. It stays off unless you create `.env.local` with
`VITE_GOOGLE_MAPS_API_KEY=your-key`. The key is visible in the built app, and Google sees the map area viewed.

## Layout
`src/communication` (manager, transports, router, queue, pairing, QR relay) · `src/database` (Dexie) · `src/services` (SOS,
assignment, maps, shelters, hazards, audio, check-in) · `src/pages` · `src/components` · `src/i18n` · `src/survival-guide` ·
`server/` (relay, certificates, map packs) · `public/map-data` · `tests/` · `e2e/` · `docs/`.

Docs: [ARCHITECTURE](docs/ARCHITECTURE.md) · [OFFLINE_SETUP](docs/OFFLINE_SETUP.md) · [SECURITY](docs/SECURITY.md) ·
[COMMUNICATION_PROTOCOL](docs/COMMUNICATION_PROTOCOL.md) · [MESH_NETWORK](docs/MESH_NETWORK.md) · [MAP_DATA_SETUP](docs/MAP_DATA_SETUP.md) ·
[BLUETOOTH_INTEGRATION](docs/BLUETOOTH_INTEGRATION.md) · [LORA_HARDWARE_INTEGRATION](docs/LORA_HARDWARE_INTEGRATION.md) ·
[HARDWARE_TESTING](docs/HARDWARE_TESTING.md) · [TESTING](docs/TESTING.md) · [PRODUCTION_READINESS](docs/PRODUCTION_READINESS.md) ·
[PROJECT_AUDIT](docs/PROJECT_AUDIT.md)
