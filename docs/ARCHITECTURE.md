# Architecture

```
UI (React, Tailwind, Framer Motion)  ── hooks (useLive = Dexie liveQuery, useGeolocation)
        │
services/  emergency · assignment · prioritization · auth · inbound · maps · reports · simulation
        │                         │
database/ (Dexie, IndexedDB)   communication/ (CommunicationManager)
                                  ├─ TransportInterface ← BluetoothTransport | LoRaTransport | LocalTabTransport(dev)
                                  ├─ MeshRouter (pure decisions)  ├─ MessageQueue (store-and-forward)
                                  ├─ MessageSerializer / Encryption / Dedup / Acknowledgement / NodeRegistry
```
**Node = device profile.** Each browser tab uses database `rescuelink-<profile>` (`?node=<name>`, default `main`). A device is one communication node; the signed-in role decides its node type.

**Data flow (SOS).** `createSOS` validates (zod) → prioritises → writes `emergencies` → `CommunicationManager.send` seals (HMAC+AES-GCM), writes `messages` + `messageQueue` in one transaction → `flush` hands frames to *connected* transports → ACK/RELAY_NOTICE messages arrive through `onFrame` → `inbound.ts` advances status monotonically (`advanceStatus`).
Status truth table: `QUEUED` = enqueued; `TRANSMITTING` = a *physical* transport accepted the frame; `RELAYED` = a relay's RELAY_NOTICE arrived; `RECEIVED_BY_COMMAND` = automatic ACK from a command node; `ACKNOWLEDGED` = operator verified; `RESCUE_ASSIGNED`/`RESOLVED` = STATUS_UPDATE from command.

**Database (Dexie v3).** Tables: users, citizens, rescueTeams, teamMembers, emergencies, assignments, rescueUpdates, communicationNodes, messages, messageQueue, acknowledgements, shelters, hospitals, mapPackages, disasterZones, incidentReports, auditLogs, applicationSettings, plus `seenMessages` (replay protection) and `mapTiles`. v2 migration backfills `verified`/`priorityRules`; v3 (additive) adds `routes` and a `createdAt` index on `incidentReports` (tested v1→v3 and v2→v3 with data preserved). Multi-record changes (`assignTeam`, `respondToAssignment`, `updateProgress`, message+queue writes, `advanceStatus`) run in transactions. Conflict resolution for the same emergency from several nodes: `mergeEmergency` (furthest status wins, operator-set override/assignment preserved, otherwise newest `updatedAt`). Backup/restore: Settings → JSON export / transactional restore.

**Prioritisation rules (deterministic, no ML).** Final severity = highest matched rule; rules never lower the citizen's own estimate. The command center recomputes priority on receipt instead of trusting the sender, and operators can override (audited).
| Id | Severity | Rule |
|---|---|---|
| C1 | CRITICAL | Life-threatening injury (selected, or keywords such as unconscious / not breathing / severe bleeding) |
| C2 | CRITICAL | Trapped person |
| C3 | CRITICAL | Building collapse with ≥1 victim |
| C4/C5 | CRITICAL | Medical emergency or any emergency self-rated Critical |
| H1 | HIGH | ≥3 people with injuries |
| H2 | HIGH | Flood self-rated High+ |
| H3 | HIGH | Fire with people |
| H4/H5/H6 | HIGH | Earthquake with injuries · serious injury · self-rated High |
| M1–M3 | MEDIUM | Minor injury · food/water shortage · self-rated Medium |
| L1 | LOW | General assistance |

**Simulation isolation.** `services/simulation/engine.ts` has its own virtual nodes/queues/dedup stores, reuses `MeshRouter.route`, and never imports the database or `CommunicationManager` (test: zero writes to any table).

**Addressing.** `command-center` (any command node), `*` (broadcast), `team:<teamId>` (alias held by that team's device), or a concrete `nodeId` (e.g. the SOS origin, used for ACKs and status updates).
