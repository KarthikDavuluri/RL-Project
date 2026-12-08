import { z } from 'zod'
export const PROTOCOL_VERSION = 1
export const MESSAGE_TYPES = ['SOS','ACK','RELAY_NOTICE','ASSIGNMENT','ASSIGNMENT_RESPONSE','RESCUE_UPDATE','INSTRUCTION','STATUS_UPDATE','HELLO','TEAM_STATUS','KEY_UPDATE','REVOCATION','HAZARD','SHELTER_STATUS','SOS_AUDIO'] as const
export const COMMAND_CENTER_ID = 'command-center' // logical destination: any COMMAND_CENTER node
export const BROADCAST_ID = '*'
export const INITIAL_TTL = 5
export const MAX_TTL = 16

export const wireMessageSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  messageId: z.string().min(8).max(80),
  emergencyId: z.string().min(1).max(80),
  sourceNodeId: z.string().min(1).max(64),
  destinationNodeId: z.string().min(1).max(64),
  messageType: z.enum(MESSAGE_TYPES),
  timestamp: z.string().datetime(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
  payload: z.record(z.string(), z.unknown()),
  enc: z.object({ iv: z.string().max(64), ct: z.string().max(8192) }).optional(),
  ttl: z.number().int().min(0).max(MAX_TTL),
  hopCount: z.number().int().min(0).max(64),
  acknowledged: z.boolean(),
  route: z.array(z.string().max(64)).max(MAX_TTL + 4),
  /** Network key version used to seal/MAC this message (absent = legacy v1, pre-keyring peers). Covered by the MAC. */
  kv: z.number().int().min(1).max(65535).optional(),
  /** Sender authentication: ECDSA signature over the same bytes as the MAC + the sender's authority-issued certificate. */
  sig: z.string().max(128).optional(),
  cert: z.string().max(900).optional(),
  /** Transmission clock set by the ORIGIN on every send: milliseconds since the message was created, so every later (re)transmission carries a strictly larger value even if the sender restarted and lost its attempt counter (mutable, not MACed). Lets the destination tell a real retry (re-ACK now) from a redundant path copy (stay quiet). */
  rt: z.number().int().min(0).max(2_000_000_000).optional(),
  /** Next-hop hint for directed forwarding (mutable, not MACed). Absent = flood. */
  nh: z.string().max(64).optional(),
  mac: z.string().max(128),
}).strict()
export type WireMessage = z.infer<typeof wireMessageSchema>

