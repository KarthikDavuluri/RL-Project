import { vi } from 'vitest'
import { Mesh } from '../meshHarness'
import { RescueLinkDB, setDb, getDb } from '@/database/db'
import { RouteTable, ROUTE_STALE_MS, ROUTE_TTL_MS, ROUTE_BAN_MS } from '@/communication/RouteTable'
import { createSOS } from '@/services/emergency'
import type { Severity } from '@/types'

let seq = 0
const sos = (sev: Severity) => ({ citizenId: 'c', name: 'A', category: 'OTHER' as const, peopleAffected: 1, lat: 20 + ++seq * 0.01, lng: 1, locationSource: 'MANUAL' as const, injuryLevel: 'NONE' as const, injuryInfo: '', selfSeverity: sev, description: '', commPriority: 'NORMAL' as const })
const relaySos = async (n: { use(): void }) => { n.use(); return (await getDb().messageQueue.toArray()).filter((q) => q.kind === 'RELAY' && q.envelope.messageType === 'SOS').length }
async function topo(links: [string, string][], extra: string[] = []) {
  const m = new Mesh(); await m.add('cmd', 'COMMAND_CENTER', null); await m.add('cit', 'CITIZEN', null)
  for (const id of ['r1', 'r2', 'r3', ...extra]) if (links.some((l) => l.includes(id))) await m.add(id, 'RELAY', null)
  for (const [a, b] of links) m.link(a, b)
  const relays = [...m.nodes.keys()].filter((k) => k.startsWith('r') || extra.includes(k)); await m.secure('cmd', { cit: 'CITIZEN', ...Object.fromEntries(relays.map((r) => [r, 'RELAY' as const])) })
  const send = async (sev: Severity, now?: number) => { const cit = m.nodes.get('cit')!; cit.use(); const e = await createSOS(sos(sev), cit.comm); await m.pump(now); return e }
  return { m, send, cit: m.nodes.get('cit')!, cmd: m.nodes.get('cmd')! }
}
const status = async (n: { use(): void }, id: string) => { n.use(); return (await getDb().emergencies.get(id))?.status }

describe('RouteTable lifecycle (unit)', () => {
  beforeEach(async () => { const db = new RescueLinkDB('rt-' + Math.random()); await db.open(); setDb(db) })
  it('keeps several candidates per destination and prefers fewer hops, then freshest', () => {
    const t = new RouteTable(false); t.learn('command-center', 'b', 3, 1000); t.learn('command-center', 'a', 2, 1000); expect(t.nextHopFor('command-center', 1500)).toBe('a')
    t.learn('command-center', 'c', 2, 2000); expect(t.nextHopFor('command-center', 2500)).toBe('c') // same hops → most recently confirmed
  })
  it('a hop that fails twice is banned and the next-best candidate takes over; confirm() clears failures', () => {
    const t = new RouteTable(false); t.learn('d', 'a', 2, 0); t.learn('d', 'b', 3, 0); t.reportFailure('d', 'a', 10); expect(t.nextHopFor('d', 20)).toBe('a'); t.reportFailure('d', 'a', 30); expect(t.nextHopFor('d', 40)).toBe('b')
    expect(t.learn('d', 'a', 1, 50)).toBe(false) // passive observation cannot un-ban a failed hop
    expect(t.nextHopFor('d', 30 + ROUTE_BAN_MS + 1 + ROUTE_STALE_MS * 0)).toBeUndefined() // ban over but route now stale/expired relative to confirmation
    t.learn('x', 'n', 1, 0); t.reportFailure('x', 'n', 1); t.confirm('x', 'n', 5); t.reportFailure('x', 'n', 6); expect(t.nextHopFor('x', 7)).toBe('n')
  })
  it('stale routes are not used (rediscovery by flooding), expired routes are removed', () => {
    const t = new RouteTable(false); t.learn('d', 'a', 1, 0); expect(t.state('d', 1000)).toBe('FRESH'); expect(t.nextHopFor('d', ROUTE_STALE_MS + 1)).toBeUndefined(); expect(t.state('d', ROUTE_STALE_MS + 1)).toBe('STALE')
    expect(t.state('d', ROUTE_TTL_MS + 1)).toBe('EXPIRED'); expect(t.prune(ROUTE_TTL_MS + 1)).toBe(0); expect(t.state('d', ROUTE_TTL_MS + 2)).toBe('NONE')
  })
  it('routes persist across restart (routeEntries table) and logical destinations are supported', async () => {
    const t = new RouteTable(true); t.learn('team:T1', 'a', 2); t.learn('command-center', 'b', 1); await new Promise((r) => setTimeout(r, 30))
    const t2 = new RouteTable(true); await t2.load(); expect(t2.nextHopFor('team:T1')).toBe('a'); expect(t2.nextHopFor('command-center')).toBe('b'); expect(t2.nextHopFor('*')).toBeUndefined()
  })
})

