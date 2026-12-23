import { makeNode, deliverAll, newKey, type TestNode } from '../helpers'
import { createSOS } from '@/services/emergency'
import { encodeSmsSos, decodeSmsSos, smsLink, importSmsSos, SMS_MAX } from '@/services/smsSos'
import { can } from '@/security/permissions'
import type { Emergency } from '@/types'

const base = { id: 'EMG-MY0GSS9F-DBCD0134', category: 'TRAPPED_PERSON' as const, injuryLevel: 'SERIOUS' as const, selfSeverity: 'HIGH' as const, peopleAffected: 3, lat: 17.385, lng: 78.4867, name: 'Asha', description: 'second floor, water rising', injuryInfo: 'leg injury', locationSource: 'GPS' as const }

describe('SOS as one text message (SMS / satellite SMS)', () => {
  it('round-trips every field and fits in one SMS', () => {
    const t = encodeSmsSos(base)
    expect(t.startsWith('SOS RL1|')).toBe(true); expect(t.length).toBeLessThanOrEqual(SMS_MAX)
    expect(t).toMatch(/^[\x20-\x7E]+$/) // plain ASCII: one 160-character SMS, not a 70-character Unicode one
    const r = decodeSmsSos(t); expect(r.ok).toBe(true)
    if (r.ok) expect(r.sos).toMatchObject({ ...base, description: 'leg injury. second floor, water rising', injuryInfo: '' })
  })
  it('long notes and non-English names are shortened, never pushed over one SMS', () => {
    const t = encodeSmsSos({ ...base, name: 'రవి కుమార్ Ravi Kumar Venkata Subrahmanyam', description: 'x'.repeat(900) })
    expect(t.length).toBeLessThanOrEqual(SMS_MAX); expect(decodeSmsSos(t).ok).toBe(true)
  })
  it('a garbled or edited text is refused, never half-read', () => {
    const t = encodeSmsSos(base)
    expect(decodeSmsSos(t.replace('17.38500', '17.38600'))).toMatchObject({ ok: false, error: expect.stringMatching(/Check code/) })
    expect(decodeSmsSos(t.slice(0, 60)).ok).toBe(false)
    expect(decodeSmsSos('hello, are you ok?').ok).toBe(false)
  })
  it('accepts the text with extra words a carrier or forward adds around it', () => {
    expect(decodeSmsSos(`Fwd from +919876543210: ${encodeSmsSos(base)}`).ok).toBe(true)
  })
  it('builds an SMS link that opens the phone SMS app with the text filled in', () => {
    const l = smsLink('+91 98765-43210', 'SOS RL1|x')
    expect(l).toBe('sms:+919876543210?&body=SOS%20RL1%7Cx')
  })
})

describe('Command center imports SOS texts as incidents', () => {
  let key: Uint8Array, citizen: TestNode, cmd: TestNode, e: Emergency
  beforeAll(async () => {
    key = newKey()
    citizen = await makeNode('CITIZEN', { key, nodeId: 'sms-citizen' })
    cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'sms-cmd' })
    citizen.use(); e = await createSOS({ citizenId: 'c9', name: 'Asha', category: 'TRAPPED_PERSON', peopleAffected: 2, lat: 17.38, lng: 78.48, locationSource: 'GPS', injuryLevel: 'SERIOUS', injuryInfo: '', selfSeverity: 'HIGH', description: '' }, citizen.comm)
  })
  it('only the command center role may import texts', () => {
    expect(can('COMMAND_CENTER', 'emergency.override')).toBe(true)
    expect(can('CITIZEN', 'emergency.override')).toBe(false); expect(can('RESCUE_TEAM', 'emergency.override')).toBe(false)
  })
  it('creates an UNVERIFIED incident with priority recomputed by the command center', async () => {
    cmd.use(); const r = await importSmsSos(`junk line\n${encodeSmsSos(e)}`, '+91 98765 43210')
    expect(r).toEqual({ added: [e.id], errors: [] })
    const row = await cmd.db.emergencies.get(e.id)
    expect(row).toMatchObject({ verified: false, status: 'RECEIVED_BY_COMMAND', category: 'TRAPPED_PERSON', peopleAffected: 2, computedSeverity: e.computedSeverity })
  })
  it('the same SOS arriving later by radio is the same incident, not a duplicate', async () => {
    expect(await deliverAll(citizen, cmd)).toBeGreaterThan(0); cmd.use()
    expect(await cmd.db.emergencies.where('id').equals(e.id).count()).toBe(1)
    expect((await cmd.db.emergencies.get(e.id))?.verified).toBe(true) // the signed radio copy upgrades it
  })
  it('reports a bad text instead of creating anything', async () => {
    cmd.use(); const r = await importSmsSos('SOS RL1|EMG-BROKEN', '')
    expect(r.added).toHaveLength(0); expect(r.errors[0]).toMatch(/incomplete/)
  })
})
