# Testing

`npm test` (Vitest + jsdom + fake-indexeddb) — 132 tests (80 original, 52 added in the enhancement pass); `npm run verify` builds first so the service-worker test can inspect `dist/`.
| Requirement | Test |
|---|---|
| Starts without internet / reloads offline | `offline/app-offline.test.tsx` (fetch rejects, `onLine=false`; admin & data persist across remounts) + `network-audit` SW precache check |
| SOS creation, persistence, queueing, duplicate guard | `integration/sos-flow.test.ts` (reopens the DB) |
| Message-ID dedup, TTL decrement, stop at zero, loops, replay | `communication/router.test.ts` |
| ACK updates status; relay notice; operator ACK | `integration/sos-flow.test.ts` — three/four nodes, each with **its own database**, frames carried between them |
| Assignment accept/reject, command assigns, updates persist & reach command | `integration/sos-flow.test.ts` |
| Offline tiles | `offline/maps.test.ts` (no `fetch` call), GeoJSON import, routing |
| GPS capture / denial | `offline/app-offline.test.tsx` (mocked Geolocation) |
| Simulation isolation | `simulation/simulation.test.ts` (zero DB writes), TTL/partition/failure behaviour |
| Bluetooth / LoRa report real status | `communication/transports.test.ts` (mock GATT / scripted serial bridge) |
| Failed transmissions stay queued | `communication/queue.test.ts` |
| Network audit | `offline/network-audit.test.ts`: no external URLs in source, no cloud/AI deps, runtime guard, zero fetch/XHR during normal operation |
| Crypto/serialisation | `unit/encryption.test.ts`, `unit/serializer.test.ts`, `unit/prioritization.test.ts` |
**Not covered:** physical BLE/LoRa hardware, real browsers' service-worker lifecycle (verified manually with `npm run preview`), visual regression, multi-device clock skew.


## Phase 2
- **Unit/integration (Vitest, 190):** adds `security/keys` (vault, versions, provisioning, rotation, revocation, node-auth over the mesh), `security/audit` (static guarantees, XSS, role enforcement, built-bundle CSP/secrets), `communication/routing`, `recovery/failure-recovery`.
- **End-to-end (Playwright, 10) — `npm run e2e`:** runs against `vite build` + `vite preview` (service worker + strict CSP). One browser tab = one node (`?node=`), tabs talk over the same-device dev channel (not a radio); everything is provisioned through the real UI. Specs: full offline journey (citizen → command → rescue, zero off-origin requests, no CSP violations), reload offline, browser restart (persistent profile), multiple tabs, network partition recovery, GPS, invalid login, unauthorised portal access, XSS, simulation isolation.
- Not covered: real BLE/LoRa hardware, other browsers/devices, load/soak.


## Phase 3
Unit/integration: **212** (26 files): adds `security/recovery` (certificates, revoked+backup, scenarios A–E, authority recovery), `communication/reliability`, `recovery/backup-recovery`, half-applied ACK repair. E2E (Playwright, `npm run e2e`): **19 tests** — `clean-install` (offline relaunch), `full-journey` (citizen/rescue/command, reports, encrypted backup+restore), `journey`, `resilience`, `security`, `responsive` (desktop/tablet/mobile) on Chromium; `compat` smoke on Chromium and WebKit (Firefox could not be launched here). Screenshots from the responsive audit are written to `e2e-screenshots/` (git-ignored).
Run order: `npm run verify` (build + unit) then `npm run e2e` (builds and serves the production build itself), or `npm run verify:all`.

## Phase 4
Unit/integration: **293**. Includes `communication/mesh-link` (direct device link, with test doubles for WebRTC). Adds `security/strict-signing`, `security/unverified-sos`, `server/relay` (pairing token, range requests, setup page), `server/certs` (Root CA and SAN), and `features/` (relay link and failover, field operations, maps, languages and labels).
