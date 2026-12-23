import { createSimulatedSerial } from '@/communication/SimulatedSatelliteModem'
// @ts-expect-error plain .mjs server module
import { createSatSim } from '../../server/satsim.mjs'

/** Wires simulated modems to an in-memory satellite simulator (server/satsim.mjs), with no HTTP server. */
export function simNetwork() {
  const sim = createSatSim()
  const rings = new Map<string, () => void>()
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const u = new URL(url, 'https://relay'); const imei = u.searchParams.get('imei')!
    const body = String(init?.body ?? '')
    const r = sim.session(imei, body ? Buffer.from(body, 'base64') : null)
    for (const [other, ring] of rings) if (other !== imei && r && body) ring()
    return { ok: !r.error, json: async () => r } as Response
  }) as typeof fetch
  const modem = (imei: string) => createSimulatedSerial({ base: '', token: 'T', imei, fetch: fetchFn,
    ringSource: () => ({ addEventListener: (_: string, f: () => void) => { sim.register(imei); rings.set(imei, f) }, close: () => rings.delete(imei) }) })
  return { sim, modem }
}