/** Per-type payload schemas (validated after decryption). */
export const sosPayload = z.object({
  citizenId: z.string(), name: z.string().max(120), category: z.string(), peopleAffected: z.number().int().min(1).max(10000),
  injuryLevel: z.string(), injuryInfo: z.string().max(500), selfSeverity: z.string(), description: z.string().max(1000),
  battery: z.number().min(0).max(100).optional(), commPriority: z.string(), accuracy: z.number().optional(),
  locationSource: z.enum(['GPS', 'MANUAL']), locationCapturedAt: z.string(),
})
export const ackPayload = z.object({ ackedMessageId: z.string(), stage: z.enum(['RECEIVED', 'ACKNOWLEDGED']) })
export const relayNoticePayload = z.object({ relayedMessageId: z.string(), byNodeId: z.string() })
export const assignmentPayload = z.object({
  assignmentId: z.string(), teamId: z.string(), teamName: z.string(), instructions: z.string().max(1000).optional(),
  /** Snapshot so a rescue device that never heard the original SOS can still show full details. */
  emergency: z.object({ name: z.string(), category: z.string(), peopleAffected: z.number(), injuryInfo: z.string(), description: z.string(), createdAt: z.string(), originNodeId: z.string(), citizenId: z.string().optional(), battery: z.number().optional(), unverified: z.boolean().optional() }),
})
export const assignmentResponsePayload = z.object({ assignmentId: z.string(), teamId: z.string(), status: z.string(), reason: z.string().max(300).optional() })
export const rescueUpdatePayload = z.object({
  updateId: z.string(), assignmentId: z.string(), teamId: z.string(), stage: z.string(), note: z.string().max(500).optional(),
  rescued: z.number().int().min(0).optional(), injured: z.number().int().min(0).optional(),
  medicalNeeds: z.string().max(300).optional(), resourcesNeeded: z.string().max(300).optional(), completedAt: z.string().optional(),
})
export const instructionPayload = z.object({ text: z.string().max(1000), fromName: z.string().max(80).optional() })
export const statusUpdatePayload = z.object({ status: z.string(), severity: z.string().optional(), assignedTeamId: z.string().optional() })
export const helloPayload = z.object({
  nodeType: z.enum(['CITIZEN', 'RESCUE_TEAM', 'COMMAND_CENTER', 'RELAY']), name: z.string().max(80),
  transports: z.array(z.string()).max(8), capabilities: z.array(z.string()).max(16),
  /** newest network key version / revocation-list version this node holds (lets the authority detect lagging nodes) */
  kv: z.number().int().optional(), crl: z.number().int().optional(), boot: z.string().max(48).optional(), aliases: z.array(z.string().max(64)).max(4).optional(),
})
export const keyUpdatePayload = z.object({ version: z.number().int().min(1), graceMs: z.number().int().min(60_000).max(30 * 86400_000).optional(), w: z.object({ epk: z.string().max(128), iv: z.string().max(32), ct: z.string().max(256) }) })
export const revocationPayload = z.object({ crl: z.object({ v: z.number().int().min(0), revoked: z.array(z.string().max(64)).max(500), t: z.number(), k: z.string().max(16), sg: z.string().max(128) }) })
export const teamStatusPayload = z.object({
  teamId: z.string(), name: z.string(), availability: z.string(),
  /** Welfare check-in: when the team last confirmed it is safe, and how often it promised to (0 = timer off). */
  checkInAt: z.string().datetime().optional(), checkInEveryMin: z.number().int().min(0).max(240).optional(),
})
export const HAZARD_KINDS = ['FLOOD', 'BLOCKED_ROAD', 'FIRE', 'COLLAPSE', 'OTHER'] as const
export const MAX_HAZARD_POINTS = 100
export const hazardPayload = z.object({
  hazardId: z.string().min(1).max(60), name: z.string().min(1).max(80), kind: z.enum(HAZARD_KINDS), updatedAt: z.string().datetime(), removed: z.boolean().optional(),
  /** [lat, lng] corners of the danger area */
  ring: z.array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)])).min(3).max(MAX_HAZARD_POINTS),
})
export const SUPPLY_LEVELS = ['OK', 'LOW', 'OUT'] as const
export const shelterStatusPayload = z.object({
  shelterId: z.string().min(1).max(80), name: z.string().min(1).max(120), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  capacity: z.number().int().min(0).max(100000), occupancy: z.number().int().min(0).max(100000),
  water: z.enum(SUPPLY_LEVELS), medical: z.enum(SUPPLY_LEVELS), note: z.string().max(200).optional(), updatedAt: z.string().datetime(),
})
/** One piece of a short voice clip attached to an SOS. The whole clip is split so each packet stays small. */
export const AUDIO_CHUNK = 3600, MAX_AUDIO_CHUNKS = 48
export const sosAudioPayload = z.object({
  audioId: z.string().min(1).max(60), mime: z.string().regex(/^audio\/(webm|ogg|mp4)(;codecs=[a-z0-9.]+)?$/), durationMs: z.number().int().min(0).max(12_000),
  index: z.number().int().min(0).max(MAX_AUDIO_CHUNKS - 1), total: z.number().int().min(1).max(MAX_AUDIO_CHUNKS), data: z.string().min(1).max(AUDIO_CHUNK).regex(/^[A-Za-z0-9+/=]+$/),
})
export const PAYLOAD_SCHEMAS = {
  SOS: sosPayload, ACK: ackPayload, RELAY_NOTICE: relayNoticePayload, ASSIGNMENT: assignmentPayload,
  ASSIGNMENT_RESPONSE: assignmentResponsePayload, RESCUE_UPDATE: rescueUpdatePayload, INSTRUCTION: instructionPayload,
  STATUS_UPDATE: statusUpdatePayload, HELLO: helloPayload, TEAM_STATUS: teamStatusPayload, KEY_UPDATE: keyUpdatePayload, REVOCATION: revocationPayload, HAZARD: hazardPayload, SHELTER_STATUS: shelterStatusPayload, SOS_AUDIO: sosAudioPayload,
} as const

/** Message priority 0-100: critical SOS first, control traffic (ACK) next. */
export function messagePriority(m: Pick<WireMessage, 'messageType' | 'severity'>): number {
  const sev = { CRITICAL: 40, HIGH: 30, MEDIUM: 20, LOW: 10 }[m.severity]
  const base = { SOS: 50, ACK: 45, ASSIGNMENT: 40, ASSIGNMENT_RESPONSE: 35, RESCUE_UPDATE: 30, INSTRUCTION: 35, STATUS_UPDATE: 25, TEAM_STATUS: 15, RELAY_NOTICE: 5, HELLO: 1, KEY_UPDATE: 55, REVOCATION: 60, HAZARD: 28, SHELTER_STATUS: 12, SOS_AUDIO: 4 }[m.messageType]
  return base + sev
}
