import { describe, it, expect } from 'vitest'
import { connectSensor, disconnectSensor, getSensor, parseHeartRate } from '@/services/telemetry/bleSensor'

const view = (...b: number[]) => new DataView(new Uint8Array(b).buffer)
const fake = (services: Record<string, DataView>) => {
  const server = { getPrimaryService: async (s: string) => { if (!services[s]) throw new Error('no service'); return { getCharacteristic: async () => ({ properties: { read: true, notify: false }, value: services[s], readValue: async () => services[s], addEventListener: () => undefined }) } } }
  return { requestDevice: async () => ({ name: 'Band', addEventListener: () => undefined, gatt: { connected: false, connect: async () => server, disconnect: () => undefined } }) } as unknown as Bluetooth
}
describe('Bluetooth telemetry', () => {
  it('reports only what the device actually shares', async () => {
    await connectSensor(fake({ battery_service: view(73) }))
    expect(getSensor()).toMatchObject({ name: 'Band', connected: true, battery: 73 }); expect(getSensor()!.heartRate).toBeUndefined()
    await connectSensor(fake({})); expect(getSensor()!.battery).toBeUndefined(); expect(getSensor()!.note).toMatch(/no battery/)
    disconnectSensor(); expect(getSensor()).toBeNull()
  })
  it('decodes 8 and 16 bit heart-rate values', () => { expect(parseHeartRate(view(0, 82))).toBe(82); expect(parseHeartRate(view(1, 44, 1))).toBe(300) })
})
