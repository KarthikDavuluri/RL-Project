/** Hazard areas, shelter reports, check-in timer, voice clips and QR hand-over, end to end between signed devices. */
import { Mesh } from '../meshHarness'
import { createSOS } from '@/services/emergency'
import { reportTeamPosition } from '@/services/assignment'
import { emergencyId } from '@/utils/id'
import { applyHazard, clearHazard, publishHazard, rebroadcastHazards } from '@/services/hazards'
import { applyShelterStatus, bedsFree, reportShelterStatus } from '@/services/shelters'
import { CHECKIN_GRACE_MS, checkIn, isOverdue, setCheckInTimer } from '@/services/checkin'
import { attachClip, clipBlob, getClip, pickMimeType, receiveChunk, toChunks } from '@/services/audio'
import { QrCollector, shareablePackets, toQrParts } from '@/communication/qrRelay'
import { AUDIO_CHUNK } from '@/communication/schema'

const sosBase = { citizenId: 'c', name: 'Asha', category: 'FLOOD' as const, peopleAffected: 2, lat: 17.4, lng: 78.5, locationSource: 'MANUAL' as const, injuryLevel: 'SERIOUS' as const, injuryInfo: '', selfSeverity: 'HIGH' as const, description: '', commPriority: 'HIGH' as const }
// a fresh id each time: createSOS treats an identical SOS in quick succession as a double tap
const sos = () => ({ ...sosBase, id: emergencyId() })
const later = () => Date.now() + 10 * 60_000
const ring: [number, number][] = [[17.4, 78.4], [17.41, 78.4], [17.41, 78.41]]

async function field() {
  const m = new Mesh()
  const cc = await m.add('cc', 'COMMAND_CENTER', null, [], true)
  const team = await m.add('team', 'RESCUE_TEAM', null, ['team:T1'], true)
  const cit = await m.add('cit', 'CITIZEN', null, [], true)
  await m.secure('cc', { team: 'RESCUE_TEAM', cit: 'CITIZEN' })
  m.link('cc', 'team'); m.link('cc', 'cit'); m.link('team', 'cit')
  return { m, cc, team, cit }
}

describe('live hazard areas', () => {
  it('reach every device, and clearing removes them', async () => {
    const { m, cc, cit } = await field()
    cc.use(); const h = await publishHazard({ name: 'River road', kind: 'FLOOD', ring }, cc.comm)
    await m.pump(later())
    const got = await cit.db.disasterZones.get(h.hazardId)
    expect(got).toMatchObject({ name: 'River road', live: true, removed: false })
    cc.use(); await new Promise((r) => setTimeout(r, 5)); await clearHazard(h.hazardId, cc.comm); await m.pump(later())
    expect((await cit.db.disasterZones.get(h.hazardId))?.removed).toBe(true)
    cc.use(); expect(await rebroadcastHazards(cc.comm)).toBe(1)
  })
  it('older news never overwrites newer news, and three corners are required', async () => {
    const { cc } = await field(); cc.use()
    const h = await publishHazard({ name: '', kind: 'FIRE', ring }, cc.comm)
    expect(h.name).toBe('Fire')
    expect(await applyHazard({ ...h, name: 'old', updatedAt: new Date(Date.parse(h.updatedAt) - 1000).toISOString() })).toBe(false)
    await expect(publishHazard({ name: 'x', kind: 'FIRE', ring: ring.slice(0, 2) }, cc.comm)).rejects.toThrow(/three/)
  })
  it('only a command center certificate may announce one', async () => {
    const { m, cc, cit, team } = await field()
    team.use(); await publishHazard({ name: 'fake', kind: 'FIRE', ring }, team.comm); await m.pump(later())
    expect(await cc.db.disasterZones.count()).toBe(0); expect(await cit.db.disasterZones.count()).toBe(0)
  })
})