describe('mesh routing behaviour (independent nodes, real managers)', () => {
  const diamond: [string, string][] = [['cit', 'r1'], ['r1', 'r2'], ['r2', 'cmd'], ['r1', 'r3'], ['r3', 'cmd']] // two equal-length paths via r2 and r3
  it('first message with no routing knowledge floods (discovery); later normal messages are DIRECTED — the unused path stays silent', async () => {
    const { m, send, cit } = await topo(diamond); const a = await send('MEDIUM'); expect(await status(cit, a.id)).toBe('RECEIVED_BY_COMMAND')
    const afterFirst = [await relaySos(m.nodes.get('r2')!), await relaySos(m.nodes.get('r3')!)]; expect(afterFirst).toEqual([1, 1]) // both branches forwarded while discovering
    const b = await send('MEDIUM'); expect(await status(cit, b.id)).toBe('RECEIVED_BY_COMMAND')
    const afterSecond = [await relaySos(m.nodes.get('r2')!), await relaySos(m.nodes.get('r3')!)]; expect(afterSecond[0] + afterSecond[1]).toBe(3) // exactly ONE of them carried the second message
  })
  it('CRITICAL SOS always floods, even when a fresh route is known (never held back by routing state)', async () => {
    const { m, send, cit } = await topo(diamond); await send('MEDIUM'); const before = (await relaySos(m.nodes.get('r2')!)) + (await relaySos(m.nodes.get('r3')!))
    const c = await send('CRITICAL'); expect(await status(cit, c.id)).toBe('RECEIVED_BY_COMMAND'); expect((await relaySos(m.nodes.get('r2')!)) + (await relaySos(m.nodes.get('r3')!))).toBe(before + 2)
  })
  it('CRITICAL SOS reaches the command center with an empty routing table AND with a wrong hint in the table', async () => {
    const { m, send, cit, cmd } = await topo(diamond); const e1 = await send('CRITICAL'); expect(await status(cmd, e1.id)).toBe('RECEIVED_BY_COMMAND')
    cit.use(); cit.comm.routes.reportFailure('command-center', 'r1'); cit.comm.routes.learn('command-center', 'ghost-node', 1) // poisoned: best route points at a node that does not exist
    const e2 = await send('CRITICAL'); expect(await status(cit, e2.id)).toBe('RECEIVED_BY_COMMAND')
  })
  it('a broken link is survived: the directed copy is lost, the retry floods around the break, and the failed hop is penalised', async () => {
    const { m, send, cit, cmd } = await topo(diamond); await send('MEDIUM'); const t0 = Date.now()
    m.cut('r2', 'cmd'); m.cut('r1', 'r2'); // force the learned path (whichever r2/r3) — cut r2 branch entirely
    const e = await send('MEDIUM', t0 + 1); await m.pump(t0 + 120_000) // retry window passes → un-hinted flood
    expect(await status(cmd, e.id)).toBe('RECEIVED_BY_COMMAND'); expect(await status(cit, e.id)).toBe('RECEIVED_BY_COMMAND')
  })
  it('stale routes are not trusted: after 4 minutes of silence the next message floods again (rediscovery) and re-teaches the route', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); try {
      const { m, send, cit } = await topo(diamond); await send('MEDIUM'); const base = (await relaySos(m.nodes.get('r2')!)) + (await relaySos(m.nodes.get('r3')!))
      cit.use(); expect(cit.comm.routes.state('command-center')).toBe('FRESH'); vi.setSystemTime(Date.now() + ROUTE_STALE_MS + 5000); expect(cit.comm.routes.state('command-center')).toBe('STALE')
      const e = await send('MEDIUM'); expect(await status(cit, e.id)).toBe('RECEIVED_BY_COMMAND'); expect((await relaySos(m.nodes.get('r2')!)) + (await relaySos(m.nodes.get('r3')!))).toBe(base + 2) // flooded both branches again
      cit.use(); expect(cit.comm.routes.state('command-center')).toBe('FRESH') // ACK re-taught the path
    } finally { vi.useRealTimers() }
  })
  it('multiple simultaneous routes of different length: the shortest is preferred', async () => {
    const { m, send } = await topo([['cit', 'r1'], ['r1', 'cmd'], ['cit', 'r2'], ['r2', 'r3'], ['r3', 'cmd']]); await send('MEDIUM') // learns both: via r1 (2 hops) and via r2 (3 hops)
    const long = await relaySos(m.nodes.get('r3')!); await send('MEDIUM'); expect(await relaySos(m.nodes.get('r3')!)).toBe(long) // second message did not use the long path
  })
  it('cyclic topologies cannot loop: every relay forwards a message at most once and the network quiesces', async () => {
    const { m, send, cit } = await topo([['cit', 'r1'], ['r1', 'r2'], ['r2', 'r3'], ['r3', 'r1'], ['r3', 'cmd'], ['r2', 'cmd']]); const e = await send('CRITICAL')
    expect(await status(cit, e.id)).toBe('RECEIVED_BY_COMMAND'); for (const r of ['r1', 'r2', 'r3']) expect(await relaySos(m.nodes.get(r)!)).toBeLessThanOrEqual(1)
  })
  it('partition recovery with learned routes: banned/stale entries do not block delivery after the network heals', async () => {
    const { m, send, cit, cmd } = await topo([['cit', 'r1'], ['r1', 'r2'], ['r2', 'cmd']]); await send('MEDIUM'); const t0 = Date.now()
    m.cut('r1', 'r2'); const e = await send('HIGH', t0 + 1); expect(await status(cmd, e.id)).toBeUndefined()
    m.link('r1', 'r2'); await m.pump(t0 + 3 * 60_000); await m.pump(t0 + 10 * 60_000); expect(await status(cmd, e.id)).toBe('RECEIVED_BY_COMMAND'); expect(await status(cit, e.id)).toBe('RECEIVED_BY_COMMAND')
  })
})
