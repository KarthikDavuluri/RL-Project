/**
 * Satellite adapter: Iridium Short Burst Data (SBD) modem (Iridium 9602/9603, e.g. RockBLOCK) over Web Serial (USB).
 * Meant for a GATEWAY device (rescue base or command center laptop): the local mesh carries an SOS to the gateway, and
 * the gateway sends it by satellite to a far-away control room that has a second modem. Phones need no modem.
 *
 * Uses the standard Iridium AT commands:
 *    ATE0 / AT&K0                      echo off, no flow control
 *    AT+CGMM                           model, must name an Iridium modem (else: not our hardware)
 *    AT+CGSN                           IMEI
 *    AT+SBDMTA=1                       unsolicited "SBDRING" when a message is waiting for us
 *    AT+CSQ                            +CSQ:<0-5> satellite signal bars
 *    AT+SBDWB=<n>  -> READY, <n bytes><2-byte sum>  -> 0 (ok) | 1 timeout | 2 bad checksum | 3 bad size
 *    AT+SBDIX                          +SBDIX: <MO>,<MOMSN>,<MT>,<MTMSN>,<MTlen>,<queued>   (MO 0-4 = sent)
 *    AT+SBDRB                          <2-byte length><bytes><2-byte sum>, then OK
 *    AT+SBDD0                          clear the outgoing buffer
 * Status is CONNECTED/hardwareVerified only after the modem identifies itself as Iridium.
 * NOT validated with a real modem or a satellite link: tested against a simulated modem only.
 */
import { BaseTransport, type SendResult, type TransportCapabilities } from './TransportInterface'
import { fragment, Reassembler } from './MessageSerializer'
import { createSimulatedSerial, simImei } from './SimulatedSatelliteModem'
import { getRelayConfig } from './pairing'

/** A modem-to-modem message can be at most 270 bytes (the receiving side's mobile-terminated limit). */
export const SAT_MTU = 270
export const SAT_MAX_RETRIES_PER_SEND = 3
/** Every satellite message costs money and minutes: only emergency traffic and its confirmations go this way. */
export const SAT_CARRIES = ['SOS', 'ACK', 'STATUS_UPDATE'] as const

