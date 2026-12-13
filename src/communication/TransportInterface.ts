/** 'qr' is not a connected transport: it labels packets that were carried between devices as QR codes. */
export type TransportId = 'bluetooth' | 'lora' | 'local' | 'wifi' | 'mesh' | 'qr' | 'satellite'
export type TransportState = 'UNSUPPORTED' | 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'ERROR'

export interface TransportStatus {
  state: TransportState
  /** Human-readable explanation, always shown to the user. */
  detail: string
  /** true only when real, verified communication hardware answered (BLE GATT link up / LoRa bridge replied to AT+INFO). */
  hardwareVerified: boolean
  deviceName?: string
  deviceId?: string
  /** Last received signal strength in dBm, where the hardware reports it. */
  rssi?: number
  snr?: number
  lastError?: string
  lastActivity?: number
  /** Counted since the app started: real frames and bytes through this adapter. */
  rxFrames?: number
  rxBytes?: number
  txFrames?: number
  txBytes?: number
  /** Battery of the connected device, only if it reports the standard BLE Battery Service. */
  deviceBattery?: number
}
export interface TransportCapabilities {
  id: TransportId
  label: string
  /** Max bytes per write on this medium (frames are fragmented above this). */
  mtu: number
  broadcast: boolean
  /** true if a frame heard on this link must also be passed on over the same link (the sender may not reach every device). */
  multiHop?: boolean
  providesSignalInfo: boolean
  /** true if this adapter talks to physical radio hardware. The local-tab transport is false. */
  physicalRadio: boolean
  /** Whether the driver code is implemented (vs. only documented). */
  driverImplemented: boolean
  /** If set, only these message types are sent on this link (e.g. a paid satellite link carries emergencies only). */
  carries?: readonly string[]
  requirements: string[]
}
/** `deferred`: refused for a transient policy reason (e.g. duty cycle) — the message just waits, it is not a failed attempt. */
export interface SendResult { ok: boolean; error?: string; deferred?: boolean; retryAfterMs?: number }
export type ReceiveHandler = (data: Uint8Array, meta: { transport: TransportId; rssi?: number; snr?: number }) => void
export type Unsubscribe = () => void

export interface Transport {
  readonly id: TransportId
  initialize(): Promise<void>
  /** May open a browser permission chooser; must be called from a user gesture. */
  connect(options?: Record<string, unknown>): Promise<void>
  disconnect(): Promise<void>
  /** Hands a frame to the medium. ok=true means "accepted by the radio/bridge", NOT "delivered". */
  send(frame: Uint8Array): Promise<SendResult>
  receive(handler: ReceiveHandler): Unsubscribe
  getStatus(): TransportStatus
  getCapabilities(): TransportCapabilities
  onStatusChange(cb: (s: TransportStatus) => void): Unsubscribe
}

export abstract class BaseTransport implements Transport {
  abstract readonly id: TransportId
  protected status: TransportStatus = { state: 'DISCONNECTED', detail: 'Not initialised', hardwareVerified: false }
  private handlers = new Set<ReceiveHandler>()
  private listeners = new Set<(s: TransportStatus) => void>()
  abstract initialize(): Promise<void>
  abstract connect(options?: Record<string, unknown>): Promise<void>
  abstract disconnect(): Promise<void>
  abstract send(frame: Uint8Array): Promise<SendResult>
  abstract getCapabilities(): TransportCapabilities
  receive(h: ReceiveHandler) { this.handlers.add(h); return () => { this.handlers.delete(h) } }
  onStatusChange(cb: (s: TransportStatus) => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb) } }
  getStatus() { return this.status }
  protected setStatus(p: Partial<TransportStatus>) {
    this.status = { ...this.status, ...p }
    for (const l of this.listeners) l(this.status)
  }
  protected countTx(bytes: number) { this.setStatus({ lastActivity: Date.now(), txFrames: (this.status.txFrames ?? 0) + 1, txBytes: (this.status.txBytes ?? 0) + bytes }) }
  protected emit(data: Uint8Array, meta: { rssi?: number; snr?: number } = {}) {
    this.status = { ...this.status, rxFrames: (this.status.rxFrames ?? 0) + 1, rxBytes: (this.status.rxBytes ?? 0) + data.length, lastActivity: Date.now(), rssi: meta.rssi ?? this.status.rssi, snr: meta.snr ?? this.status.snr }
    for (const h of this.handlers) h(data, { transport: this.id, ...meta })
  }
}
