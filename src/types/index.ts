export type Role = 'CITIZEN' | 'RESCUE_TEAM' | 'COMMAND_CENTER'
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
export const SEVERITIES: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']
export const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 3, HIGH: 2, MEDIUM: 1, LOW: 0 }

export type EmergencyCategory =
  | 'MEDICAL' | 'FIRE' | 'FLOOD' | 'EARTHQUAKE' | 'BUILDING_COLLAPSE' | 'TRAPPED_PERSON' | 'FOOD_WATER' | 'OTHER'
export const CATEGORY_LABEL: Record<EmergencyCategory, string> = {
  MEDICAL: 'Medical Emergency', FIRE: 'Fire', FLOOD: 'Flood', EARTHQUAKE: 'Earthquake',
  BUILDING_COLLAPSE: 'Building Collapse', TRAPPED_PERSON: 'Trapped Person', FOOD_WATER: 'Food and Water', OTHER: 'Other Emergency',
}
export type InjuryLevel = 'NONE' | 'MINOR' | 'SERIOUS' | 'LIFE_THREATENING'
export type CommPriority = 'NORMAL' | 'HIGH' | 'URGENT'

/** Delivery/lifecycle status of an SOS, as seen by its originating device. */
export type EmergencyStatus =
  | 'CREATED' | 'QUEUED' | 'TRANSMITTING' | 'RELAYED' | 'RECEIVED_BY_COMMAND' | 'ACKNOWLEDGED' | 'RESCUE_ASSIGNED' | 'RESOLVED'
export const STATUS_ORDER: EmergencyStatus[] = [
  'CREATED', 'QUEUED', 'TRANSMITTING', 'RELAYED', 'RECEIVED_BY_COMMAND', 'ACKNOWLEDGED', 'RESCUE_ASSIGNED', 'RESOLVED',
]
export const STATUS_LABEL: Record<EmergencyStatus, string> = {
  CREATED: 'Created', QUEUED: 'Queued', TRANSMITTING: 'Transmitting', RELAYED: 'Relayed',
  RECEIVED_BY_COMMAND: 'Received by Command Center', ACKNOWLEDGED: 'Acknowledged',
  RESCUE_ASSIGNED: 'Rescue Assigned', RESOLVED: 'Resolved',
}

export type Availability = 'AVAILABLE' | 'BUSY' | 'RETURNING' | 'UNAVAILABLE'
export type AssignmentStatus =
  | 'RECEIVED' | 'ACCEPTED' | 'EN_ROUTE' | 'REACHED' | 'IN_PROGRESS' | 'VICTIM_RESCUED' | 'COMPLETED' | 'REJECTED'
export const ASSIGNMENT_FLOW: AssignmentStatus[] = ['RECEIVED', 'ACCEPTED', 'EN_ROUTE', 'REACHED', 'IN_PROGRESS', 'VICTIM_RESCUED', 'COMPLETED']
export const ASSIGNMENT_LABEL: Record<AssignmentStatus, string> = {
  RECEIVED: 'Assignment Received', ACCEPTED: 'Assignment Accepted', EN_ROUTE: 'Team En Route', REACHED: 'Team Reached Location',
  IN_PROGRESS: 'Rescue In Progress', VICTIM_RESCUED: 'Victim Rescued', COMPLETED: 'Mission Completed', REJECTED: 'Rejected',
}

export interface User {
  id: string; username: string; displayName: string; role: Role
  passwordHash: string; salt: string; iterations: number
  linkedId?: string // citizenId or rescueTeamId
  createdAt: string; updatedAt: string; disabled?: boolean
  failedAttempts?: number; lockedUntil?: number
}
export interface Citizen { id: string; userId: string; name: string; phone?: string; createdAt: string; updatedAt: string }
export interface RescueTeam {
  id: string; userId?: string; name: string; leaderName: string; leaderPhone?: string
  availability: Availability; lat?: number; lng?: number; locationAt?: string
  resources: { vehicles: number; medKits: number; boats: number; radios: number; personnel: number }
  nodeId?: string; createdAt: string; updatedAt: string
  /** Welfare check-in timer: last "I am safe" and the promised interval in minutes (0 / absent = off). */
  checkInAt?: string; checkInEveryMin?: number
}
export interface TeamMember { id: string; teamId: string; name: string; skill: string; createdAt: string }