export interface SatEnv { serial?: Serial; baudRate?: number; timeoutMs?: number; sessionTimeoutMs?: number; mailboxCheckMs?: number }
interface LineWaiter { pred: (l: string) => boolean; resolve: (l: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

const sum16 = (b: Uint8Array) => { let s = 0; for (const x of b) s = (s + x) & 0xffff; return s }

export class SatelliteTransport extends BaseTransport {
  readonly id = 'satellite' as const
  private port: SerialPort | null = null
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private buf = new Uint8Array(0)
  private waiters: LineWaiter[] = []
  private binary: { resolve: (b: Uint8Array) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null
  private lock: Promise<unknown> = Promise.resolve()
  private reasm = new Reassembler(10 * 60_000) // satellite pieces can arrive minutes apart
  private manual = false
  private mailboxTimer: ReturnType<typeof setInterval> | null = null
  /** True while connected to the satellite SIMULATOR instead of a real modem. */
  simulated = false
  constructor(private env: SatEnv = {}) { super() }
  private get serial() { return this.env.serial ?? (globalThis.navigator as Navigator | undefined)?.serial }
  private get timeout() { return this.env.timeoutMs ?? 5000 }
  private get sessionTimeout() { return this.env.sessionTimeoutMs ?? 90_000 }

  async initialize() {
    this.setStatus(this.serial
      ? { state: 'DISCONNECTED', detail: 'No satellite modem connected. Press Connect and choose the modem serial port.', hardwareVerified: false }
      : { state: 'UNSUPPORTED', detail: 'Web Serial unavailable – no way to reach a satellite modem from this browser. Use Chrome/Edge on a laptop.', hardwareVerified: false })
  }

  /** Connects the satellite SIMULATOR on the relay computer (no modem needed). Always reported as simulated. */
  async connectSimulated(opts: { base?: string; token?: string; imei?: string } = {}) {
    const token = opts.token ?? (await getRelayConfig()).token
    if (!token) throw new Error('Pair with the relay computer first (Settings → Wi-Fi relay): the satellite simulator runs there.')
    return this.connectWith(createSimulatedSerial({ base: opts.base ?? '', token, imei: opts.imei ?? simImei() }))
  }

  async connect() { return this.connectWith(this.serial) }

  private async connectWith(serial: Serial | undefined) {
    if (!serial) throw new Error('Web Serial unsupported')
    this.manual = false
    this.setStatus({ state: 'CONNECTING', detail: 'Choose the satellite modem serial port…' })
    let port: SerialPort
    try { port = await serial.requestPort() } catch (e) {
      const err = e as Error
      this.setStatus({ state: err.name === 'NotFoundError' ? 'DISCONNECTED' : 'ERROR', detail: err.name === 'NotFoundError' ? 'Port selection cancelled' : `Port selection failed: ${err.message}`, hardwareVerified: false, lastError: err.message })
      throw e
    }
    try {
      this.port = port
      await port.open({ baudRate: this.env.baudRate ?? 19200 })
      this.writer = port.writable!.getWriter(); this.reader = port.readable!.getReader()
      void this.readLoop(this.reader)
      this.setStatus({ detail: 'Port open – checking the modem…' })
      await this.exec('ATE0'); await this.exec('AT&K0')
      const model = (await this.exec('AT+CGMM')).find((l) => l !== 'OK') ?? ''
      if (!/iridium/i.test(model)) throw new Error(`Port is not an Iridium satellite modem (answered "${model || 'nothing'}")`)
      const imei = (await this.exec('AT+CGSN')).find((l) => /^\d{15}$/.test(l)) ?? ''
      await this.exec('AT+SBDMTA=1')
      const bars = await this.signal()
      this.simulated = /simulat/i.test(model)
      this.setStatus({ state: 'CONNECTED', hardwareVerified: !this.simulated, deviceName: model, deviceId: imei,
        detail: this.simulated
          ? `SIMULATED satellite link (no real satellite) · modem ${imei} · signal ${bars}/5`
          : `Iridium modem ${imei ? `IMEI ${imei} ` : ''}ready · signal ${bars}/5${bars === 0 ? ' (no sky view: move the antenna outside)' : ''}` })
      if (this.mailboxTimer) clearInterval(this.mailboxTimer)
      this.mailboxTimer = setInterval(() => void this.checkMailbox(), this.env.mailboxCheckMs ?? (this.simulated ? 30_000 : 300_000)) // backup for a missed ring alert
      void this.checkMailbox() // collect whatever waited while we were away
    } catch (e) {
      const err = e as Error
      await this.teardown()
      this.setStatus({ state: 'ERROR', detail: `No satellite modem: ${err.message}`, hardwareVerified: false, lastError: err.message })
      throw e
    }
  }

  /** Signal bars 0-5 (0 = no satellite in view). */
  async signal() {
    const l = (await this.exec('AT+CSQ')).find((x) => x.startsWith('+CSQ'))
    const n = Number(/(\d)/.exec(l ?? '')?.[1] ?? 0)
    return Number.isFinite(n) ? n : 0
  }

  private async teardown() {
    if (this.mailboxTimer) { clearInterval(this.mailboxTimer); this.mailboxTimer = null }
    for (const w of this.waiters) { clearTimeout(w.timer); w.reject(new Error('closed')) }
    this.waiters = []
    if (this.binary) { clearTimeout(this.binary.timer); this.binary.reject(new Error('closed')); this.binary = null }
    try { await this.reader?.cancel() } catch { /* */ }
    try { this.reader?.releaseLock() } catch { /* */ }
    try { this.writer?.releaseLock() } catch { /* */ }
    try { await this.port?.close() } catch { /* */ }
    this.writer = this.reader = null; this.buf = new Uint8Array(0)
  }
  async disconnect() {
    this.manual = true
    await this.teardown(); this.port = null
    this.simulated = false
    this.setStatus({ state: this.serial ? 'DISCONNECTED' : 'UNSUPPORTED', detail: 'Disconnected', hardwareVerified: false })
  }

  // ---- serial parsing: text lines, except while a binary SBDRB reply is expected
  private async readLoop(reader: ReadableStreamDefaultReader<Uint8Array>) {
    try {
      for (;;) {
        const r = await reader.read()
        if (r.done) break
        const next = new Uint8Array(this.buf.length + r.value.length); next.set(this.buf); next.set(r.value, this.buf.length); this.buf = next
        this.parse()
      }
    } catch { /* port closed / unplugged */ }
    if (reader === this.reader && !this.manual && this.status.state === 'CONNECTED') {
      this.setStatus({ state: 'DISCONNECTED', detail: 'Satellite modem unplugged. Press Connect.', hardwareVerified: false })
      void this.teardown()
    }
  }
  private parse() {
    for (;;) {
      if (this.binary) {
        // an unsolicited ring alert (or blank line) may come just before the binary reply: take it out first
        while (this.buf.length && (this.buf[0] === 13 || this.buf[0] === 10)) this.buf = this.buf.slice(1)
        if (this.buf.length >= 7 && new TextDecoder().decode(this.buf.slice(0, 7)) === 'SBDRING') {
          const nl = this.buf.indexOf(10); if (nl < 0) return
          this.buf = this.buf.slice(nl + 1); this.onLine('SBDRING'); continue
        }
        if (this.buf.length < 7 && 'SBDRING'.startsWith(new TextDecoder().decode(this.buf))) return // might be the start of a ring alert
        if (this.buf.length < 2) return
        const len = (this.buf[0] << 8) | this.buf[1]
        if (this.buf.length < len + 4) return
        const body = this.buf.slice(2, 2 + len), ck = (this.buf[2 + len] << 8) | this.buf[3 + len]
        this.buf = this.buf.slice(len + 4)
        const b = this.binary; this.binary = null; clearTimeout(b.timer)
        if (ck === sum16(body)) b.resolve(body); else b.reject(new Error('received message failed its checksum'))
        continue
      }
      const i = this.buf.indexOf(10) // '\n'
      if (i < 0) return
      const line = new TextDecoder().decode(this.buf.slice(0, i)).replace(/\r/g, '').trim()
      this.buf = this.buf.slice(i + 1)
      if (line) this.onLine(line)
    }
  }
  private onLine(line: string) {
    if (line === 'SBDRING') { void this.checkMailbox(); return }
    const i = this.waiters.findIndex((w) => w.pred(line) || line === 'ERROR')
    if (i < 0) return
    const [w] = this.waiters.splice(i, 1); clearTimeout(w.timer)
    line === 'ERROR' && !w.pred(line) ? w.reject(new Error('modem answered ERROR')) : w.resolve(line)
  }
  private waitLine(pred: (l: string) => boolean, ms = this.timeout, what = 'reply') {
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters = this.waiters.filter((w) => w.timer !== timer); reject(new Error(`Timeout waiting for ${what}`)) }, ms)
      this.waiters.push({ pred, resolve, reject, timer })
    })
  }
  private async write(bytes: Uint8Array) { if (!this.writer) throw new Error('serial port not open'); await this.writer.write(bytes) }
  /** Runs one AT command and returns every line up to and including OK. */
  private async exec(cmd: string, ms = this.timeout): Promise<string[]> {
    const lines: string[] = []
    const done = this.waitLine((l) => { if (l === 'OK') return true; if (!l.startsWith('AT')) lines.push(l); return false }, ms, `reply to ${cmd.split('=')[0]}`)
    await this.write(new TextEncoder().encode(cmd + '\r'))
    await done; lines.push('OK')
    return lines
  }
  /** One command at a time: the modem cannot interleave them. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.lock.then(fn, fn); this.lock = p.catch(() => undefined); return p
  }

  // ---- SBD
  private async load(msg: Uint8Array) {
    const ready = this.waitLine((l) => l === 'READY', this.timeout, 'READY')
    await this.write(new TextEncoder().encode(`AT+SBDWB=${msg.length}\r`)); await ready
    const out = new Uint8Array(msg.length + 2); out.set(msg); const s = sum16(msg); out[msg.length] = s >> 8; out[msg.length + 1] = s & 255
    const code = this.waitLine((l) => /^[0-3]$/.test(l), this.timeout, 'buffer result'), ok = this.waitLine((l) => l === 'OK', this.timeout, 'OK')
    await this.write(out)
    const c = await code; await ok
    if (c !== '0') throw new Error(['', 'modem timed out reading the message', 'message checksum refused', 'message size refused'][Number(c)])
  }
  /** Talks to the satellite. Returns what the modem reports. */
  private async session() {
    const res = this.waitLine((l) => l.startsWith('+SBDIX'), this.sessionTimeout, 'satellite session')
    const ok = this.waitLine((l) => l === 'OK', this.sessionTimeout, 'OK')
    await this.write(new TextEncoder().encode('AT+SBDIX\r'))
    const [mo, , mt, , , queued] = (await res).replace(/^\+SBDIX:\s*/, '').split(',').map((x) => Number(x.trim())); await ok
    return { mo, mt, queued }
  }
  private async readIncoming() {
    const body = new Promise<Uint8Array>((resolve, reject) => { const timer = setTimeout(() => { this.binary = null; reject(new Error('Timeout reading the received message')) }, this.timeout); this.binary = { resolve, reject, timer } })
    const ok = this.waitLine((l) => l === 'OK', this.timeout, 'OK')
    await this.write(new TextEncoder().encode('AT+SBDRB\r'))
    const b = await body; await ok
    try { const whole = this.reasm.push(b, 'satellite'); if (whole) this.emit(whole) } catch { /* corrupt piece: dropped */ }
  }
  /** Fetches every message waiting at the satellite network for this modem. */
  private async drain(first: { mt: number; queued: number }) {
    let r = first
    for (let n = 0; n < 20; n++) {
      if (r.mt === 1) await this.readIncoming()
      if (!r.queued) return
      await this.exec('AT+SBDD0'); r = await this.session()
    }
  }
  /** Ring alert or manual check: pull waiting messages. */
  checkMailbox() {
    if (this.status.state !== 'CONNECTED') return Promise.resolve()
    return this.exclusive(async () => {
      try { await this.exec('AT+SBDD0'); await this.drain(await this.session()) } catch (e) { this.setStatus({ lastError: (e as Error).message }) }
    })
  }

  async send(frame: Uint8Array): Promise<SendResult> {
    if (this.status.state !== 'CONNECTED') return { ok: false, error: 'Satellite modem not connected' }
    let pieces: Uint8Array[]
    try { pieces = fragment(frame, SAT_MTU) } catch (e) { return { ok: false, error: (e as Error).message } }
    return this.exclusive(async (): Promise<SendResult> => {
      try {
        for (const p of pieces) {
          await this.load(p)
          let r = await this.session(), tries = 1
          while (r.mo > 4 && tries < SAT_MAX_RETRIES_PER_SEND) { r = await this.session(); tries++ }
          if (r.mo > 4) {
            const bars = await this.signal().catch(() => 0)
            this.setStatus({ detail: `Satellite send failed (code ${r.mo}) · signal ${bars}/5`, lastError: `SBD code ${r.mo}` })
            return { ok: false, error: `Satellite not reachable (code ${r.mo}, signal ${bars}/5). The message stays queued.`, retryAfterMs: 60_000 }
          }
          await this.drain(r)
        }
        await this.exec('AT+SBDD0')
        this.countTx(frame.length)
        return { ok: true }
      } catch (e) { return { ok: false, error: (e as Error).message } }
    })
  }

  getCapabilities(): TransportCapabilities {
    return { id: 'satellite', label: 'Satellite modem (Iridium SBD)', mtu: SAT_MTU, broadcast: false, providesSignalInfo: false, physicalRadio: true, driverImplemented: true, carries: SAT_CARRIES,
      requirements: ['Web Serial (Chrome/Edge on a laptop)', 'Iridium 9602/9603 SBD modem (e.g. RockBLOCK) with an antenna that can see the sky', 'Paid SBD line rental and message credits', 'A second modem (or delivery group) at the receiving control room', 'Not validated with real hardware: tested against a simulated modem only'] }
  }
}