describe('shelter tracker', () => {
  it('persists headcount and supplies and shares them', async () => {
    const { m, cc, team } = await field()
    team.use(); await team.db.shelters.add({ id: 's1', name: 'School', lat: 17.4, lng: 78.5, packageId: 'p', capacity: 100 })
    cc.use(); await cc.db.shelters.add({ id: 'other-id', name: 'School', lat: 17.4, lng: 78.5, packageId: 'q', capacity: 100 })
    team.use(); await reportShelterStatus('s1', { capacity: 120, occupancy: 90, water: 'LOW', medical: 'OK', note: ' blankets ' }, team.comm)
    await m.pump(later())
    const seen = await cc.db.shelters.toArray()
    expect(seen).toHaveLength(1) // matched by place, not duplicated
    expect(seen[0].status).toMatchObject({ occupancy: 90, water: 'LOW', note: 'blankets' }); expect(bedsFree(seen[0])).toBe(30)
    cc.use(); expect(await applyShelterStatus({ shelterId: 'other-id', name: 'School', lat: 17.4, lng: 78.5, capacity: 1, occupancy: 0, water: 'OK', medical: 'OK', updatedAt: '2000-01-01T00:00:00.000Z' })).toBe(false)
  })
  it('rejects nonsense numbers', async () => {
    const { team } = await field(); team.use()
    await team.db.shelters.add({ id: 's1', name: 'School', lat: 17.4, lng: 78.5, packageId: 'p' })
    await expect(reportShelterStatus('s1', { capacity: 10, occupancy: -1, water: 'OK', medical: 'OK' }, team.comm)).rejects.toThrow()
  })
})

describe('rescue team check-in timer', () => {
  it('a lost check-in message is repaired by the next ordinary status report', async () => {
    const { m, cc, team } = await field()
    const row = { id: 'T1', name: 'Alpha', leaderName: 'L', availability: 'AVAILABLE' as const, resources: {}, updatedAt: '' }
    cc.use(); await cc.db.rescueTeams.put(row as never)
    team.use(); await team.db.rescueTeams.put(row as never)
    m.drop = () => true
    await setCheckInTimer('T1', 30, team.comm); await m.pump(later())
    expect((await cc.db.rescueTeams.get('T1'))?.checkInEveryMin).toBeUndefined()
    m.drop = null; team.use(); await reportTeamPosition('T1', 17.4, 78.5, team.comm); await m.pump(later() + 60_000)
    expect((await cc.db.rescueTeams.get('T1'))?.checkInEveryMin).toBe(30)
  })
  it('is optional, and a missed check-in is visible at the command center', async () => {
    const { m, cc, team } = await field()
    const row = { id: 'T1', name: 'Alpha', leaderName: 'L', availability: 'AVAILABLE' as const, resources: { personnel: 1, boats: 0, vehicles: 0, medKits: 0, ropes: 0 }, updatedAt: '' }
    // provisioning gives the team device the command center's team id, so both hold the same record
    cc.use(); await cc.db.rescueTeams.put(row as never)
    team.use(); await team.db.rescueTeams.put(row as never)
    expect(isOverdue({})).toBe(false)
    await expect(checkIn('T1', team.comm)).rejects.toThrow(/Start/)
    await setCheckInTimer('T1', 15, team.comm); await m.pump(later())
    const seen = (await cc.db.rescueTeams.get('T1'))!
    expect(seen.checkInEveryMin).toBe(15)
    const start = Date.parse(seen.checkInAt!)
    expect(isOverdue(seen, start + 15 * 60_000)).toBe(false)
    expect(isOverdue(seen, start + 15 * 60_000 + CHECKIN_GRACE_MS + 1)).toBe(true)
    team.use(); await setCheckInTimer('T1', 0, team.comm); await m.pump(later() + 60_000)
    expect(isOverdue((await cc.db.rescueTeams.get('T1'))!, start + 3600_000)).toBe(false)
  })
})