export interface Emergency {
  id: string // emergencyId
  citizenId: string; name: string; category: EmergencyCategory; peopleAffected: number
  lat: number; lng: number; accuracy?: number; locationSource: 'GPS' | 'MANUAL'; locationCapturedAt: string
  injuryLevel: InjuryLevel; injuryInfo: string; selfSeverity: Severity
  /** Result of the deterministic rule engine. */
  computedSeverity: Severity; priorityRules: string[]
  /** Operator override; when set it wins over computedSeverity. */
  severityOverride?: Severity
  description: string; battery?: number; commPriority: CommPriority
  status: EmergencyStatus
  assignedTeamId?: string
  originNodeId: string
  verified: boolean // false when received unsigned
  acknowledgedByOperator?: boolean
  createdAt: string; updatedAt: string; resolvedAt?: string
  isOutgoing: boolean // created on this device
}
export const effectiveSeverity = (e: Pick<Emergency, 'computedSeverity' | 'severityOverride'>): Severity =>
  e.severityOverride ?? e.computedSeverity

export interface Assignment {
  id: string; emergencyId: string; teamId: string; status: AssignmentStatus
  rejectReason?: string; instructions?: string; assignedBy?: string
  createdAt: string; updatedAt: string
}
export interface RescueUpdate {
  id: string; assignmentId: string; emergencyId: string; teamId: string; stage: AssignmentStatus
  note?: string; rescued?: number; injured?: number; medicalNeeds?: string; resourcesNeeded?: string
  completedAt?: string; createdAt: string
}
export type NodeType = 'CITIZEN' | 'RESCUE_TEAM' | 'COMMAND_CENTER' | 'RELAY' | 'UNKNOWN'
export interface CommNode {
  id: string; type: NodeType; name: string; transports: string[]; capabilities: string[]
  state: 'ONLINE' | 'STALE' | 'OFFLINE'; lastSeen: string; lat?: number; lng?: number; rssi?: number; hops?: number; aliases?: string[]; boot?: string
}
export type MessageType =
  | 'SOS' | 'ACK' | 'RELAY_NOTICE' | 'ASSIGNMENT' | 'ASSIGNMENT_RESPONSE' | 'RESCUE_UPDATE'
  | 'INSTRUCTION' | 'STATUS_UPDATE' | 'HELLO' | 'TEAM_STATUS' | 'HAZARD' | 'SHELTER_STATUS' | 'SOS_AUDIO'
export type SupplyLevel = 'OK' | 'LOW' | 'OUT'
export interface ShelterStatus { occupancy: number; water: SupplyLevel; medical: SupplyLevel; note?: string; updatedAt: string }
export interface Shelter { id: string; name: string; lat: number; lng: number; capacity?: number; notes?: string; packageId?: string; status?: ShelterStatus }
export interface Hospital { id: string; name: string; lat: number; lng: number; beds?: number; notes?: string; packageId?: string }
export interface DisasterZone { id: string; name: string; kind: string; severity?: Severity; geojson: GeoJSON.Geometry; packageId?: string
  /** Set on hazard areas broadcast by the command center. `removed` keeps a tombstone so an old copy cannot bring it back. */
  live?: boolean; updatedAt?: string; removed?: boolean }
export interface MapPackage {
  id: string; name: string; description?: string; kind: 'TILES' | 'VECTOR' | 'SAMPLE' | 'PMTILES'
  bounds?: [number, number, number, number] // south, west, north, east
  minZoom?: number; maxZoom?: number; tileCount: number; tileFormat?: 'png' | 'jpg' | 'webp' | 'mvt'
  roadGeoJson?: GeoJSON.FeatureCollection; importedAt: string; isSample?: boolean
}
export interface IncidentReport { id: string; emergencyId?: string; title: string; body: string; authorId: string; createdAt: string }
export interface AuditLog { id: string; at: string; actorId?: string; actorRole?: Role; action: string; target?: string; detail?: string }
export interface AppSetting { key: string; value: unknown; updatedAt: string }
