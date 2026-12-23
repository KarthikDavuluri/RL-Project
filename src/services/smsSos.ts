/**
 * SOS as ONE short text message, for when the only way out is the phone's own SMS — over a cell tower if any survives,
 * or by satellite on phones/carriers with direct-to-device satellite texting. The web app cannot drive the phone's
 * radio; it fills in the phone's SMS app and the person taps Send. Whether it travels by satellite is decided by the
 * phone and the carrier, not by RescueLink.
 *
 * Format (plain ASCII so it fits one 160-character SMS):
 *   SOS RL1|EMG-ID|CAT|INJ|SEV|LOC|PEOPLE|LAT|LNG|NAME|NOTE|CHECK      (LOC: G = GPS fix, M = typed by hand)
 * CHECK = CRC-16 of everything before it (base-36): a garbled or edited message is refused, never half-read.
 */
import { crc16 } from '@/communication/MessageSerializer'
import { prioritize } from './prioritization'
import type { Emergency, EmergencyCategory, InjuryLevel, Severity } from '@/types'
import { getDb } from '@/database/db'
import { audit } from '@/database/audit'
import { assertCan } from '@/security/authz'
import { upsertEmergency } from './emergency'

export const SMS_PREFIX = 'SOS RL1'
export const SMS_MAX = 160

const CAT: Record<EmergencyCategory, string> = { MEDICAL: 'MED', FIRE: 'FIR', FLOOD: 'FLD', EARTHQUAKE: 'EQK', BUILDING_COLLAPSE: 'BLD', TRAPPED_PERSON: 'TRP', FOOD_WATER: 'FWT', OTHER: 'OTH' }
const INJ: Record<InjuryLevel, string> = { NONE: 'N', MINOR: 'M', SERIOUS: 'S', LIFE_THREATENING: 'L' }
const SEV: Record<Severity, string> = { CRITICAL: 'C', HIGH: 'H', MEDIUM: 'M', LOW: 'L' }
const back = <K extends string>(m: Record<K, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k])) as Record<string, K>
const CAT_B = back(CAT), INJ_B = back(INJ), SEV_B = back(SEV)

/** Keeps a free-text field SMS-safe: plain printable ASCII, no separators. */
const clean = (s: string) => s.normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim()
const check = (body: string) => crc16(new TextEncoder().encode(body)).toString(36).toUpperCase().padStart(4, '0')

export type SmsSosFields = Pick<Emergency, 'id' | 'category' | 'injuryLevel' | 'selfSeverity' | 'peopleAffected' | 'lat' | 'lng' | 'name' | 'description' | 'injuryInfo' | 'locationSource'>

/** Builds the text. Name and note are shortened so the whole message always fits one SMS. */
export function encodeSmsSos(e: SmsSosFields): string {
  const fixed = [SMS_PREFIX, e.id, CAT[e.category], INJ[e.injuryLevel], SEV[e.selfSeverity], e.locationSource === 'GPS' ? 'G' : 'M', String(Math.min(9999, e.peopleAffected)), e.lat.toFixed(5), e.lng.toFixed(5)]
  const name = clean(e.name).slice(0, 24)
  let note = clean([e.injuryInfo, e.description].filter(Boolean).join('. '))
  const room = SMS_MAX - (fixed.join('|').length + 1 + name.length + 1 + 1 + 4) // separators + check
  note = note.slice(0, Math.max(0, room))
  const body = [...fixed, name, note].join('|')
  return `${body}|${check(body)}`
}

export type SmsSosResult = { ok: true; sos: SmsSosFields } | { ok: false; error: string }

