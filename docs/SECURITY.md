# Security

## Threat model
Offline disaster network; devices may be lost, captured or run by hostile users; radio is open to eavesdropping, injection and replay; there is no server, CA or internet. **In scope:** forged/replayed/tampered packets, rogue or revoked devices, citizen devices pretending to be the command center, key theft from storage dumps/backups, XSS through network-supplied text, privilege escalation inside the UI/services. **Out of scope / not protected:** malicious code already running in this origin on an unlocked profile, a compromised OS/browser, traffic analysis (locations and severities are header fields visible to relays), denial of service by jamming.

## Key management (phase 2)
| Layer | Mechanism |
|---|---|
| Network key | 256-bit random, **versioned keyring**; HKDF-SHA256 → HMAC key + AES-256-GCM key (non-extractable CryptoKeys) |
| At rest | only **vault-wrapped ciphertext** (AES-256-GCM under a *non-extractable* per-device vault key held as an opaque browser CryptoKey). No plaintext key in IndexedDB, localStorage, settings or backups; the `keystore` table is never exported or restored. Legacy plaintext keys are migrated into the vault and deleted at first start. |
| Node identity | per-device ECDSA P-256 (sign) and ECDH P-256 (key agreement), **non-extractable** |
| Trust root | the first command center becomes the **authority**: it signs device certificates and revocation lists. Devices pin the authority public keys and the human-checked **fingerprint** |
| Certificates | `[1,nodeId,role,signPub,ecdhPub,issued,expires,authorityId,signature]`, 1-year lifetime, checked against pin, expiry and CRL |
| Messages | HMAC + AES-GCM under key version `kv` (covered by the MAC: no stripping/downgrade) **plus** ECDSA signature + certificate on every non-HELLO message from a provisioned node |
| Replay | timestamp window (72 h / 10 min skew) + persistent seen-id table; KEY_UPDATE cannot downgrade; CRL must increase |

### How offline nodes obtain keys
1. **Enrolment (any channel).** New device → `RLE1-` request containing only its public keys.
2. **Bundle (any channel).** Authority → `RLP1-` bundle = certificate + authority public keys + current key versions + CRL (+ team record for rescue devices), encrypted to the device's ECDH key (ephemeral-static ECDH → HKDF → AES-GCM, bound to the device id). Safe over QR, paper, chat or radio: only the target device can open it.
3. **Authenticity.** The operator reads the authority fingerprint aloud; the device owner types it; mismatch → import refused. Importing a different authority later is refused unless explicitly replacing trust.
4. **Rotation.** Authority creates version N+1, installs it, then sends each device a `KEY_UPDATE` (new key wrapped to that device, sealed with the old key still valid in the grace window, default 24 h, configurable). Devices that were out of range are caught up automatically as soon as *any* of their traffic reaches the authority (their messages reveal `kv`), or via HELLO. After the grace window the old version is RETIRED and refused; a device that missed everything must be re-provisioned with a new bundle.
5. **Revocation.** Authority adds the node to a signed CRL (version++), floods `REVOCATION`, and by default rotates the key *excluding* the revoked device. Receivers drop the node's messages even if its old key still verifies; CRL reaches stragglers via HELLO gossip with the authority; revoked ids cannot be re-provisioned.
6. **Backward compatibility.** Messages without `kv` are verified as key v1; `RLK1-` codes still import as v1 (legacy single-key mode: no certificates, no role enforcement). New messages always carry `kv`, so un-upgraded peers cannot verify them: upgrade or re-provision all nodes together.

### Encrypted exports
Backups (`.rlbackup.json`) and keyring exports (`RLK2-`) are passphrase-encrypted (PBKDF2-SHA256 310k + AES-256-GCM). The UI has **no plaintext export**. Backups never contain key material, so restoring on a new device requires re-provisioning.

## Authentication and authorisation
PBKDF2-HMAC-SHA256 210k iterations, per-user salt, constant-time compare; 5-failure lockout (60 s); 30 min idle / 12 h absolute sessions revalidated against the account on every load; password change; re-authentication for restore. **Service-layer authorisation** (`security/authz.ts`): every privileged operation (assign, override, close, restore, provisioning, rotation, revocation, imports, SOS creation) re-checks the *account's* role in the database — a tampered session blob cannot raise privileges; denials are audited. Self-registration can only create CITIZEN accounts; rescue-team devices create a local account that carries no network authority (authority comes only from the certificate). Headless/system contexts (message handlers, recovery) run without a session by design.

