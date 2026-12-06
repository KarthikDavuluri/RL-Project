import { seal, verify, open, deriveKeysForTest, generateNetworkKeyBytes, toProvisioningCode, parseProvisioningCode } from '@/communication/MessageEncryption'
import type { WireMessage } from '@/communication/schema'
const m: WireMessage = { v: 1, messageId: 'm-12345678', emergencyId: 'EMG-1', sourceNodeId: 'a', destinationNodeId: 'command-center', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 1, longitude: 2, severity: 'CRITICAL', payload: { name: 'Secret Name' }, ttl: 5, hopCount: 0, acknowledged: false, route: ['a'], mac: '' }
describe('message security', () => {
  it('encrypts payload, authenticates, and decrypts', async () => {
    const k = await deriveKeysForTest(generateNetworkKeyBytes()); const s = await seal(m, k)
    expect(JSON.stringify(s)).not.toContain('Secret Name'); expect(await verify(s, k)).toBe('VERIFIED'); expect((await open(s, k)).payload).toEqual({ name: 'Secret Name' })
  })
  it('mutable routing fields can change in transit without breaking the MAC', async () => {
    const k = await deriveKeysForTest(generateNetworkKeyBytes()); const s = await seal(m, k)
    expect(await verify({ ...s, ttl: 2, hopCount: 3, route: ['a', 'r1', 'r2'] }, k)).toBe('VERIFIED')
  })
  it('detects tampering with header, ciphertext and MAC', async () => {
    const k = await deriveKeysForTest(generateNetworkKeyBytes()); const s = await seal(m, k)
    expect(await verify({ ...s, latitude: 9 }, k)).toBe('INVALID'); expect(await verify({ ...s, severity: 'LOW' }, k)).toBe('INVALID')
    expect(await verify({ ...s, enc: { ...s.enc!, ct: s.enc!.ct.slice(0, -4) + 'AAAA' } }, k)).toBe('INVALID'); expect(await verify({ ...s, mac: 'AAAA' }, k)).toBe('INVALID')
  })
  it('a different network key cannot verify', async () => {
    const a = await deriveKeysForTest(generateNetworkKeyBytes()), b = await deriveKeysForTest(generateNetworkKeyBytes())
    expect(await verify(await seal(m, a), b)).toBe('INVALID')
  })
  it('no key => UNSIGNED plaintext, flagged', async () => { const s = await seal(m, null); expect(await verify(s, null)).toBe('UNSIGNED') })
  it('provisioning code round-trips and rejects typos', async () => {
    const raw = generateNetworkKeyBytes(); const c = await toProvisioningCode(raw); expect(await parseProvisioningCode(c)).toEqual(raw)
    await expect(parseProvisioningCode(c.slice(0, 10) + (c[10] === 'A' ? 'B' : 'A') + c.slice(11))).rejects.toThrow()
  })
})
