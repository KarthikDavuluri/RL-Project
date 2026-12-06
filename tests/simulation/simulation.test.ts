import { Simulation } from '@/services/simulation/engine'
import { RescueLinkDB, setDb, TABLE_NAMES } from '@/database/db'
import { getDb } from '@/database/db'

describe('disaster simulation', () => {
  it('delivers an SOS through relays, acknowledges it, and records the route', async () => {
    const s = Simulation.demo(); const r = await s.sendSOS('citizen-1')
    expect(r.delivered).toBe(true); expect(r.acked).toBe(true); expect(r.path[0]).toBe('citizen-1'); expect(r.path.at(-1)).toBe('command-1'); expect(s.stats).toMatchObject({ generated: 1, received: 1, acknowledged: 1 }); expect(s.stats.relayed).toBeGreaterThan(0)
  })
  it('TTL changes take effect: too-small TTL drops before command', async () => {
    const s = Simulation.demo(); s.ttl = 2; const r = await s.sendSOS('citizen-1'); expect(r.delivered).toBe(false); expect(s.stats.droppedBy.TTL_EXHAUSTED).toBeGreaterThan(0)
    s.ttl = 6; const ok = await s.sendSOS('citizen-1'); expect(ok.delivered).toBe(true)
  })
  it('relay failure and network partition block delivery; healing restores it', async () => {
    const s = Simulation.demo(); s.setNodeUp('relay-2', false); expect((await s.sendSOS('citizen-1')).delivered).toBe(false); s.setNodeUp('relay-2', true)
    s.partition(['citizen-1', 'citizen-2', 'citizen-3', 'relay-1'], false); expect((await s.sendSOS('citizen-2')).delivered).toBe(false); s.partition(['citizen-1', 'citizen-2', 'citizen-3', 'relay-1'], true); expect((await s.sendSOS('citizen-2')).delivered).toBe(true)
  })
  it('Bluetooth outage isolates citizens that only have Bluetooth links', async () => {
    const s = Simulation.demo(); s.disconnectKind('BLUETOOTH', false); expect((await s.sendSOS('citizen-1')).delivered).toBe(false); expect((await s.sendSOS('citizen-3')).delivered).toBe(true)
  })
  it('duplicates over multiple paths are suppressed (received exactly once)', async () => {
    const s = Simulation.demo(); s.addNode('relay-x', 'RELAY', 300, 0); s.link('relay-1', 'relay-x'); s.link('relay-x', 'relay-3'); await s.sendSOS('citizen-1'); expect(s.stats.received).toBe(1)
  })
  it('never contaminates real operational records (zero database writes)', async () => {
    const db = new RescueLinkDB('sim-isolation'); await db.open(); setDb(db)
    const s = Simulation.demo(); await s.sendSOS('citizen-1'); await s.sendSOS('citizen-2'); s.reset()
    for (const t of TABLE_NAMES) expect(await getDb().table(t).count(), t).toBe(0)
  })
})

describe('city mesh topology (simulator page)', () => {
  it('every citizen reaches the command center within the default TTL, with an acknowledgement', async () => {
    for (let i = 1; i <= 6; i++) { const s = Simulation.city(); const r = await s.sendSOS(`citizen-${i}`); expect(r.delivered, `citizen-${i}`).toBe(true); expect(r.acked).toBe(true); expect(r.trace!.length).toBeGreaterThan(0) }
  })
  it('survives the loss of any single relay (redundant paths)', async () => {
    for (let r = 1; r <= 7; r++) for (let c = 1; c <= 6; c++) { const s = Simulation.city(); s.setNodeUp(`relay-${r}`, false); expect((await s.sendSOS(`citizen-${c}`)).delivered, `relay-${r} down, citizen-${c}`).toBe(true) }
  })
})
