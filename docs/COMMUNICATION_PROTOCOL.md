# Communication protocol (v1)

## Message (JSON, UTF-8, validated by `wireMessageSchema`, `strict` — unknown fields rejected)
| Field | Notes |
|---|---|
| `v` | `1` — other versions are rejected |
| `messageId`, `emergencyId` | unique ids |
| `sourceNodeId`, `destinationNodeId` | node id, `command-center`, `*`, or `team:<id>` |
| `messageType` | SOS, ACK, RELAY_NOTICE, ASSIGNMENT, ASSIGNMENT_RESPONSE, RESCUE_UPDATE, INSTRUCTION, STATUS_UPDATE, HELLO, TEAM_STATUS, KEY_UPDATE, REVOCATION, HAZARD, SHELTER_STATUS, SOS_AUDIO |
| `timestamp` | ISO-8601; replay window 72 h, future skew 10 min |
| `latitude`, `longitude`, `severity` | header fields (plaintext — visible to relays) |
| `payload` | per-type schema (validated after decryption). When encrypted it is `{}` and `enc = {iv, ct}` carries AES-GCM(payload) |
| `ttl` (initial 5), `hopCount`, `route[]`, `acknowledged`, `nh` | mutable in transit; **not** covered by the MAC. `nh` (optional) is a *next-hop hint*: for unicast replies only the named neighbour forwards; absent = flood. Retransmissions drop the hint |
| `kv` | network key version (covered by the MAC; absent = legacy v1 peer) |
| `sig`, `cert` | ECDSA P-256 signature over the MAC'd bytes + the sender's authority-issued certificate `[1,nodeId,role,signPub,ecdhPub,iat,exp,authorityId,sig]` |
| `rt` | transmission clock set by the origin on every send (milliseconds since creation; mutable, not MACed): a higher `rt` marks a genuine retransmission — relays pass it on again and the destination re-ACKs it at once; equal `rt` = redundant path copy, ignored |
| `mac` | base64 HMAC-SHA256 over the immutable fields, or `UNSIGNED` |

## Frames
`'R''L' | ver(1) | len(2,BE) | CRC-16/CCITT(2,BE) | body`. Fragment (MTU-limited links, e.g. LoRa 200 B): `'R''F' | frameId | idx | total | chunk`, reassembled with a 30 s timeout. BLE notifications are re-framed with `FrameStreamParser` (resyncs on garbage).

## Receive pipeline
reassemble → frame/CRC → schema → **authenticate** (INVALID dropped; the app runs with strict signing: every message except HELLO needs a valid signature from a certified, unrevoked sender, otherwise it is dropped and logged. Exception: a completely unsigned SOS from a never-provisioned phone is accepted, marked Unverified and not acknowledged) → freshness → loop check → dedup (persistent) → deliver / forward → decrypt + payload schema → handlers → ACK.

## Message types added in phase 2
`KEY_UPDATE` (authority → one device: new key version wrapped to that device's ECDH key, sealed with the previous key) and `REVOCATION` (authority → `*`: signed CRL). Sender policy once an authority is pinned: ACK/RELAY_NOTICE need any valid certificate (WHO may acknowledge WHAT is checked by `ackAllowed` using the certified role); ASSIGNMENT, INSTRUCTION, STATUS_UPDATE, KEY_UPDATE, REVOCATION need a COMMAND_CENTER certificate; RESCUE_UPDATE, ASSIGNMENT_RESPONSE, TEAM_STATUS need RESCUE_TEAM or COMMAND_CENTER; HELLO is open. SOS is open to any role: signed by a certified, unrevoked device it is verified; completely unsigned from an unprovisioned phone it is shown as Unverified.

## Exactly-once processing
A message id is recorded as seen only AFTER it was fully processed (and ACKed). A crash/unload mid-processing leaves it unseen, so the sender's retry is processed instead of being silently re-ACKed. If a handler throws, no ACK is sent.

## Hard rules
`SIM-` emergency ids are never accepted from the network. Receive handling is serialised per node. An ACK is accepted only if it matches one of **our own outgoing** messages (same emergency id) and comes from a node allowed to acknowledge it (exact destination node, a command node for `command-center`, a rescue node for `team:<id>`). Redundant copies of an already-ACKed message are re-ACKed at most every 30 s.

## Acknowledgement semantics
`ACK{ackedMessageId, stage}`: `RECEIVED` (automatic at destination), `ACKNOWLEDGED` (operator verified). Sent to the original source with a fresh TTL. A retransmission that reaches an already-delivering destination is re-ACKed but not re-processed. `RELAY_NOTICE` is sent by a relay for SOS packets and drives *Relayed*. ACK-requiring types: SOS, ASSIGNMENT, ASSIGNMENT_RESPONSE, RESCUE_UPDATE, INSTRUCTION.

## Queue & retries
States: PENDING → AWAITING_ACK → ACKED | FAILED | EXPIRED (relay copies: → RELAYED_OUT). Exponential back-off (2 s base). Retry limit: 60 for SOS, 8 otherwise, 6 for relay copies (relays hold ACK-requiring copies until they see the ACK pass); waiting for a transport does **not** consume attempts. Expiry 72 h (SOS) / 24 h. Priority: critical SOS first, then ACK/assignments. FAILED items stay in the table and can be retried manually.