/** Reads a received text. Accepts extra words around it (carriers and forwarding apps add some). */
export function decodeSmsSos(text: string): SmsSosResult {
  const at = text.indexOf(SMS_PREFIX)
  if (at < 0) return { ok: false, error: 'Not a RescueLink SOS text (it must contain "SOS RL1|").' }
  const line = text.slice(at).split(/\r?\n/)[0].trim()
  const parts = line.split('|')
  if (parts.length !== 12) return { ok: false, error: 'The text is incomplete or was cut off.' }
  const body = parts.slice(0, 11).join('|')
  if (check(body) !== parts[11].toUpperCase()) return { ok: false, error: 'Check code does not match: the text was changed or garbled. Ask for it to be sent again.' }
  const [, id, cat, inj, sev, loc, people, lat, lng, name, note] = parts
  const n = Number(people), la = Number(lat), lo = Number(lng)
  if (!/^EMG-[A-Z0-9-]{6,40}$/.test(id) || !CAT_B[cat] || !INJ_B[inj] || !SEV_B[sev] || (loc !== 'G' && loc !== 'M') || !(n >= 1 && n <= 10000) || !(la >= -90 && la <= 90) || !(lo >= -180 && lo <= 180) || !Number.isFinite(la) || !Number.isFinite(lo))
    return { ok: false, error: 'The text has a field that is not valid.' }
  return { ok: true, sos: { id, category: CAT_B[cat], injuryLevel: INJ_B[inj], selfSeverity: SEV_B[sev], peopleAffected: n, lat: la, lng: lo, name: name || 'Unknown (SMS)', description: note, injuryInfo: '', locationSource: loc === 'G' ? 'GPS' : 'MANUAL' } }
}

/** Link that opens the phone's SMS app with the text filled in. Works on Android and iPhone. */
export function smsLink(number: string, text: string) {
  const to = number.replace(/[^\d+]/g, '')
  return `sms:${to}?&body=${encodeURIComponent(text)}`
}

/** The incident a command center creates from a received SOS text. Priority is recomputed here, as for radio SOS. */
export function emergencyFromSms(s: SmsSosFields, sender: string, now = new Date().toISOString()): Emergency {
  const pr = prioritize({ category: s.category, peopleAffected: s.peopleAffected, injuryLevel: s.injuryLevel, injuryInfo: s.injuryInfo, selfSeverity: s.selfSeverity, description: s.description })
  return {
    id: s.id, citizenId: `sms:${clean(sender) || 'unknown'}`, name: s.name, category: s.category, peopleAffected: s.peopleAffected,
    lat: s.lat, lng: s.lng, locationSource: s.locationSource, locationCapturedAt: now,
    injuryLevel: s.injuryLevel, injuryInfo: s.injuryInfo, selfSeverity: s.selfSeverity,
    computedSeverity: pr.severity, priorityRules: pr.rules, description: s.description, commPriority: 'URGENT',
    status: 'RECEIVED_BY_COMMAND', originNodeId: `sms:${clean(sender) || 'unknown'}`, verified: false, createdAt: now, updatedAt: now, isOutgoing: false,
  }
}

/**
 * Command center: turn pasted SOS text(s) into incidents. One text per line. The same SOS arriving by radio AND by SMS
 * is one incident (same id). An SMS never overwrites an incident that came from a verified device.
 */
export async function importSmsSos(text: string, sender: string): Promise<{ added: string[]; errors: string[] }> {
  await assertCan('emergency.override')
  const lines = text.split(/\r?\n/).filter((l) => l.includes(SMS_PREFIX))
  if (!lines.length) return { added: [], errors: ['No RescueLink SOS text found (look for "SOS RL1|").'] }
  const added: string[] = [], errors: string[] = []
  for (const l of lines) {
    const r = decodeSmsSos(l)
    if (!r.ok) { errors.push(r.error); continue }
    const old = await getDb().emergencies.get(r.sos.id)
    if (!old?.verified) await upsertEmergency(emergencyFromSms(r.sos, sender))
    await audit('sos.import.sms', { target: r.sos.id, detail: `from ${clean(sender) || 'unknown sender'}` })
    added.push(r.sos.id)
  }
  return { added, errors }
}
