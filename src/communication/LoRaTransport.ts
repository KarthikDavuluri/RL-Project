/**
 * LoRa adapter. A browser has no LoRa radio. This driver talks over Web Serial (USB) to a *RescueLink LoRa bridge*
 * (ESP32/RP2040 + SX127x/SX126x running firmware that implements the protocol below). See docs/LORA_HARDWARE_INTEGRATION.md.
 *    host->dev  AT+INFO                          dev->host  +INFO:RescueLink-LoRa-Bridge,<fw>,<proto>
 *    host->dev  AT+CFG=freq,sf,bw,cr,pwr,sync    dev->host  +OK | +ERR:<code>
 *    host->dev  AT+TX=<hex>                      dev->host  +TXDONE | +ERR:<code>
 *    dev->host  +RX:<rssi>,<snr>,<hex>
 * Status is CONNECTED/hardwareVerified only after the device answers AT+INFO with the expected identity.
 * Regulatory guard-rails (band, power, duty cycle) are enforced in software before every transmission — see LoRaRegions.ts.
 */
import { BaseTransport, type SendResult, type TransportCapabilities } from './TransportInterface'
import { fragment, Reassembler } from './MessageSerializer'
import { DEFAULT_REGION, DutyCycleLimiter, REGIONS, loraAirtimeMs, validateRadio, type LoRaRegion } from './LoRaRegions'

export interface LoRaConfig { frequencyHz: number; spreadingFactor: number; bandwidthHz: number; codingRate: number; txPowerDbm: number; syncWord: number }
export const DEFAULT_LORA_CONFIG: LoRaConfig = { frequencyHz: 868_000_000, spreadingFactor: 9, bandwidthHz: 125_000, codingRate: 5, txPowerDbm: 14, syncWord: 0x12 }
export const LORA_MTU = 200
export const BRIDGE_ID = 'RescueLink-LoRa-Bridge'
const MAX_RECONNECT = 5

const hex = (u: Uint8Array) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('')
const unhex = (s: string) => { if (!/^([0-9a-fA-F]{2})+$/.test(s)) throw new Error('bad hex'); return Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16))) }

