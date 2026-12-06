/**
 * Deterministic, rule-based emergency prioritisation (no ML). The final severity is the HIGHEST severity any rule
 * produces, so a rule can only raise priority above the citizen's own estimate – it never lowers it.
 * The rules and ids are documented in docs/ARCHITECTURE.md and surfaced to operators in the UI.
 */
import { SEVERITY_RANK, type EmergencyCategory, type InjuryLevel, type Severity } from '@/types'

export interface PriorityInput { category: EmergencyCategory; peopleAffected: number; injuryLevel: InjuryLevel; injuryInfo?: string; selfSeverity: Severity; description?: string }
export interface PriorityRule { id: string; severity: Severity; text: string; test: (i: PriorityInput) => boolean }

const LIFE_THREAT = /\b(unconscious|not breathing|no pulse|cardiac|heart attack|severe bleeding|bleeding heavily|heavy bleeding|choking|stroke|crushed|drowning|seizure|unresponsive)\b/i
const hasInjury = (i: PriorityInput) => i.injuryLevel !== 'NONE'

export const PRIORITY_RULES: PriorityRule[] = [
  { id: 'C1', severity: 'CRITICAL', text: 'Life-threatening injury reported', test: (i) => i.injuryLevel === 'LIFE_THREATENING' || LIFE_THREAT.test(`${i.injuryInfo ?? ''} ${i.description ?? ''}`) },
  { id: 'C2', severity: 'CRITICAL', text: 'Person trapped', test: (i) => i.category === 'TRAPPED_PERSON' },
  { id: 'C3', severity: 'CRITICAL', text: 'Building collapse with victims', test: (i) => i.category === 'BUILDING_COLLAPSE' && i.peopleAffected >= 1 },
  { id: 'C4', severity: 'CRITICAL', text: 'Immediate medical emergency (self-rated critical)', test: (i) => i.category === 'MEDICAL' && i.selfSeverity === 'CRITICAL' },
  { id: 'C5', severity: 'CRITICAL', text: 'Citizen rated the emergency critical', test: (i) => i.selfSeverity === 'CRITICAL' },
  { id: 'H1', severity: 'HIGH', text: 'Multiple injured people', test: (i) => hasInjury(i) && i.peopleAffected >= 3 },
  { id: 'H2', severity: 'HIGH', text: 'Severe flooding', test: (i) => i.category === 'FLOOD' && SEVERITY_RANK[i.selfSeverity] >= SEVERITY_RANK.HIGH },
  { id: 'H3', severity: 'HIGH', text: 'Fire with people nearby', test: (i) => i.category === 'FIRE' && i.peopleAffected >= 1 },
  { id: 'H4', severity: 'HIGH', text: 'Earthquake with injuries', test: (i) => i.category === 'EARTHQUAKE' && hasInjury(i) },
  { id: 'H5', severity: 'HIGH', text: 'Serious injury', test: (i) => i.injuryLevel === 'SERIOUS' },
  { id: 'H6', severity: 'HIGH', text: 'Citizen rated the emergency high', test: (i) => i.selfSeverity === 'HIGH' },
  { id: 'M1', severity: 'MEDIUM', text: 'Minor injuries', test: (i) => i.injuryLevel === 'MINOR' },
  { id: 'M2', severity: 'MEDIUM', text: 'Food and water shortage', test: (i) => i.category === 'FOOD_WATER' },
  { id: 'M3', severity: 'MEDIUM', text: 'Citizen rated the emergency medium', test: (i) => i.selfSeverity === 'MEDIUM' },
]
export function prioritize(i: PriorityInput): { severity: Severity; rules: string[] } {
  const hit = PRIORITY_RULES.filter((r) => r.test(i))
  if (!hit.length) return { severity: 'LOW', rules: ['L1: General assistance'] }
  const top = hit.reduce((m, r) => (SEVERITY_RANK[r.severity] > SEVERITY_RANK[m] ? r.severity : m), 'LOW' as Severity)
  return { severity: top, rules: hit.filter((r) => r.severity === top).map((r) => `${r.id}: ${r.text}`) }
}
