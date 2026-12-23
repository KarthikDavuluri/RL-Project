/**
 * SIMULATED Iridium SBD modem. It looks like a USB serial port to SatelliteTransport and answers the same AT commands a
 * real Iridium 9603 does, so the real driver code runs unchanged. Its "satellite" is the satellite simulator on the
 * relay computer (server/satsim.mjs): nothing is transmitted to space. The modem names itself SIMULATED, and the app
 * therefore never marks it as verified hardware.
 */
export const SIM_MODEL = 'SIMULATED Iridium 9603 (RescueLink satellite simulator)'

export interface SimModemOptions {
  base: string; token: string; imei: string
  fetch?: typeof fetch
  ringSource?: (url: string) => { onmessage?: unknown; addEventListener: (t: string, f: () => void) => void; close: () => void }
  bars?: number
}

const sum16 = (b: Uint8Array) => { let s = 0; for (const x of b) s = (s + x) & 0xffff; return s }
const b64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s) }
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

/** A 15-digit modem id for this device, kept across reloads. Simulated ids start with 99 (not a real Iridium range). */
export function simImei(store: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
  const old = store?.getItem('rl.sat.simImei')
  if (old && /^\d{15}$/.test(old)) return old
  const id = '99' + Array.from(crypto.getRandomValues(new Uint8Array(13)), (x) => String(x % 10)).join('')
  store?.setItem('rl.sat.simImei', id)
  return id
}

export function createSimulatedSerial(o: SimModemOptions): Serial {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const q = `imei=${o.imei}&token=${encodeURIComponent(o.token)}`
  const enc = new TextEncoder(), dec = new TextDecoder()
  let push: (b: Uint8Array) => void = () => undefined
  let close: () => void = () => undefined
  let ring: { close: () => void } | null = null
  let mo = new Uint8Array(0), mt = new Uint8Array(0), expectBin = -1, acc = new Uint8Array(0)
  const line = (s: string) => push(enc.encode(s + '\r\n'))
  let chain: Promise<void> = Promise.resolve()

  async function session() {
    const r = await f(`${o.base}/relay/sat/session?${q}`, { method: 'POST', body: mo.length ? b64(mo) : '' })
    if (!r.ok) { line('+SBDIX: 32, 0, 2, 0, 0, 0'); line('OK'); return } // 32 = no network service
    const j = await r.json() as { mo: number; mt: string | null; queued: number }
    mo = new Uint8Array(0) // delivered to the gateway; a real modem keeps it until AT+SBDD0, we only report success
    if (j.mt) mt = unb64(j.mt)
    line(`+SBDIX: ${j.mo}, 1, ${j.mt ? 1 : 0}, 1, ${j.mt ? mt.length : 0}, ${j.queued}`); line('OK')
  }
  async function onCommand(cmd: string) {
    if (cmd === 'ATE0' || cmd === 'AT&K0' || cmd === 'AT' || cmd === 'AT+SBDD0') return void (line('OK'))
    if (cmd === 'AT+SBDMTA=1') {
      ring?.close()
      const src = (o.ringSource ?? ((u: string) => new EventSource(u)))(`${o.base}/relay/sat/ring?${q}`)
      src.addEventListener('ring', () => line('SBDRING')); ring = src
      return void (line('OK'))
    }
    if (cmd === 'AT+CGMM') { line(SIM_MODEL); line('OK'); return }
    if (cmd === 'AT+CGSN') { line(o.imei); line('OK'); return }
    if (cmd === 'AT+CSQ') { line(`+CSQ:${o.bars ?? 5}`); line('OK'); return }
    if (cmd.startsWith('AT+SBDWB=')) { const n = Number(cmd.split('=')[1]); if (!(n >= 1 && n <= 340)) { line('3'); line('OK'); return } expectBin = n; acc = new Uint8Array(0); line('READY'); return }
    if (cmd === 'AT+SBDIX') { try { await session() } catch { line('+SBDIX: 32, 0, 2, 0, 0, 0'); line('OK') } return }
    if (cmd === 'AT+SBDRB') {
      const out = new Uint8Array(mt.length + 4); out[0] = mt.length >> 8; out[1] = mt.length & 255; out.set(mt, 2); const s = sum16(mt); out[mt.length + 2] = s >> 8; out[mt.length + 3] = s & 255
      push(out); line('OK'); mt = new Uint8Array(0); return
    }
    line('ERROR')
  }
  function onBytes(chunk: Uint8Array) {
    if (expectBin >= 0) {
      const n = new Uint8Array(acc.length + chunk.length); n.set(acc); n.set(chunk, acc.length); acc = n
      if (acc.length < expectBin + 2) return
      const body = acc.slice(0, expectBin), ck = (acc[expectBin] << 8) | acc[expectBin + 1]; expectBin = -1
      if (ck !== sum16(body)) { line('2'); line('OK') } else { mo = body; line('0'); line('OK') }
      return
    }
    const cmd = dec.decode(chunk).trim()
    chain = chain.then(() => onCommand(cmd)).catch(() => line('ERROR'))
  }
  const port = {
    async open() {
      this.readable = new ReadableStream<Uint8Array>({ start(c) { push = (b) => { try { c.enqueue(b) } catch { /* closed */ } }; close = () => { try { c.close() } catch { /* */ } } } })
      this.writable = new WritableStream<Uint8Array>({ write(ch) { onBytes(ch) } })
    },
    async close() { ring?.close(); ring = null; close() },
    readable: null as ReadableStream<Uint8Array> | null, writable: null as WritableStream<Uint8Array> | null,
  }
  return { requestPort: async () => port } as unknown as Serial
}