## Application hardening
Strict production **CSP** (`default-src 'self'`, no inline/eval scripts, `connect-src 'self'`, `object-src 'none'`); runtime guard blocks cross-origin fetch/XHR/beacon; **no HTML sinks** — map popups, tooltips and markers are built with DOM `textContent` (a stored-XSS vector was found and fixed); React escapes all other output; CSV export neutralises formula injection; imports are schema-validated; audit log for logins, overrides, assignments, key/CRL events, drops, recoveries.

## Residual risks (honest list)
- Code running in this origin can use the vault/identity keys; protect devices with OS disk encryption and a locked profile.
- Strict signing with one deliberate exception: unsigned, altered or revoked messages are refused, **except an SOS from a never-provisioned phone** (no key, no signature), which is accepted and marked **Unverified** so a stranger's emergency is not blocked. Fake alerts are therefore possible from anyone who can reach the network. Such an SOS gets no receipt, cannot use a provisioned device's id and cannot change a verified record. Revocation is only as fast as the CRL spreads; assume a window.
- The Wi-Fi relay admits only devices holding its pairing code; anyone who has the code can use it until the relay restarts (or for as long as a fixed `RESCUELINK_TOKEN` is kept).
- Installing the relay's local Root CA makes the phone trust whoever holds its private key (`server/.cert/`). Protect that folder and remove the certificate from phones afterwards.
- No forward secrecy for message payloads; relays see headers (location, severity, addressing).
- Single authority device: if its keystore is lost, the network must be re-provisioned (export the keyring, keep the authority device safe; no multi-authority or threshold scheme).
- Clock-based replay protection assumes clocks within ±10 min. Jamming and traffic analysis are not addressed.
- Dev-only advisory: `deepmerge` (low, build tooling via workbox, no upstream fix); `npm audit --omit=dev` = 0.

## Phase 3 — recovery scenarios (all covered by `tests/security/recovery.test.ts` unless noted)
| Scenario | What happens | Safe recovery |
|---|---|---|
| **A** device missed one rotation | its next message (sealed with the old key, still in grace) reveals `kv`; the authority sends one wrapped `KEY_UPDATE` | automatic; version never decreases |
| **B** missed several rotations | same, but it jumps straight to the newest key in one update | automatic, only inside the grace window of the key it holds |
| **C** offline for days (grace expired) | everyone refuses its packets (`comm.drop.keyversion`); it sees newer-key packets it cannot read and shows **"key outdated — re-provision"** | operator issues a **fresh bundle** for the same identity; nothing is ever silently downgraded or upgraded |
| **D** command-center device replaced | the old authority's keystore is not exportable (non-extractable keys), so a **new authority** is created; devices refuse it unless the owner ticks *The command-center device was replaced* and re-types the NEW fingerprint | re-provision every device in person; old-authority certificates stop verifying |
| **E** revoked while disconnected | others drop it as revoked; any certified node it talks to hands it the signed CRL (sealed with the key it still holds); it never receives the new key | device shows **DEVICE REVOKED**; owner uses *Re-enrol this device as new* (new identity), operator provisions it |
| **Lost/stolen device** | revoke → CRL flood + key rotation excluding it | replacement enrols as a new identity |
| **Revoked device + old backup** | backups never contain keys; restore **cannot un-revoke** (revocation is decided by the signed CRL in the keystore; `devices` revocations and the audit log are merged, not overwritten; every restore re-syncs revocations from the CRL) | none needed; tested on both the authority and the revoked device |
| **Authority keystore lost** | no authority powers can be restored from any backup or export | start a new authority (scenario D) |

Two honest limits: the *authority* is a single point of trust, and a restore replaces ordinary data, so restoring an old backup on the authority also rolls back *non-security* records (assignments, incidents) — keep backups current.


## Login role codes
The login page has a **Select role** box (Citizen by default). *Rescue Team* and *Command Center* require a secret code for both sign-in and account creation. Only SHA-256 digests are in the source (`src/security/accessCodes.ts`); five wrong codes lock the gate for 30 s; a correct code with the wrong role is refused (the account's stored role must match). **Limits:** this is a client-side gate in an offline app — someone who can run code in the page can bypass it, and a short code can be brute-forced offline from the digest. Network authority never depends on it: it comes only from the certificate the command center issues.
