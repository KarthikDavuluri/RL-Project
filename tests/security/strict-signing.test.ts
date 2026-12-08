/** The shipped app runs with strict signatures: only packets signed by a provisioned, non-revoked device reach the database. */
import { readFileSync } from 'node:fs'
import { Mesh } from '../meshHarness'
import { newKey } from '../helpers'
import { createSOS } from '@/services/emergency'
import { emergencyId } from '@/utils/id'
import { decodeMessage, encodeMessage } from '@/communication/MessageSerializer'
import { revokeDevice } from '@/security/provisioning'
import type { WireMessage } from '@/communication/schema'

const sosBase = { citizenId: 'c', name: 'Asha', category: 'FLOOD' as const, peopleAffected: 2, lat: 17.4, lng: 78.5, locationSource: 'MANUAL' as const, injuryLevel: 'SERIOUS' as const, injuryInfo: '', selfSeverity: 'HIGH' as const, description: '', commPriority: 'HIGH' as const }
// a fresh id each time: createSOS treats an identical SOS in quick succession as a double tap
const sos = () => ({ ...sosBase, id: emergencyId() })

async function secured() {
  const m = new Mesh()
  const cc = await m.add('cc', 'COMMAND_CENTER', null, [], true)
  const cit = await m.add('cit', 'CITIZEN', null, [], true)
  await m.secure('cc', { cit: 'CITIZEN' })
  return { m, cc, cit }
}
/** The SOS frame a device would put on the air. */
async function captureSos(n: Awaited<ReturnType<typeof secured>>['cit']) {
  n.use(); await createSOS(sos(), n.comm); await n.comm.idle(); await n.comm.flush(Date.now() + 1); await n.comm.idle()
  const frame = n.tr.sent.splice(0).find((f) => decodeMessage(f).messageType === 'SOS')
  expect(frame).toBeDefined()
  return frame!
}
const mutate = (frame: Uint8Array, change: (m: WireMessage) => void) => { const m = decodeMessage(frame); change(m); return encodeMessage(m) }

describe('strict signature enforcement', () => {
  it('accepts a correctly signed SOS and stores it', async () => {
    const { cc, cit } = await secured(); const frame = await captureSos(cit)
    cc.use(); expect(await cc.comm.onFrame('local', frame)).toEqual({ result: 'delivered' })
    expect(await cc.db.emergencies.count()).toBe(1)
  })
  it('drops and logs an SOS whose signature was removed', async () => {
    const { cc, cit } = await secured(); const frame = await captureSos(cit)
    cc.use(); const out = await cc.comm.onFrame('local', mutate(frame, (m) => { delete m.sig; delete m.cert }))
    expect(out.result).toBe('rejected'); expect(await cc.db.emergencies.count()).toBe(0)
    expect(await cc.db.auditLogs.where('action').equals('comm.drop.unsigned').count()).toBe(1)
  })
  it('drops a completely unsigned SOS (no network key), which the legacy mode would have accepted', async () => {
    const { m, cc } = await secured()
    const stranger = await m.add('stranger', 'CITIZEN', null)
    const frame = await captureSos(stranger)
    cc.use(); expect((await cc.comm.onFrame('local', frame)).result).toBe('rejected')
    expect(await cc.db.emergencies.count()).toBe(0)
  })
  it('drops a tampered SOS', async () => {
    const { cc, cit } = await secured(); const frame = await captureSos(cit)
    cc.use(); const out = await cc.comm.onFrame('local', mutate(frame, (m) => { m.latitude += 1 }))
    expect(out.result).toBe('rejected'); expect(await cc.db.emergencies.count()).toBe(0)
  })
  it('drops a packet signed with a network key but no device certificate', async () => {
    const { m, cc } = await secured()
    const outsider = await m.add('outsider', 'CITIZEN', newKey())
    const frame = await captureSos(outsider)
    cc.use(); expect((await cc.comm.onFrame('local', frame)).result).toBe('rejected')
    expect(await cc.db.emergencies.count()).toBe(0)
  })
  it('drops an SOS from a revoked device', async () => {
    const { cc, cit } = await secured(); const frame = await captureSos(cit)
    cc.use(); await revokeDevice('cit', null, { rotate: false })
    expect(await cc.comm.onFrame('local', frame)).toEqual({ result: 'rejected', reason: 'sender is revoked' })
    expect(await cc.db.emergencies.count()).toBe(0)
    expect(await cc.db.auditLogs.where('action').equals('comm.drop.revoked').count()).toBe(1)
  })
  it('an unprovisioned receiver accepts nothing but beacons', async () => {
    const { m, cit } = await secured(); const frame = await captureSos(cit)
    const blank = await m.add('blank', 'COMMAND_CENTER', null, [], true)
    blank.use(); expect((await blank.comm.onFrame('local', frame)).result).toBe('rejected')
    expect(await blank.db.emergencies.count()).toBe(0)
  })
  it('an SOS written before the device was provisioned is signed later and then accepted', async () => {
    const m = new Mesh()
    const cc = await m.add('cc', 'COMMAND_CENTER', null, [], true)
    const cit = await m.add('cit', 'CITIZEN', null, [], true)
    cit.use(); await createSOS(sos(), cit.comm); await cit.comm.idle(); cit.tr.sent.length = 0
    await m.secure('cc', { cit: 'CITIZEN' }); m.link('cc', 'cit')
    await m.pump(Date.now() + 10 * 60_000)
    expect(await cc.db.emergencies.count()).toBe(1)
  })
  it('the application turns strict mode on, and only the isolated simulator is exempt', () => {
    expect(readFileSync('src/app/AppProvider.tsx', 'utf8')).toMatch(/requireSignature: true/)
    const sim = readFileSync('src/services/simulation/engine.ts', 'utf8')
    expect(sim).not.toMatch(/database\/db|new CommunicationManager/)
  })
})
