/**
 * Web Bluetooth adapter (GATT *central* role).
 * BROWSER LIMITS: Web Bluetooth can only act as a GATT client. It cannot advertise or accept connections, so two
 * phones cannot form a Bluetooth link with each other from a web page. RescueLink therefore talks to a
 * "RescueLink Bridge" BLE peripheral exposing the Nordic UART Service (NUS) – e.g. an ESP32/nRF52 that relays frames to the
 * radio/mesh. See docs/BLUETOOTH_INTEGRATION.md. Requires a secure context (https or localhost) and a user gesture.
 */
import { BaseTransport, type SendResult, type TransportCapabilities } from './TransportInterface'
import { FrameStreamParser } from './MessageSerializer'

export const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
export const NUS_RX_WRITE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e' // host -> device
export const NUS_TX_NOTIFY = '6e400003-b5a3-f393-e0a9-e50e24dcca9e' // device -> host
const CHUNK = 20

export interface BluetoothEnv { bluetooth?: Bluetooth }
export class BluetoothTransport extends BaseTransport {
  readonly id = 'bluetooth' as const
  private device: BluetoothDevice | null = null
  private rx: BluetoothRemoteGATTCharacteristic | null = null
  private parser = new FrameStreamParser()
  private manual = false
  private retry = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  constructor(private env: BluetoothEnv = { bluetooth: (globalThis.navigator as Navigator | undefined)?.bluetooth }) { super() }

  private get bt() { return this.env.bluetooth }
  async initialize() {
    if (!this.bt) {
      this.setStatus({ state: 'UNSUPPORTED', detail: 'Web Bluetooth is not available in this browser/context (use Chrome/Edge over https or localhost)', hardwareVerified: false })
      return
    }
    let avail = true
    try { avail = await this.bt.getAvailability() } catch { /* ignore */ }
    this.setStatus(avail
      ? { state: 'DISCONNECTED', detail: 'No bridge connected. Press Connect and choose a RescueLink Bridge.', hardwareVerified: false }
      : { state: 'ERROR', detail: 'Bluetooth adapter is off or missing', hardwareVerified: false })
  }
  async connect() {
    if (!this.bt) throw new Error('Web Bluetooth unsupported')
    this.manual = false
    this.setStatus({ state: 'CONNECTING', detail: 'Waiting for device selection…' })
    let dev: BluetoothDevice
    try { dev = await this.bt.requestDevice({ filters: [{ services: [NUS_SERVICE] }], optionalServices: [NUS_SERVICE, 'battery_service'] }) } catch (e) {
      const err = e as Error // chooser cancelled (NotFoundError) vs. permission/policy failure
      this.setStatus({ state: err.name === 'NotFoundError' ? 'DISCONNECTED' : 'ERROR', detail: err.name === 'NotFoundError' ? 'Device selection cancelled' : `Bluetooth permission/selection failed: ${err.message}`, hardwareVerified: false, lastError: err.message })
      throw e
    }
    this.device = dev
    dev.addEventListener('gattserverdisconnected', this.onDrop)
    try { await this.openGatt() } catch (e) {
      const err = e as Error // a device was chosen but is not a usable RescueLink bridge (no UART service, GATT refused…)
      if (dev.gatt?.connected) dev.gatt.disconnect()
      this.setStatus({ state: 'ERROR', detail: `Connection failed: ${err.message}`, hardwareVerified: false, lastError: err.message })
      throw e
    }
  }
  private async openGatt() {
    const dev = this.device!
    const server = await dev.gatt!.connect()
    const svc = await server.getPrimaryService(NUS_SERVICE)
    const tx = await svc.getCharacteristic(NUS_TX_NOTIFY)
    this.rx = await svc.getCharacteristic(NUS_RX_WRITE)
    await tx.startNotifications()
    tx.addEventListener('characteristicvaluechanged', this.onNotify)
    this.retry = 0
    this.setStatus({ state: 'CONNECTED', detail: `Connected to ${dev.name ?? 'bridge'} over BLE GATT`, hardwareVerified: true, deviceName: dev.name, deviceId: dev.id, lastError: undefined })
    void this.watchBattery(server)
  }
  /** Optional: many BLE devices publish their battery level. Absent service = no reading, never a made-up one. */
  private async watchBattery(server: BluetoothRemoteGATTServer) {
    try {
      const c = await (await server.getPrimaryService('battery_service')).getCharacteristic('battery_level')
      const take = (v?: DataView) => { if (v?.byteLength) this.setStatus({ deviceBattery: v.getUint8(0) }) }
      take(await c.readValue())
      c.addEventListener('characteristicvaluechanged', () => take(c.value)); await c.startNotifications()
    } catch { /* this device does not report a battery */ }
  }
  private onNotify = (ev: Event) => {
    const v = (ev.target as BluetoothRemoteGATTCharacteristic).value
    if (!v) return
    for (const f of this.parser.feed(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))) this.emit(f)
  }
  private onDrop = () => {
    this.rx = null
    if (this.manual) return
    this.setStatus({ state: 'CONNECTING', detail: 'Link lost – reconnecting…', hardwareVerified: false })
    this.scheduleRetry()
  }
  private scheduleRetry() {
    if (this.retry >= 6) { this.setStatus({ state: 'DISCONNECTED', detail: 'Bridge unreachable after 6 reconnect attempts. Press Connect.', hardwareVerified: false }); return }
    const delay = Math.min(30_000, 1000 * 2 ** this.retry++)
    this.timer = setTimeout(async () => {
      try { await this.openGatt() } catch (e) { this.setStatus({ lastError: (e as Error).message }); this.scheduleRetry() }
    }, delay)
  }
  async disconnect() {
    this.manual = true
    if (this.timer) clearTimeout(this.timer)
    this.device?.removeEventListener('gattserverdisconnected', this.onDrop)
    if (this.device?.gatt?.connected) this.device.gatt.disconnect()
    this.rx = null
    this.setStatus({ state: this.bt ? 'DISCONNECTED' : 'UNSUPPORTED', detail: 'Disconnected', hardwareVerified: false, deviceBattery: undefined })
  }
  private txChain: Promise<unknown> = Promise.resolve()
  /** Writes are serialised: two concurrent frames must never interleave their 20-byte chunks on the characteristic. */
  send(frame: Uint8Array): Promise<SendResult> {
    const run = () => this.sendNow(frame)
    const p = this.txChain.then(run, run)
    this.txChain = p
    return p
  }
  private async sendNow(frame: Uint8Array): Promise<SendResult> {
    if (this.status.state !== 'CONNECTED' || !this.rx) return { ok: false, error: 'Bluetooth bridge not connected' }
    try {
      for (let i = 0; i < frame.length; i += CHUNK) {
        const c = frame.slice(i, i + CHUNK)
        if (this.rx.writeValueWithoutResponse) await this.rx.writeValueWithoutResponse(c)
        else await this.rx.writeValue(c)
      }
      this.countTx(frame.length)
      return { ok: true }
    } catch (e) { return { ok: false, error: (e as Error).message } }
  }
  getCapabilities(): TransportCapabilities {
    return {
      id: 'bluetooth', label: 'Bluetooth LE bridge', mtu: 4096, broadcast: true, providesSignalInfo: false, physicalRadio: true, driverImplemented: true,
      requirements: ['Chromium-based browser, secure context', 'RescueLink Bridge BLE peripheral exposing Nordic UART Service', 'User gesture to pick the device'],
    }
  }
}