export interface LoRaEnv { serial?: Serial; baudRate?: number; timeoutMs?: number; reconnectBaseMs?: number; now?: () => number }
export class LoRaTransport extends BaseTransport {
  readonly id = 'lora' as const
  private port: SerialPort | null = null
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private waiters: { match: (l: string) => boolean; resolve: (l: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }[] = []
  private reasm = new Reassembler()
  private txQueue: Promise<unknown> = Promise.resolve()
  private config = DEFAULT_LORA_CONFIG
  private region: LoRaRegion = REGIONS[DEFAULT_REGION]
  private duty = new DutyCycleLimiter(this.region.dutyCycle)
  private manual = false
  private attempt = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  constructor(private env: LoRaEnv = {}) { super() }
  private get serial() { return this.env.serial ?? (globalThis.navigator as Navigator | undefined)?.serial }
  private get timeout() { return this.env.timeoutMs ?? 3000 }
  private now() { return this.env.now ? this.env.now() : Date.now() }

  async initialize() {
    this.setStatus(this.serial
      ? { state: 'DISCONNECTED', detail: 'No LoRa bridge connected. Press Connect and choose the bridge serial port.', hardwareVerified: false }
      : { state: 'UNSUPPORTED', detail: 'Web Serial unavailable – no way to reach LoRa hardware from this browser. Use Chrome/Edge or a native bridge.', hardwareVerified: false })
  }
  getRegion() { return this.region }
  setRegion(id: string) { const r = REGIONS[id]; if (!r) throw new Error(`Unknown region ${id}`); this.region = r; this.duty = new DutyCycleLimiter(r.dutyCycle) }
  /** Throws if the radio parameters violate the selected region's guard-rails. Takes effect at next (re)connect. */
  configure(c: Partial<LoRaConfig>) {
    const next = { ...this.config, ...c }
    const problems = validateRadio(next, this.region); if (problems.length) throw new Error(problems.join('; '))
    this.config = next
  }
  getConfig() { return this.config }
  dutyStatus() { return { fraction: this.duty.fraction, usedMs: this.duty.usedMs(this.now()), budgetMs: this.duty.budgetMs() } }

  async connect() {
    if (!this.serial) throw new Error('Web Serial unsupported')
    const problems = validateRadio(this.config, this.region); if (problems.length) { this.setStatus({ state: 'ERROR', detail: `Radio configuration refused: ${problems.join('; ')}`, hardwareVerified: false }); throw new Error(problems.join('; ')) }
    this.manual = false; this.attempt = 0
    this.setStatus({ state: 'CONNECTING', detail: 'Choose the bridge serial port…' })
    let port: SerialPort
    try { port = await this.serial.requestPort() } catch (e) {
      const err = e as Error
      this.setStatus({ state: err.name === 'NotFoundError' ? 'DISCONNECTED' : 'ERROR', detail: err.name === 'NotFoundError' ? 'Port selection cancelled' : `Port selection failed: ${err.message}`, hardwareVerified: false, lastError: err.message }); throw e
    }
    await this.openAndVerify(port)
  }
  private async openAndVerify(port: SerialPort) {
    try {
      this.port = port
      await port.open({ baudRate: this.env.baudRate ?? 115200 })
      this.writer = port.writable!.getWriter(); this.reader = port.readable!.getReader()
      void this.readLoop(this.reader)
      this.setStatus({ detail: 'Port open – verifying bridge identity…' })
      const info = await this.command('AT+INFO', (l) => l.startsWith('+INFO:'))
      const parts = info.slice(6).split(',')
      if (parts[0] !== BRIDGE_ID) throw new Error(`Port is not a RescueLink LoRa bridge (answered "${parts[0]}")`)
      const c = this.config
      await this.command(`AT+CFG=${c.frequencyHz},${c.spreadingFactor},${c.bandwidthHz},${c.codingRate},${c.txPowerDbm},${c.syncWord}`, (l) => l === '+OK')
      this.attempt = 0
      this.setStatus({ state: 'CONNECTED', detail: `LoRa bridge firmware ${parts[1] ?? '?'} configured (${(c.frequencyHz / 1e6).toFixed(1)} MHz SF${c.spreadingFactor}, ${this.region.id})`, hardwareVerified: true, deviceName: parts[0], lastError: undefined })
    } catch (e) {
      const err = e as Error
      await this.teardown()
      this.setStatus({ state: 'ERROR', detail: `No LoRa hardware: ${err.message}`, hardwareVerified: false, lastError: err.message })
      throw e
    }
  }
  private async teardown() {
    for (const w of this.waiters) { clearTimeout(w.timer); w.reject(new Error('closed')) }
    this.waiters = []
    try { await this.reader?.cancel() } catch { /* */ }
    try { this.reader?.releaseLock() } catch { /* */ }
    try { this.writer?.releaseLock() } catch { /* */ }
    try { await this.port?.close() } catch { /* */ }
    this.writer = this.reader = null // keep `port`: an already-authorised port can be reopened without a chooser
  }
  async disconnect() {
    this.manual = true; if (this.retryTimer) clearTimeout(this.retryTimer)
    await this.teardown(); this.port = null
    this.setStatus({ state: this.serial ? 'DISCONNECTED' : 'UNSUPPORTED', detail: 'Disconnected', hardwareVerified: false })
  }

  private async readLoop(reader: ReadableStreamDefaultReader<Uint8Array>) {
    const dec = new TextDecoder(); let buf = ''
    try {
      for (;;) {
        const r = await reader.read()
        if (r.done) break
        buf += dec.decode(r.value, { stream: true })
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) this.onLine(line) }
      }
    } catch { /* port closed / unplugged */ }
    if (reader === this.reader && !this.manual && this.status.state === 'CONNECTED') this.onDrop()
  }
  private onDrop() {
    this.setStatus({ state: 'CONNECTING', detail: 'Bridge serial link lost – reconnecting…', hardwareVerified: false })
    void this.teardown().then(() => this.scheduleReconnect())
  }
  private scheduleReconnect() {
    if (this.manual || !this.port) return
    if (this.attempt >= MAX_RECONNECT) { this.setStatus({ state: 'DISCONNECTED', detail: `Bridge unreachable after ${MAX_RECONNECT} reconnect attempts. Press Connect.`, hardwareVerified: false }); return }
    const delay = Math.min(30_000, (this.env.reconnectBaseMs ?? 1000) * 2 ** this.attempt++)
    this.retryTimer = setTimeout(async () => {
      if (this.manual || !this.port) return
      try { await this.openAndVerify(this.port) } catch { this.setStatus({ state: 'CONNECTING', detail: `Reconnect attempt ${this.attempt}/${MAX_RECONNECT} failed` }); this.scheduleReconnect() }
    }, delay)
  }
  private onLine(line: string) {
    if (line.startsWith('+RX:')) {
      const [rssi, snr, h] = line.slice(4).split(',')
      try {
        const whole = this.reasm.push(unhex(h), 'lora')
        if (whole) this.emit(whole, { rssi: Number(rssi), snr: Number(snr) })
        else this.setStatus({ rssi: Number(rssi), snr: Number(snr) })
      } catch { /* malformed over-the-air packet: dropped */ }
      return
    }
    const i = this.waiters.findIndex((w) => w.match(line) || line.startsWith('+ERR'))
    if (i >= 0) {
      const [w] = this.waiters.splice(i, 1); clearTimeout(w.timer)
      line.startsWith('+ERR') ? w.reject(new Error(`Bridge error ${line.slice(5)}`)) : w.resolve(line)
    }
  }
  private command(cmd: string, match: (l: string) => boolean): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!this.writer) return reject(new Error('serial port not open'))
      const timer = setTimeout(() => { this.waiters = this.waiters.filter((w) => w.timer !== timer); reject(new Error(`Timeout waiting for reply to ${cmd.split('=')[0]}`)) }, this.timeout)
      this.waiters.push({ match, resolve, reject, timer })
      this.writer.write(new TextEncoder().encode(cmd + '\n')).catch((e) => { clearTimeout(timer); reject(e) })
    })
  }
  async send(frame: Uint8Array): Promise<SendResult> {
    if (this.status.state !== 'CONNECTED') return { ok: false, error: 'LoRa bridge not connected' }
    const run = async (): Promise<SendResult> => {
      let frags: Uint8Array[]
      try { frags = fragment(frame, LORA_MTU) } catch (e) { return { ok: false, error: (e as Error).message } }
      // Duty-cycle gate: refuse (defer) rather than transmit beyond the regional budget.
      const air = frags.reduce((n, f) => n + loraAirtimeMs(f.length, this.config), 0)
      const wait = this.duty.waitMs(air, this.now())
      if (wait > 0) return { ok: false, deferred: true, retryAfterMs: wait, error: `Duty-cycle limit (${(this.duty.fraction * 100).toFixed(1)} %): next transmission possible in ${Math.ceil(wait / 1000)} s` }
      try {
        for (const f of frags) { await this.command(`AT+TX=${hex(f)}`, (l) => l === '+TXDONE'); this.duty.record(loraAirtimeMs(f.length, this.config), this.now()) }
        this.setStatus({ lastActivity: Date.now() })
        return { ok: true }
      } catch (e) { return { ok: false, error: (e as Error).message } } // transmission failure -> caller keeps message queued
    }
    const p = this.txQueue.then(run, run)
    this.txQueue = p
    return p
  }
  getCapabilities(): TransportCapabilities {
    return { id: 'lora', label: 'LoRa radio (serial bridge)', mtu: LORA_MTU, broadcast: true, providesSignalInfo: true, physicalRadio: true, driverImplemented: true,
      requirements: ['Web Serial (Chrome/Edge)', 'LoRa transceiver bridge running RescueLink bridge firmware', 'Same frequency/SF/BW/sync word on all nodes', `Region ${this.region.id}: ${this.region.note}`] }
  }
}
