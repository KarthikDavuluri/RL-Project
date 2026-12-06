# Project audit (enhancement pass)

Method: read every module of the existing code base, then **wrote failing tests for each suspected defect first** (`tests/audit/probes.test.ts`, now permanent regression tests) so findings are evidence, not opinion. Baseline: 80 tests, all passing — which shows the original suite did not exercise concurrency, spoofing, partitions or restart paths. A file existing did not mean a feature worked.

## Defects found and fixed
| # | Area | Finding (reproduced by a test) | Fix |
|---|---|---|---|
| 1 | Mesh/concurrency | The same frame arriving 4× at once (e.g. over two transports) was **processed 3 times** — dedup was check-then-add across awaits | Inbound pipeline is strictly serialised (`onFrame` promise chain) |
| 2 | Mesh/partition | A relay forwarded once and its dedup table then **discarded the origin's retransmission**, so an SOS never crossed a healed partition | Relays keep ACK-requiring copies (`requiresAck`) and re-forward with back-off until they *see the ACK pass*; ACK carries a decodable `ackedMessageId` |
| 3 | Security/ACK | Any key-holder could ACK any message id; ACKs were not bound to our message, emergency, or destination | `ackAllowed()` binds ACK → our stored OUT message, same emergency id, expected sender (exact node / command type / team) |
| 4 | Bluetooth | Concurrent `send()` calls **interleaved 20-byte chunks**, corrupting frames | Serialised TX chain |
| 5 | Bluetooth | Chooser cancelled vs. device without the UART service were conflated | Cancelled = DISCONNECTED; unusable device/permission failure = ERROR, GATT closed |
| 6 | SOS | The "Emergency ID (automatic)" shown in the form was **not the id actually used** | `createSOS` accepts the pre-allocated id |
| 7 | SOS | Double-tap guard key ignored node/id → unrelated identical SOS could collapse into one | Key includes node id and id |
| 8 | Restart | In-flight (`TRANSMITTING`) queue items had no recovery path | `recoverQueue()` at start (requeue + expire) with audit entry |
| 9 | Simulation | Simulated ids could in principle enter the real network/DB | `SIM-` ids dropped by router and manager (unless MAC `SIM`, which a real node never accepts); audited |
| 10 | Mesh | Re-ACK flood: every redundant path copy triggered a flooded re-ACK | Re-ACK only after 30 s (a real retransmission) and undirected |
| 11 | Security | Backup restore was open to citizens/rescue → could inject an admin account; plaintext backups contained hashes + network key | Restore is command-only + password re-entry; exports are passphrase-encrypted (AES-GCM/PBKDF2 310k) |
| 12 | Security | Session survived account deletion/disable/role change | `currentUser()` revalidates; password change added |
| 13 | Security | Network-key provisioning/removal not audited | Audited |
| 14 | DB | `incidentReports.orderBy('createdAt')` threw (no index) | v3 adds index; query no longer depends on it |
| 15 | Radio | LoRa had no band/power/duty-cycle guard, no reconnection | `LoRaRegions` guard-rails, sliding-window duty limiter (defer, not drop), serial reconnection |
| 16 | Status | "Transmitting" shown after handing a frame to the same-device channel | Only a *physical* transport can raise it (fixed earlier in session) |
| 17 | Code quality | Hidden placeholder elements, `void x` import hacks, side effect inside a React state updater | Removed/fixed |
| — | Reports | Suspected Resolved/Open discrepancy | **Not a bug** (`tests/unit/reports.test.ts`) |

## Verified working (by test)
SOS creation → IndexedDB → queue → transport → ACK-driven status; duplicate/replay/TTL logic; HMAC + AES-GCM; queue retry/priority/expiry; multi-node (separate DB) delivery, assignment, rescue workflow, completion; offline shell precache; offline tiles with no `fetch`; routing; simulation isolation; BLE/LoRa adapters against realistic mocks.

## Still incomplete / known limitations
- **No physical hardware has been tested** (see HARDWARE_TESTING.md). No bridge firmware is shipped.
- Shared network key: no per-node identity, rotation or revocation; IndexedDB and decrypted message copies are unencrypted at rest.
- Directed forwarding only helps unicast to concrete node ids (ACK, STATUS_UPDATE, INSTRUCTION); traffic to `command-center`/`team:` floods. No congestion control.
- Relay copies of non-ACK message types (HELLO, TEAM_STATUS, RELAY_NOTICE) are sent once.
- No end-to-end browser tests (Playwright) — portals are covered at the service level plus manual runs. Rescue-portal pages were not clicked through in a browser this pass.
- Dev-only dependency advisory (`deepmerge` via `workbox-build`/`vite-plugin-pwa`) — build tool, not shipped; `npm audit --omit=dev` = 0.
- Dead-code scan was manual (no tool); there is no separate "repositories" layer — services use the Dexie tables directly (documented, not refactored).


---
# Phase 2 audit (security, reliability, end-to-end)
Method again: write the failing test first. This pass added a real-browser layer (Playwright against the **production build** with service worker and CSP), and it found defects the 132 in-process tests could not.

