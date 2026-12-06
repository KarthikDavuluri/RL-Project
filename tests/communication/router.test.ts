import { route, prepareForward } from '@/communication/MeshRouter'
import { MemoryDedup } from '@/communication/MessageDeduplication'
import { INITIAL_TTL, type WireMessage } from '@/communication/schema'
const mk = (o: Partial<WireMessage> = {}): WireMessage => ({ v: 1, messageId: 'm-' + Math.random(), emergencyId: 'E1', sourceNodeId: 'citizen', destinationNodeId: 'command-center', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 0, longitude: 0, severity: 'CRITICAL', payload: {}, ttl: INITIAL_TTL, hopCount: 0, acknowledged: false, route: ['citizen'], mac: 'x', ...o })
const relay = (id: string) => ({ nodeId: id, nodeType: 'RELAY' as const })
describe('mesh routing', () => {
  it('initial TTL is 5', () => expect(INITIAL_TTL).toBe(5))
  it('forwarding decrements TTL, increments hopCount and records the route', async () => {
    const d = await route(mk(), relay('r1'), new MemoryDedup())
    expect(d.action).toBe('FORWARD'); if (d.action === 'FORWARD') { expect(d.forward.ttl).toBe(4); expect(d.forward.hopCount).toBe(1); expect(d.forward.route).toEqual(['citizen', 'r1']) }
  })
  it('TTL decreases at every hop and the message stops when TTL reaches zero', async () => {
    let m = mk(); const ttls = [m.ttl]; let hops = 0
    for (let i = 1; i <= 10; i++) { const d = await route(m, relay('r' + i), new MemoryDedup()); if (d.action !== 'FORWARD') { expect(d).toEqual({ action: 'DROP', reason: 'TTL_EXHAUSTED' }); break }; m = d.forward; ttls.push(m.ttl); hops++ }
    expect(ttls).toEqual([5, 4, 3, 2, 1]); expect(hops).toBe(4)
  })
  it('never forwards a message that arrives with ttl 1 or 0', async () => {
    expect((await route(mk({ ttl: 1 }), relay('r'), new MemoryDedup())).action).toBe('DROP'); expect((await route(mk({ ttl: 0 }), relay('r'), new MemoryDedup())).action).toBe('DROP')
  })
  it('duplicate message IDs are processed only once', async () => {
    const dd = new MemoryDedup(), m = mk(); expect((await route(m, relay('r'), dd)).action).toBe('FORWARD'); expect(await route(m, relay('r'), dd)).toEqual({ action: 'DROP', reason: 'DUPLICATE' })
  })
  it('loops are prevented via route history and own-origin check', async () => {
    expect(await route(mk({ route: ['citizen', 'r1'] }), relay('r1'), new MemoryDedup())).toEqual({ action: 'DROP', reason: 'LOOP' })
    expect(await route(mk({ sourceNodeId: 'r9' }), relay('r9'), new MemoryDedup())).toEqual({ action: 'DROP', reason: 'LOOP' })
  })
  it('destination delivers and requests an ACK; retransmission is re-acked, not re-processed', async () => {
    const dd = new MemoryDedup(), cmd = { nodeId: 'cmd', nodeType: 'COMMAND_CENTER' as const }, m = mk()
    expect(await route(m, cmd, dd)).toMatchObject({ action: 'DELIVER', needsAck: true, duplicate: false }); expect(await route(m, cmd, dd)).toMatchObject({ action: 'DELIVER', duplicate: true, needsAck: true })
  })
  it('replayed (too old) and future-dated messages are rejected', async () => {
    expect(await route(mk({ timestamp: new Date(Date.now() - 80 * 3600_000).toISOString() }), relay('r'), new MemoryDedup())).toEqual({ action: 'DROP', reason: 'EXPIRED' })
    expect(await route(mk({ timestamp: new Date(Date.now() + 3600_000).toISOString() }), relay('r'), new MemoryDedup())).toEqual({ action: 'DROP', reason: 'FUTURE' })
  })
  it('prepareForward does not mutate the input', () => { const m = mk(); prepareForward(m, relay('x')); expect(m.ttl).toBe(5); expect(m.route).toEqual(['citizen']) })
})
