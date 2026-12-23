import { SatelliteTransport } from '@/communication/SatelliteTransport'
import { SIM_MODEL } from '@/communication/SimulatedSatelliteModem'
import { simNetwork } from './satsim-helper'
import { encodeMessage } from '@/communication/MessageSerializer'
import type { WireMessage } from '@/communication/schema'
// @ts-expect-error plain .mjs server module
import { createSatSim } from '../../server/satsim.mjs'

const sos = (note: string): WireMessage => ({ v: 1, messageId: `m-${Math.random().toString(36).slice(2, 10)}`, emergencyId: 'E1', sourceNodeId: 'citizen1', destinationNodeId: 'command-center', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 17.385, longitude: 78.4867, severity: 'CRITICAL', payload: { note }, ttl: 6, hopCount: 1, route: ['citizen1'] } as unknown as WireMessage)

describe('Satellite path through the SIMULATOR (real driver code, simulated network)', () => {
  it('field gateway -> satellite -> control room, including a message split into several satellite messages', async () => {
    const net = simNetwork()
    const field = new SatelliteTransport({ serial: undefined }), control = new SatelliteTransport({ serial: undefined })
    await field.initialize(); await control.initialize()
    await (field as unknown as { connectWith: (s: Serial) => Promise<void> }).connectWith(net.modem('990000000000001'))
    await (control as unknown as { connectWith: (s: Serial) => Promise<void> }).connectWith(net.modem('990000000000002'))
    for (const t of [field, control]) expect(t.getStatus()).toMatchObject({ state: 'CONNECTED', hardwareVerified: false, deviceName: SIM_MODEL })
    expect(field.simulated).toBe(true); expect(field.getStatus().detail).toMatch(/SIMULATED/)

    const got: Uint8Array[] = []; control.receive((d) => got.push(d))
    const small = encodeMessage(sos('trapped, 2 people')), big = encodeMessage(sos('x'.repeat(700)))
    expect((await field.send(small)).ok).toBe(true)
    expect((await field.send(big)).ok).toBe(true)
    await vi.waitFor(() => expect(got).toHaveLength(2), { timeout: 3000 })
    expect(got[0]).toEqual(small); expect(got[1]).toEqual(big)
    expect(net.sim.stats.mo).toBeGreaterThan(2) // the big one needed several satellite messages
    // and back: control room -> field
    const back: Uint8Array[] = []; field.receive((d) => back.push(d))
    expect((await control.send(small)).ok).toBe(true)
    await vi.waitFor(() => expect(back).toHaveLength(1), { timeout: 3000 })
    await field.disconnect(); await control.disconnect()
  })
  it('messages wait at the gateway while the control room is offline, and arrive when it connects', async () => {
    const net = simNetwork(); net.sim.register('990000000000004')
    const field = new SatelliteTransport({ serial: undefined }); await field.initialize()
    await (field as unknown as { connectWith: (s: Serial) => Promise<void> }).connectWith(net.modem('990000000000003'))
    const m = encodeMessage(sos('waiting')); expect((await field.send(m)).ok).toBe(true)
    const control = new SatelliteTransport({ serial: undefined }); await control.initialize()
    const got: Uint8Array[] = []; control.receive((d) => got.push(d))
    await (control as unknown as { connectWith: (s: Serial) => Promise<void> }).connectWith(net.modem('990000000000004'))
    await vi.waitFor(() => expect(got).toHaveLength(1), { timeout: 3000 }); expect(got[0]).toEqual(m)
    await field.disconnect(); await control.disconnect()
  })
  it('the simulator refuses bad modem ids and oversize messages', () => {
    const sim = createSatSim()
    expect(sim.session('123', null).error).toBeTruthy()
    expect(sim.session('990000000000009', Buffer.alloc(341)).error).toMatch(/too large/)
  })
})
