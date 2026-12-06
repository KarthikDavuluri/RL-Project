import Dexie, { type Table } from 'dexie'
import type {
  User, Citizen, RescueTeam, TeamMember, Emergency, Assignment, RescueUpdate, CommNode, Shelter, Hospital,
  MapPackage, DisasterZone, IncidentReport, AuditLog, AppSetting, Severity,
} from '@/types'
import type { WireMessage } from '@/communication/schema'
import type { RouteEntry } from '@/communication/RouteTable'
import type { DeviceRecord } from '@/security/identity'

export type QueueState = 'PENDING' | 'TRANSMITTING' | 'AWAITING_ACK' | 'ACKED' | 'FAILED' | 'EXPIRED' | 'RELAYED_OUT'
export interface StoredMessage {
  messageId: string; emergencyId: string; direction: 'OUT' | 'IN' | 'RELAY'
  messageType: string; severity: Severity; sourceNodeId: string; destinationNodeId: string
  envelope: WireMessage; receivedAt: string; route: string[]; viaTransport?: string
}
export interface QueueItem {
  messageId: string; envelope: WireMessage; kind: 'ORIGIN' | 'RELAY'
  /** Higher = sent first. Critical SOS = 100. */
  priority: number; state: QueueState; attempts: number; maxAttempts: number
  nextAttemptAt: number; lastError?: string; lastAttemptAt?: number
  createdAt: number; expiresAt: number; requiresAck: boolean
}
export interface AckRecord { id: string; messageId: string; emergencyId: string; fromNodeId: string; stage: string; receivedAt: string }
export interface SeenMessage { messageId: string; seenAt: number }
export interface MapTile { key: string; packageId: string; z: number; x: number; y: number; blob: Blob }

export class RescueLinkDB extends Dexie {
  users!: Table<User, string>
  citizens!: Table<Citizen, string>
  rescueTeams!: Table<RescueTeam, string>
  teamMembers!: Table<TeamMember, string>
  emergencies!: Table<Emergency, string>
  assignments!: Table<Assignment, string>
  rescueUpdates!: Table<RescueUpdate, string>
  communicationNodes!: Table<CommNode, string>
  messages!: Table<StoredMessage, string>
  messageQueue!: Table<QueueItem, string>
  acknowledgements!: Table<AckRecord, string>
  shelters!: Table<Shelter, string>
  hospitals!: Table<Hospital, string>
  mapPackages!: Table<MapPackage, string>
  disasterZones!: Table<DisasterZone, string>
  incidentReports!: Table<IncidentReport, string>
  auditLogs!: Table<AuditLog, string>
  applicationSettings!: Table<AppSetting, string>
  seenMessages!: Table<SeenMessage, string>
  mapTiles!: Table<MapTile, string>
  /** @deprecated v3 single-route cache, superseded by routeEntries (kept so old backups/migrations stay valid). */
  routes!: Table<{ destination: string; nextHop: string; hops: number; updatedAt: number }, string>
  routeEntries!: Table<RouteEntry, string>
  /** Key material lives here and is NEVER exported/backed up: non-extractable CryptoKeys + vault-wrapped secrets. */
  keystore!: Table<{ key: string; value: unknown }, string>
  devices!: Table<DeviceRecord, string>

