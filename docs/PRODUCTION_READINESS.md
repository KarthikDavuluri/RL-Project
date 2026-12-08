# Production readiness

**Verdict: suitable for pilot/exercise use with trained operators, NOT yet for life-critical deployment.** The software is complete and extensively tested in-process; the communication hardware path is unproven.

## Working (tested)
Three portals and 21 routes · local accounts (PBKDF2, lockout, expiring sessions, password change, command-only provisioning/restore) · SOS → IndexedDB → queue → ACK-driven status · assignment and 7-step rescue workflow · rule-based prioritisation with audited override · persistent store-and-forward with retries, expiry, restart recovery, priority · mesh routing (TTL 5, route history, dedup, replay window, loop prevention, directed ACK return, partition recovery) · HMAC + AES-GCM with provisioned key · offline PWA shell, offline tiles + coverage indicator, GeoJSON, road routing · topology and delivery diagnostics · encrypted backups · isolated simulator · 131+ automated tests, production build.

## Not ready / required before real use
1. **Hardware validation** of BLE and LoRa on real bridges (HARDWARE_TESTING.md) — currently zero physical test evidence. Bridge firmware must be written/obtained.
2. **Key management**: one authority device issues certificates, rotation and revocation; losing it means re-provisioning everyone. Plan for device loss; consider device-level lock/encryption (OS full-disk encryption, locked profiles).
3. **Regulatory compliance**: guard-rails are conservative defaults only. Confirm band, power, duty cycle, antenna and licensing with your regulator.
4. **Browser constraints**: Chromium only for Bluetooth/Serial; iOS cannot connect to bridges; background tabs are throttled and a closed tab does not relay — keep a dedicated relay/command device awake and in the foreground, or build a native bridge.
5. **Storage**: browsers may evict site data — install the PWA, request persistent storage, back up regularly (encrypted).
6. **Clocks**: replay window assumes device clocks within ±10 minutes. Set time before deployment (no NTP offline).
7. **Operations**: pre-load map tiles, shelters and roads; provision every device beforehand (unprovisioned SOS messages are refused); run the airplane-mode drill in OFFLINE_SETUP.md.
8. **Assurance**: independent security review, E2E browser tests (Playwright) across target devices, soak/load tests of the flooding mesh with many nodes.

## Install & offline deployment
`npm ci && npm run verify`, host `dist/` on any static server with https (or localhost), open once online, install the PWA, then follow OFFLINE_SETUP.md. The only server is the optional local Wi-Fi relay (`npm run lan`, see README). No cloud backend exists; environment variables are optional.


---
# Phase 2 status
**Verdict unchanged in kind, stronger in substance: suitable for controlled pilots with trained operators; NOT certified for life-critical deployment; BLE/LoRa never validated on physical hardware.**
Closed since phase 1: plaintext key storage; shared-key-only authentication (now certificates + roles); rotation/revocation; XSS in map popups; service-layer authorisation; plaintext backups; lost updates after peer restart; silent SOS loss on crash/quota; stale/unbounded routing state; first-run login on citizen devices; rescue devices unable to log in; E2E coverage of the full journey in a real browser.
Still open: hardware validation; single-authority trust model (lose the authority device ⇒ re-provision all); keys usable by code in the page origin; header metadata visible to relays; no multi-browser/device E2E matrix; no load tests; jamming/traffic analysis; `deepmerge` build-tool advisory (low, no upstream fix).


---
# Phase 3 status — controlled exercises and field testing
**Suitable for:** controlled disaster-response exercises and further field testing by trained operators, with the software-only validation below. **Not certified for life-critical deployment.** **No physical Bluetooth/LoRa hardware has been validated.**

| Area | Verified in software | Not verified |
|---|---|---|
| Offline installation | clean-profile install → prepare → app closed → relaunched **offline** → three portals → SOS → assign → complete (Chromium) | other browsers/devices; real tablets/phones |
| Security lifecycle | enrol, certificates, rotation, grace/retire, downgrade attacks, revocation, lost device, replaced authority, offline-for-days, revoked-while-offline, revoked + old backup | independent security review |
| Delivery | simultaneous SOS, multiple destinations, lost/repeated ACKs, stale routes, duplicate/reordered packets, expiry, restart mid-transmission, partitions | real radio loss/latency, large meshes, load |
| Data | migrations v1→v4, interrupted transactions, quota, browser restart, corrupted DB (salvage/reset), encrypted backup integrity/wrong passphrase/unauthorised restore | multi-day soak |
| UI | desktop 1440, tablet 820, mobile 390: no horizontal overflow, SOS and navigation reachable | screen-reader/assistive-tech testing |
| Browsers | Chromium (full), WebKit (smoke) | **Firefox (could not launch in this environment)**, Safari on iOS, Android Chrome |
Remaining risks: single authority device; keys usable by code in the page origin; header metadata visible to relays; header chip dev-channel only in tests; E2E long specs can stall under heavy host load.
