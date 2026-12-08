# Offline installation and provisioning (verified procedure)

Everything below is exercised by `e2e/clean-install.spec.ts`: a brand-new browser profile is prepared once, the browser is **closed**, relaunched with the network **disabled**, and the full SOS → assignment → completion journey is run. After step 6 the application never needs the internet again.

## Requirements
- Node 20+ and npm (only on the machine that builds/serves the app). Devices need only a modern browser; Chromium-based browsers are required for Web Bluetooth/Web Serial (see Browser support in README).
- The app must be served from **https or `http://localhost`** (service workers, crypto and Bluetooth/Serial require a secure context). Any static file host works — there is no backend.

Login pages are currently switched off, so skip the account steps below and use the portals directly. Certificate, pairing and phone steps are in the README under *Test on a real phone*.

## One-time preparation (internet available)
1. **Build and serve:** `npm ci && npm run build`, then serve `dist/` (`npm run preview` for a local test, or any static host). Nothing in the build references an external URL; production builds ship a strict CSP.
2. **Install the shell on every device:** open the URL once, wait for the page to load, then reload once. The service worker precaches ~45 files (app, fonts, survival guide, sample GeoJSON). Optionally use the browser's *Install app* (PWA).
3. **Command center device** (login page → role **Command Center** → *Create account*, enter the command-center secret code): create the administrator. Then *Settings → Network security → Initialize authority*. Write down the **authority fingerprint** (`xxxx-xxxx-xxxx-xxxx`).
4. **Teams:** *Command → Teams → Register team* for each rescue team.
5. **Citizen devices:** role **Citizen** → *Create account*. **Rescue devices:** role **Rescue Team** → *Create account* with the rescue secret code (local account, no network authority yet).
6. **Provision every device (in person or any channel):**
   1. On the device: *Settings → Network security → Create enrolment request* → copy the `RLE1-…` code to the command center.
   2. On the command center: paste it, choose the role (and team for rescue devices) → *Issue bundle* → read the **authority fingerprint aloud** and pass the `RLP1-…` bundle to the device.
   3. On the device: paste the bundle, type the fingerprint, *Import bundle*. A wrong fingerprint is refused.
7. **Map data** (each device that needs maps): *Settings → Offline maps* → *Import tile folder…* (`z/x/y.png`) and/or *Import GeoJSON…* (shelters, hospitals, zones, roads). *Load bundled SAMPLE data* is for testing only and is labelled SAMPLE.
8. **Backups:** *Settings → Encrypted backup*: export with a passphrase and store it off-device.
9. **Check:** the status bar shows **Offline Mode ACTIVE**; *Security: key v1 · certified*; open the command map and confirm *Offline tile coverage in view* is above 0 %.

## Going offline
Disconnect the internet. Close and reopen the browser/app. Everything above keeps working: sign in on each portal, create an SOS, assign, complete. `Settings → Offline guarantee` shows the count of blocked off-origin requests (must be 0).

## Operations after preparation
- **Rotate keys** (*Settings → Network security → Rotate network key*): devices receive wrapped updates automatically when in range of the mesh; a device offline longer than the grace period needs a **fresh bundle** (it shows *key outdated — re-provision*).
- **Lost/stolen device:** command center → *Revoke*. The key rotates without that device; the owner enrols a **new identity** (*Re-enrol this device as new*).
- **Replaced command-center device:** build a new authority, re-provision every device with *The command-center device was replaced* ticked (explicit fingerprint check). See SECURITY.md → recovery scenarios.
- **Storage:** the app requests persistent storage; keep ≥ 10 % of device storage free; map tiles are the largest item.
- **Clocks:** set device clocks before deployment (replay protection tolerates ±10 min).

## Not covered here
Physical Bluetooth/LoRa bridge setup (HARDWARE_TESTING.md) — **never validated on real hardware**.