## Defects found and fixed in phase 2
| # | Found by | Finding | Fix |
|---|---|---|---|
| 1 | review | Network key stored as plaintext base64 in IndexedDB; plaintext key export in the UI | vault-wrapped keyring (non-extractable vault key), versioned keys, encrypted export only, legacy key migrated + deleted |
| 2 | review | Shared key authenticated *membership* only: any key holder could forge ACK/ASSIGNMENT/INSTRUCTION/STATUS_UPDATE | per-node ECDSA identity + authority-signed certificates; sender-role policy per message type; revocation (CRL) and rotation |
| 3 | review | **Stored XSS**: citizen/team/shelter names were interpolated into Leaflet popup HTML | popups/tooltips/markers built with `textContent` DOM nodes; static test forbids HTML sinks |
| 4 | review | Service functions trusted the UI for authorisation; a tampered session role would have passed | async `assertCan()` verifies the *account* role in the DB; restore/provisioning/import guarded; denials audited |
| 5 | review | Backups restorable by citizens; plaintext backups | command-only restore with re-auth; encrypted exports; keystore never exported |
| 6 | E2E | A fresh citizen phone was forced into "Set up this command center" — **citizens could not register on a new device** | login offers Sign in / Register as citizen / Register rescue device / Set up command center |
| 7 | E2E | Rescue-team accounts existed only on the command device — a rescue device could not log in | rescue devices create a local account, then adopt the command center's team id from the provisioning bundle |
| 8 | E2E | **ACKs from rescue teams were rejected** by the new sender policy (ASSIGNMENT never confirmed) | ACK policy = any certified node, with *per-message* role binding in `ackAllowed` (new forgery test) |
| 9 | E2E | **Lost update after a peer restart**: a message was marked "seen" before processing finished; the retry was then silently re-ACKed without being applied (rescue COMPLETED never reached command) | exactly-once: id recorded as seen only after processing; handler failure ⇒ no ACK; retransmission counter `rt` makes real retries re-ACK immediately |
| 10 | E2E | Retries waited out a 32 s back-off after a peer reloaded | HELLO on connect, boot id in HELLO, immediate resend when a neighbour (re)appears, expedite after own restart |
| 11 | review | SOS saved but never queued (crash / quota) would vanish silently | `recoverOrphanSOS` at start and every minute; failed/expired SOS requeued |
| 12 | review | Throwing transport driver would reject `flush` | caught: failed attempt, message stays queued |
| 13 | review | No storage-pressure handling; DB open failure left a blank app | quota ⇒ reclaim expired data + retry once, clear StorageError otherwise; recovery screen (retry / salvage / confirmed reset); persistent storage requested |
| 14 | review | Routing: single route per destination, no staleness, logical destinations flooded | multi-candidate RouteTable with FRESH/STALE/EXPIRED, bans, confirmation by ACK, logical destinations; CRITICAL SOS always floods |

## Dependency audit (including dev)
`npm audit`: 6 → **4 low**. `glob` (moderate) fixed via `overrides` to 14.0.4 (patched minimatch 11). The remaining 4 are one advisory — `deepmerge` prototype poisoning (≤4.3.1, **no patched release exists**) — reaching the build chain `vite-plugin-pwa → workbox-build → @rollup/plugin-node-resolve`; build-time only, nothing ships. npm's suggested "fix" is a nonsensical downgrade to `vite-plugin-pwa@0.2.1`, deliberately not applied. `npm audit --omit=dev` = 0.

## Existing tests changed (all 132 preserved in intent)
Three assertions were updated because the *schema/audit vocabulary* legitimately changed: DB version 3→4 (`migration.test.ts`, table list), `keystore` excluded from backup coverage, audit action `key.provision`→`key.install`. No test was deleted or weakened otherwise.


---
# Phase 3 audit (final software validation)
New defects found and fixed this phase (each by a failing test or browser run first):
| # | Found by | Finding | Fix |
|---|---|---|---|
| 1 | review | A restored OLD backup could un-revoke a device in the `devices` table and let the authority re-provision it; restores could shrink the audit log | revocation is decided by the signed CRL (keystore, never restored); restore merges `devices`/`auditLogs`, re-syncs revocations from the CRL after every restore |
| 2 | scenario tests | A device revoked while offline was never told (nobody hands it the CRL) | any certified node that drops a revoked sender sends it the signed CRL (sealed with the key version it still holds); device shows **DEVICE REVOKED** and refuses re-provisioning; *Re-enrol as new* creates a new identity |
| 3 | scenario tests | No UI path to re-provision a pinned device (key outdated / replaced authority) | Settings → "Refresh keys / join a different authority" with an explicit *authority replaced* tick and fingerprint check; header chip *key outdated — re-provision* |
| 4 | reorder test | A late `ASSIGNMENT_RESPONSE` rolled a COMPLETED assignment back to ACCEPTED | responses only apply while the assignment is still RECEIVED |
| 5 | E2E | Fire-and-forget team positions were never re-sent (a static team vanished after one missed packet) | re-announced every 30 s |
| 6 | E2E | Origin retransmissions were dropped as duplicates by relays and, after a reload, throttled as redundant by the destination | transmission clock `rt` (ms since creation) on every send: relays pass on a higher `rt`; the destination re-ACKs it at once; restarts expedite the queue; a restarted peer (new boot id in HELLO) triggers immediate resend |
| 7 | E2E | ACK persisted but page died before the status advanced → SOS stuck on "Queued" with an ACKED queue entry | `recoverOrphanSOS` repairs status from the stored acknowledgement evidence |
| 8 | harness | The multi-DB test harness raced background work across database switches (test-only) | harness settles each node before switching |
| 9 | E2E | Citizen devices could not see the sign-in form on a fresh device; test sign-out raced navigation | tabs on Login; tests wait for sign-out |
Tests added: 22 (212 total; was 190). E2E: 19 (was 10).
Open: see PRODUCTION_READINESS.md. Firefox not run. Two long E2E specs showed host-load stalls in 2/8 repeats.
