# RescueLink — Offline Disaster Response & Emergency Communication Network

React + Vite + TypeScript PWA for citizens, rescue teams and command centers that keeps working with **no internet**:
local IndexedDB (Dexie), local auth, offline maps (Leaflet + tiles stored on the device), a store-and-forward mesh protocol,
and transport adapters for Bluetooth LE and LoRa bridges. No cloud, no external APIs, no ML/AI.

## Quick start
```bash
npm install
npm run dev          # http://localhost:5173
npm test             # 212 unit/integration tests (Vitest)
npm run e2e          # 19 Playwright tests (17 Chromium E2E + WebKit/Firefox smoke) against the production build (first time: npx playwright install chromium webkit)
npm run verify:all   # build + unit tests + E2E
npm run verify       # production build + tests (includes the service-worker/offline-shell checks)
npm run build && npm run preview   # installable PWA build
```
First run: open `/login`, pick your role in the **Select role** box (Citizen is the default; Rescue Team and Command Center ask for a secret code), choose *Create account*. For Command Center this is the one-time administrator setup, stored only on this device. The role codes are checked against SHA-256 digests in `src/security/accessCodes.ts` (a UI gate, not network security — see docs/SECURITY.md).
Citizens self-register on `/login`; the command center provisions rescue teams (Command → Teams → Register team).

## Phase 2 additions
Vault-wrapped, versioned network keys; per-device non-extractable identities with authority-signed certificates; offline provisioning bundles, key rotation and revocation (Settings → Network security); multi-candidate routing with stale/expired detection; exactly-once processing and orphan-SOS recovery; quota/DB-recovery handling; strict CSP; service-layer authorisation; unified dark UI with an orange accent; Playwright E2E. Details: docs/SECURITY.md, docs/PROJECT_AUDIT.md. **Not certified for life-critical use; BLE/LoRa still unvalidated on real hardware.**

## What is real, what is not (read this)
| Capability | Status |
|---|---|
| Three portals, all 21 routes, role-based protected routes, local PBKDF2 auth, session expiry | Implemented, tested |
| SOS → IndexedDB → queue → transports → ACK-driven status (never "Delivered" without an ACK) | Implemented, tested |
| Mesh protocol: validated v1 schema, TTL 5, hop count, route history, dedup, replay window, ACKs, retries, priority | Implemented, tested (in-process, multi-node over separate DBs) |
| HMAC-signed + AES-GCM encrypted payloads with a pre-shared network key | Implemented, tested. **Not end-to-end encryption** — see docs/SECURITY.md |
| Bluetooth LE adapter (Web Bluetooth, Nordic UART bridge) | Driver implemented; **tested against a mock GATT stack only, not physical hardware** |
| LoRa adapter (Web Serial ↔ bridge AT protocol) | Driver implemented; **tested against a scripted fake serial bridge only. No bridge firmware is shipped** (protocol documented) |
| Partition recovery, directed ACK return, restart recovery, ACK binding, encrypted backups, LoRa region/duty-cycle guard-rails, topology & diagnostics | Implemented, tested (see docs/PROJECT_AUDIT.md) |
| Real multi-hop radio mesh | **Requires physical nodes/firmware you must build/flash.** Not verifiable in a browser |
| Offline map tiles from IndexedDB, GeoJSON overlays, Dijkstra routing on imported roads | Implemented, tested. No tiles are bundled — you must import a package before an emergency |
| Disaster simulation (isolated, in-memory, uses the real router logic) | Implemented, tested for isolation |
| Same-device "Local tabs" channel (BroadcastChannel) | Dev/test aid, labelled "not a radio", never counted as Bluetooth/LoRa |

The status bar shows only real transport state. With nothing connected an SOS shows **SOS STORED LOCALLY — WAITING FOR COMMUNICATION NODE.**

## Try the mesh on one machine
Open `http://localhost:5173/?node=citizen` and `http://localhost:5173/?node=command` in two windows (separate databases = separate nodes).
Generate a network key on the command window (Settings → Network key) and install the code in the other window, then send an SOS from the citizen window.
It travels over the *Local tabs* dev channel; the status moves to *Received by Command Center* only when the ACK comes back.