  constructor(name: string) {
    super(name)
    // another tab upgraded the schema: release our connection so the upgrade can proceed, then reload with fresh code
    this.on('versionchange', () => { this.close(); if (typeof window !== 'undefined' && typeof location !== 'undefined') setTimeout(() => location.reload(), 300) })
    // v1 — initial schema
    this.version(1).stores({
      users: 'id, &username, role, linkedId',
      citizens: 'id, userId',
      rescueTeams: 'id, userId, availability',
      teamMembers: 'id, teamId',
      emergencies: 'id, citizenId, status, computedSeverity, createdAt, assignedTeamId',
      assignments: 'id, emergencyId, teamId, status',
      rescueUpdates: 'id, assignmentId, emergencyId, teamId, createdAt',
      communicationNodes: 'id, type, state',
      messages: 'messageId, emergencyId, direction, messageType, receivedAt',
      messageQueue: 'messageId, state, priority, nextAttemptAt',
      acknowledgements: 'id, messageId, emergencyId',
      shelters: 'id, packageId',
      hospitals: 'id, packageId',
      mapPackages: 'id',
      disasterZones: 'id, packageId',
      incidentReports: 'id, emergencyId',
      auditLogs: 'id, at, action',
      applicationSettings: 'key',
    })
    // v2 — offline tile storage + persistent replay-protection table.
    // Migration backfills `verified` and `priorityRules` on pre-v2 emergency records.
    this.version(2)
      .stores({ seenMessages: 'messageId, seenAt', mapTiles: 'key, packageId' })
      .upgrade(async (tx) => {
        await tx.table('emergencies').toCollection().modify((e: Partial<Emergency>) => {
          if (e.verified === undefined) e.verified = true
          if (!e.priorityRules) e.priorityRules = []
        })
      })
    // v3 — learned routes (directed forwarding) + createdAt index for incident reports. Purely additive: no data is rewritten.
    this.version(3).stores({ routes: 'destination, updatedAt', incidentReports: 'id, emergencyId, createdAt' })
    // v4 — security: keystore (non-extractable keys, wrapped network keys), provisioned-device registry, multi-candidate routes. Additive.
    this.version(4).stores({ keystore: 'key', devices: 'nodeId, role, revoked', routeEntries: 'key, destination, updatedAt' })
  }
}

export const TABLE_NAMES = [
  'users', 'citizens', 'rescueTeams', 'teamMembers', 'emergencies', 'assignments', 'rescueUpdates', 'communicationNodes',
  'messages', 'messageQueue', 'acknowledgements', 'shelters', 'hospitals', 'mapPackages', 'disasterZones',
  'incidentReports', 'auditLogs', 'applicationSettings', 'seenMessages', 'routes', 'routeEntries', 'devices',
] as const

/**
 * Each browser tab is one logical *device profile* with its own database. This lets several nodes
 * (e.g. a citizen device and a command-center device) run on one machine for real local-transport testing.
 * Profile is chosen with ?node=<name> and remembered per tab; default is "main".
 */
export function currentProfile(): string {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '').get('node')
    if (q) { sessionStorage.setItem('rl.profile', q.replace(/[^a-z0-9_-]/gi, '').slice(0, 24)) }
    return sessionStorage.getItem('rl.profile') || 'main'
  } catch { return 'main' }
}

let _db: RescueLinkDB | null = null
export function getDb(): RescueLinkDB {
  if (!_db) _db = new RescueLinkDB(`rescuelink-${currentProfile()}`)
  return _db
}
/** Test helper: replace the database singleton. */
export function setDb(db: RescueLinkDB | null) { _db = db }

async function defaultReclaim() { const m = await import('./maintenance'); return m.reclaimSpace() }
export class StorageError extends Error {
  constructor(message: string, public cause?: unknown) { super(message); this.name = 'StorageError' }
}
/** Wrap DB operations so quota / blocked / closed-database failures surface as a clear error. */
export async function safely<T>(label: string, fn: () => Promise<T>, reclaim: () => Promise<unknown> = defaultReclaim): Promise<T> {
  try { return await fn() } catch (e) {
    if ((e as Error)?.name === 'QuotaExceededError') {
      // free expired/regenerable data (never emergencies) and retry once
      try { await reclaim(); return await fn() } catch (e2) { if ((e2 as Error)?.name !== 'QuotaExceededError') throw e2 }
    }
    const name = (e as Error)?.name
    if (name === 'QuotaExceededError') throw new StorageError(`Device storage is full while ${label}. Free space or export and clear old data.`, e)
    if (name === 'DatabaseClosedError' || name === 'UnknownError') throw new StorageError(`Local database unavailable while ${label}.`, e)
    throw e
  }
}
