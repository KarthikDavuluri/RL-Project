# RescueLink: implementation review (Monday)

## Tonight: one-time setup (about 15 minutes)

1. In the project folder, stop any old server (Ctrl+C), then run `npm run lan`. Keep this window open.
2. Open three **separate** places (two tabs of one browser share data, so don't use tabs):
   | Role | Where | Address |
   |---|---|---|
   | Command | Chrome on the Mac | `https://localhost:8443/command` |
   | Rescue | Safari on the Mac | `https://localhost:8443/rescue` |
   | Citizen | Phone | `https://Karthiks-MacBook-Air.local:8443/citizen` |

   On the phone, first install the relay's certificate from `https://<Mac-IP>:8443/setup` (README, *Test on a real phone*); older certificate trust no longer applies. On the Mac, accept the warning (Advanced, then Proceed). Don't use private/incognito mode.
   **Pair all three:** open `https://localhost:8443/setup` on the Mac, scan the QR with the phone, and type the code in **Settings → Wi-Fi relay** in Chrome and Safari. The code changes at every restart; to keep one, start with `RESCUELINK_TOKEN=YOURCODE123 npm run lan` (choose your own).
   If the phone can't open the `.local` address, use the IP address the terminal prints, and then set up on the same network you will use on Monday.
3. **Command → Settings:** press **Initialize authority**. Note the "Authority xxxx-xxxx-xxxx-xxxx" fingerprint.
4. **Command → Teams → Register team:** name it `Alpha Rescue`.
5. **Phone → Settings:** type a device name, press **Create enrolment request**, copy the code to the Mac.
   **Command → Settings:** paste it, role **Citizen**, **Issue bundle**, copy that code back to the phone.
   **Phone:** paste the bundle, type the fingerprint, **Import bundle**.
6. Repeat step 5 for Safari with role **Rescue team**, team **Alpha Rescue**.

Codes are long. Move them with Apple's Universal Clipboard, AirDrop notes, or by messaging yourself while you still have internet.

**Do one full practice run (below) tonight.**

After setup: don't press the Citizen / Rescue / Command switcher on these three devices, don't clear browser data, and keep the same addresses.

## Monday: demo script (about 5 minutes)

Start: join the Mac and phone to the same Wi-Fi or hotspot, run `npm run lan` with the same `RESCUELINK_TOKEN` as in setup, reload all three pages.
Check the phone shows **Wi-Fi link: device in reach**.

| # | Do | Say |
|---|---|---|
| 1 | Show the landing page | "RescueLink is an offline-first disaster response system with three portals." |
| 2 | Phone: SOS → category → **Send SOS** (if no GPS: **Manual**, `17.385`, `78.4867`) | "The SOS is saved on the phone first, then sent over a local network. No internet is needed." |
| 3 | Command → **Incidents**: open the alert | "Severity is set by fixed rules, not AI." |
| 4 | Command: choose Alpha Rescue, **Assign** | "The command center assigns a team." |
| 5 | Safari → **Requests**: **Accept**, then **Assignments**: step through to Mission Completed | "The rescue team updates each stage." |
| 6 | Show **Resolved** on Command and on the phone (**My alerts**) | "Status returns to the citizen." |
| 7 | Command → **Simulation**: run a scenario, fail a node | "This is a **simulation** of mesh routing around failures." |
| 8 | Open **Map** and the **Telemetry** bar | "World map when online, built-in map when offline. Telemetry shows real device readings." |

## Status: what to claim

**Done:** three portals; SOS to resolution across separate devices over local Wi-Fi; local storage and retry; signed device setup; mesh routing logic with automated tests; disaster simulator; online and offline maps; telemetry panel; survival guide.

**Planned:** phone-to-phone mesh without a relay (native app); testing Bluetooth bridge and LoRa hardware; field trials.

## Likely questions

- **Is it a real mesh?** "The routing rules are implemented and tested. The live demo uses a Wi-Fi relay, which is a star network. Direct phone-to-phone mesh is not possible from a web page, so it is our next phase."
- **Does it work without internet?** "Yes, over a local network. The laptop runs the relay."
- **What if the laptop is off?** "SOS stays saved on the phone and is sent when the link returns. The relay is a single point of failure today."
- **Is it secure?** "Only provisioned devices are accepted: messages are signed and encrypted, and the relay needs a pairing code. It is not certified for life-critical use."
- **Login?** "Login pages exist but are switched off for the demo."

## If something fails

- Reload all three pages; check the terminal is still running.
- "Pairing needed": enter the code the terminal prints in Settings → Wi-Fi relay.
- SOS not arriving: check "Wi-Fi link" on the phone. An SOS from a phone that is not set up arrives marked **Unverified**; set it up (step 5) for a verified alert and a receipt.
- Phone can't connect: same network? Guest Wi-Fi often blocks devices; use a hotspot. Allow incoming connections if macOS asks.
- Backup: show everything on the Mac with `npm run dev`, and take a screen recording of a successful practice run tonight.