describe('voice message on an SOS', () => {
  const audio = new Uint8Array(9000).map((_, i) => i % 251)
  it('travels in signed pieces and is reassembled at the command center', async () => {
    const { m, cc, cit } = await field()
    cit.use(); const e = await createSOS(sos(), cit.comm)
    await attachClip(e.id, new Blob([audio], { type: 'audio/webm;codecs=opus' }), 6000, cit.comm)
    await m.pump(later()); await m.pump(later() + 120_000)
    cc.use(); const clip = (await getClip(e.id))!
    expect(clip.from).toBe('cit'); expect(clip.mime).toBe('audio/webm;codecs=opus')
    expect(new Uint8Array(await clipBlob(clip).arrayBuffer())).toEqual(audio)
  })
  it('rejects a clip from a different device and oversized recordings', async () => {
    const { m, cc, cit } = await field()
    cit.use(); const e = await createSOS(sos(), cit.comm); await m.pump(later())
    cc.use(); const [chunk] = toChunks('QUJD', 'audio/mp4', 1000)
    expect(await receiveChunk(e.id, 'someone-else', chunk)).toBe(false); expect(await getClip(e.id)).toBeNull()
    expect(() => toChunks('A'.repeat(AUDIO_CHUNK * 49), 'audio/mp4', 1000)).toThrow(/too large/)
    expect(() => toChunks('QUJD', 'video/mp4', 1000)).toThrow()
    expect(pickMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4'); expect(pickMimeType(() => false)).toBeNull()
  })
})

describe('air-gapped QR relay', () => {
  async function packet() {
    const f = await field(); f.m.cut('cc', 'cit'); f.m.cut('team', 'cit')
    f.cit.use(); await createSOS(sos(), f.cit.comm); await f.cit.comm.idle()
    const item = (await shareablePackets()).find((p) => p.envelope.messageType === 'SOS')!
    const parts = toQrParts(await f.cit.comm.forHandover(item.envelope))
    return { ...f, parts }
  }
  const collect = (parts: string[]) => { const c = new QrCollector(); let last; for (const p of parts) last = c.add(p); return last! }

  it('moves a signed SOS with no network, in any scan order', async () => {
    const { cc, parts } = await packet()
    expect(parts.every((p) => p.startsWith('RLQ1|') && p.length < 700)).toBe(true)
    const done = collect([...parts].reverse())
    expect('done' in done && done.done).toBe(true)
    cc.use(); expect(await cc.comm.onFrame('qr', (done as { bytes: Uint8Array }).bytes)).toEqual({ result: 'delivered' })
    expect(await cc.db.emergencies.count()).toBe(1)
    expect((await cc.comm.onFrame('qr', (done as { bytes: Uint8Array }).bytes)).result).toBe('duplicate')
  })
  it('refuses an altered code and foreign QR codes', async () => {
    const { cc, parts } = await packet()
    const done = collect(parts) as { bytes: Uint8Array }
    const text = new TextDecoder().decode(done.bytes).replace('"latitude":17.4', '"latitude":27.4')
    cc.use(); expect((await cc.comm.onFrame('qr', new TextEncoder().encode(text))).result).toBe('rejected')
    expect(await cc.db.emergencies.count()).toBe(0)
    expect(new QrCollector().add('https://example.com')).toEqual({ error: 'Not a RescueLink QR code' })
  })
  it('the QR images can really be read back by the scanner library', async () => {
    const { parts } = await packet()
    const [{ default: QRCode }, { default: jsQR }] = await Promise.all([import('qrcode'), import('jsqr')])
    const { modules } = QRCode.create(parts[0], { errorCorrectionLevel: 'L' })
    const scale = 4, quiet = 4, size = (modules.size + quiet * 2) * scale
    const pixels = new Uint8ClampedArray(size * size * 4).fill(255)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - quiet, my = Math.floor(y / scale) - quiet
      if (mx >= 0 && my >= 0 && mx < modules.size && my < modules.size && modules.get(my, mx)) pixels.set([0, 0, 0], (y * size + x) * 4)
    }
    expect(jsQR(pixels, size, size)?.data).toBe(parts[0])
  })
})
