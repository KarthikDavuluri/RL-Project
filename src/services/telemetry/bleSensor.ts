/** Read-only link to ANY nearby Bluetooth LE device that publishes standard battery or heart-rate data. Only real readings are reported. */
export interface SensorReading { name: string; connected: boolean; battery?: number; heartRate?: number; updatedAt?: number; note?: string }

let reading: SensorReading | null = null
let device: BluetoothDevice | null = null
const listeners = new Set<() => void>()
const set = (p: Partial<SensorReading>) => { reading = { ...(reading ?? { name: 'Bluetooth device', connected: false }), ...p }; listeners.forEach((l) => l()) }
export const getSensor = () => reading
export function subscribeSensor(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }

/** Standard Heart Rate Measurement: flag bit 0 selects an 8 or 16 bit value. */
export const parseHeartRate = (v: DataView) => (v.getUint8(0) & 1 ? v.getUint16(1, true) : v.getUint8(1))

async function follow(server: BluetoothRemoteGATTServer, service: string, char: string, take: (v: DataView) => void) {
  const c = await (await server.getPrimaryService(service)).getCharacteristic(char)
  const on = () => { if (c.value?.byteLength) take(c.value) }
  c.addEventListener('characteristicvaluechanged', on)
  if (c.properties.read) take(await c.readValue())
  if (c.properties.notify) await c.startNotifications()
}

export async function connectSensor(bt: Bluetooth | undefined = navigator.bluetooth) {
  if (!bt) throw new Error('This browser has no Web Bluetooth (use Chrome or Edge on localhost or https)')
  const dev = await bt.requestDevice({ acceptAllDevices: true, optionalServices: ['battery_service', 'heart_rate'] })
  disconnectSensor(); device = dev
  reading = null; set({ name: dev.name ?? 'Unnamed device' })
  dev.addEventListener('gattserverdisconnected', () => { if (device === dev) set({ connected: false, note: 'Link lost' }) })
  const server = await dev.gatt!.connect()
  set({ connected: true })
  const found = await Promise.all([
    follow(server, 'battery_service', 'battery_level', (v) => set({ battery: v.getUint8(0), updatedAt: Date.now() })).then(() => true, () => false),
    follow(server, 'heart_rate', 'heart_rate_measurement', (v) => set({ heartRate: parseHeartRate(v), updatedAt: Date.now() })).then(() => true, () => false),
  ])
  if (!found.some(Boolean)) set({ note: 'Connected, but this device shares no battery or heart-rate data' })
}
export function disconnectSensor() {
  const d = device; device = null
  if (d?.gatt?.connected) d.gatt.disconnect()
  reading = null; listeners.forEach((l) => l())
}