## Layout
`src/communication` (manager, transports, router, queue, ack, serializer, encryption, registry, dedup) · `src/database` (Dexie schema v2 + migration, backup) ·
`src/services` (emergency, assignment, prioritization, maps, simulation, auth, reports, inbound) · `src/pages/{landing,auth,citizen,rescue,command,settings}` ·
`src/components` · `src/survival-guide` · `public/map-data` · `tests/` · `docs/`.

Docs: [PROJECT_AUDIT](docs/PROJECT_AUDIT.md) · [HARDWARE_TESTING](docs/HARDWARE_TESTING.md) · [PRODUCTION_READINESS](docs/PRODUCTION_READINESS.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [OFFLINE_SETUP](docs/OFFLINE_SETUP.md) · [COMMUNICATION_PROTOCOL](docs/COMMUNICATION_PROTOCOL.md) · [MESH_NETWORK](docs/MESH_NETWORK.md) ·
[LORA_HARDWARE_INTEGRATION](docs/LORA_HARDWARE_INTEGRATION.md) · [BLUETOOTH_INTEGRATION](docs/BLUETOOTH_INTEGRATION.md) · [MAP_DATA_SETUP](docs/MAP_DATA_SETUP.md) · [SECURITY](docs/SECURITY.md) · [TESTING](docs/TESTING.md)

## Validation status (phase 3) — verified vs. not verified
**Verified (automated, software only):** 212 unit/integration tests; 17 Chromium E2E tests incl. a *clean-machine offline install* (fresh profile → prepare once → browser closed → relaunched with the network OFF → all three portals → SOS → assignment → completion → zero off-origin requests), browser restart, multi-tab, partition recovery, GPS, XSS/CSP, simulation isolation, and a 3-viewport responsive audit; WebKit smoke passes. Key lifecycle (enrol, rotate, grace, retire, downgrade refusal, revocation, lost device, replaced authority, offline-for-days, revoked-while-offline), backups (encrypted, tamper/passphrase/rollback/atomicity, revocations and audit log survive restore), storage exhaustion, DB open failure/salvage/reset.
**Not verified:** any physical Bluetooth/LoRa hardware (adapters tested against mocks only); Firefox (the Playwright Firefox build could not launch in the test environment — untested); iOS/Android devices; load/soak; multi-day field operation. **Not certified for life-critical use.**
**Known test caveat:** under heavy host load, 2 of 8 repeated runs of the two longest E2E specs stalled on page-load/render timeouts (no assertion about behaviour failed); the final full run was green apart from Firefox.

## Online map
While online, maps show the whole world using free OpenStreetMap tiles (no key). The OpenStreetMap server sees which areas are viewed,
and its tiles are for light use only (no bulk or offline saving). Build with `VITE_ONLINE_MAP=false` to switch this off.

## Google Maps (optional)
To show Google Maps while online, create `.env.local` with
`VITE_GOOGLE_MAPS_API_KEY=your-key` and restart (rebuild for production). Enable "Maps JavaScript API" and billing in Google Cloud,
and restrict the key to your site's address: it is visible in the built app. Offline, or if Google refuses the key, the built-in
Leaflet map is used. While the Google map is shown, Google receives the map area being viewed.

## Local Wi-Fi link (real device-to-device, no internet, no hardware)
1. On a laptop, run `npm run lan`.
2. Connect phones and laptops to the same Wi-Fi or phone hotspot and open the printed `https://…:8443` address on each.
   Accept the certificate warning (it is generated on your laptop).
3. Open Citizen on one device and Command on another; the status bar shows "Wi-Fi link: device in reach".

An SOS reaches the command device straight away. Acknowledgements, assignments and status updates are only accepted from
provisioned devices: set up the authority on the command device and provision the others in Settings (this is deliberate).
Anyone on that Wi-Fi can open the app and unprovisioned SOS messages are not encrypted, so use a network you control.
The allowed web page is the relay itself; the laptop must stay on while it is used.
