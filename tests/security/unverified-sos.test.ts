/** The app's one exception to strict signing: an SOS from a never-provisioned phone is accepted and marked Unverified. */
import { Mesh } from '../meshHarness'
import { newKey } from '../helpers'
import { createSOS } from '@/services/emergency'
import { emergencyId } from '@/utils/id'
import { decodeMessage, encodeMessage } from '@/communication/MessageSerializer'
import { revokeDevice } from '@/security/provisioning'
import type { WireMessage } from '@/communication/schema'

const sos = () => ({ id: emergencyId(), citizenId: 'c', name: 'Asha', category: 'FLOOD' as const, peopleAffected: 2, lat: 17.4, lng: 78.5, locationSource: 'MANUAL' as const, injuryLevel: 'SERIOUS' as const, injuryInfo: '', selfSeverity: 'HIGH' as const, description: '', commPriority: 'HIGH' as const })

async function network() {
  const m = new Mesh()
  const cc = await m.add('cc', 'COMMAND_CENTER', null, [], true, true)
  const cit = await m.add('cit', 'CITIZEN', null, [], true, true)
  await m.secure('cc', { cit: 'CITIZEN' })
  const stranger = await m.add('stranger', 'CITIZEN', null, [], true, true)
  return { m, cc, cit, stranger }
}
async function capture(n: Awaited<ReturnType<typeof network>>['cit']) {
  n.use(); const e = await createSOS(sos(), n.comm); await n.comm.idle(); await n.comm.flush(Date.now() + 1); await n.comm.idle()
  const frame = n.tr.sent.splice(0).find((f) => decodeMessage(f).messageType === 'SOS')!
  expect(frame).toBeDefined()
  return { frame, id: e.id }
}
const mutate = (f: Uint8Array, change: (m: WireMessage) => void) => { const m = decodeMessage(f); change(m); return encodeMessage(m) }

describe('unverified citizen SOS', () => {
  it('is stored as unverified and sends no receipt', async () => {
    const { cc, stranger } = await network(); const { frame, id } = await capture(stranger)
    cc.use(); expect((await cc.comm.onFrame('local', frame)).result).toBe('delivered'); await cc.comm.idle(); await cc.comm.flush(Date.now() + 1); await cc.comm.idle()
    expect((await cc.db.emergencies.get(id))?.verified).toBe(false)
    expect(cc.tr.sent.map((f) => decodeMessage(f).messageType).filter((t) => t === 'ACK')).toEqual([])
  })
  it('still marks a provisioned phone as verified', async () => {
    const { cc, cit } = await network(); const { frame, id } = await capture(cit)
    cc.use(); await cc.comm.onFrame('local', frame)
    expect((await cc.db.emergencies.get(id))?.verified).toBe(true)
  })
  it('refuses an unsigned SOS that borrows a provisioned device’s name', async () => {
    const { cc, stranger } = await network(); const { frame } = await capture(stranger)
    cc.use(); expect((await cc.comm.onFrame('local', mutate(frame, (m) => { m.sourceNodeId = 'cit'; m.route = ['cit'] }))).result).toBe('rejected')
    expect(await cc.db.emergencies.count()).toBe(0)
  })
  it('cannot rewrite a verified emergency', async () => {
    const { cc, cit, stranger } = await network(); const real = await capture(cit); const fake = await capture(stranger)
    cc.use(); await cc.comm.onFrame('local', real.frame)
    await cc.comm.onFrame('local', mutate(fake.frame, (m) => { m.emergencyId = real.id; m.latitude = 1 }))
    expect(await cc.db.emergencies.get(real.id)).toMatchObject({ verified: true, lat: 17.4 })
  })
  it('does not open the door to altered, half-signed or revoked packets', async () => {
    const { m, cc, cit } = await network(); const signed = await capture(cit)
    cc.use()
    expect((await cc.comm.onFrame('local', mutate(signed.frame, (x) => { delete x.sig; delete x.cert }))).result).toBe('rejected')
    expect((await cc.comm.onFrame('local', mutate(signed.frame, (x) => { x.latitude += 1 }))).result).toBe('rejected')
    const keyOnly = await m.add('outsider', 'CITIZEN', newKey()); const k = await capture(keyOnly)
    cc.use(); expect((await cc.comm.onFrame('local', k.frame)).result).toBe('rejected')
    await revokeDevice('cit', null, { rotate: false })
    expect((await cc.comm.onFrame('local', signed.frame)).result).toBe('rejected')
    expect(await cc.db.emergencies.count()).toBe(0)
  })
})
