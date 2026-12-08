// @vitest-environment node
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { X509Certificate, createPrivateKey } from 'node:crypto'
import { ensureCerts, isPrivateIPv4, localName, CA_FILE } from '../../server/certs.mjs'

describe('local root CA and server certificate (needs openssl)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rl-ca-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  it('issues a server certificate for localhost and the LAN address, signed by the local CA', () => {
    const c = ensureCerts(dir, { ips: ['192.168.4.7', '8.8.8.8'], name: 'laptop.local' })
    const ca = new X509Certificate(c.caPem), leaf = new X509Certificate(c.cert)
    expect(CA_FILE).toBe('RescueLink-Root-CA.pem'); expect(readFileSync(path.join(dir, CA_FILE))).toEqual(c.caPem)
    expect(ca.ca).toBe(true); expect(leaf.ca).toBe(false); expect(leaf.verify(ca.publicKey)).toBe(true)
    expect(leaf.checkHost('localhost')).toBeDefined(); expect(leaf.checkHost('laptop.local')).toBeDefined()
    expect(leaf.checkIP('192.168.4.7')).toBeDefined(); expect(leaf.checkIP('127.0.0.1')).toBeDefined()
    expect(leaf.checkIP('8.8.8.8')).toBeUndefined(); expect(c.skipped).toEqual(['8.8.8.8'])
    expect(leaf.checkPrivateKey(createPrivateKey(c.key))).toBe(true)
    expect(statSync(path.join(dir, 'RescueLink-Root-CA.key')).mode & 0o077).toBe(0)
  })
  it('keeps the CA when the address changes, so phones stay set up', () => {
    const a = ensureCerts(dir, { ips: ['192.168.4.7'], name: 'laptop.local' }), b = ensureCerts(dir, { ips: ['10.1.2.3'], name: 'laptop.local' })
    expect(b.caFingerprint).toBe(a.caFingerprint); expect(new X509Certificate(b.cert).checkIP('10.1.2.3')).toBeDefined()
  })
  it('recognises private addresses only', () => {
    for (const ip of ['10.0.0.1', '172.20.1.1', '192.168.0.5', '169.254.2.2']) expect(isPrivateIPv4(ip), ip).toBe(true)
    for (const ip of ['8.8.8.8', '172.32.0.1', '193.168.0.1', 'localhost']) expect(isPrivateIPv4(ip), ip).toBe(false)
    expect(localName("Karthik's MacBook.local")).toMatch(/^[A-Za-z0-9-]+\.local$/)
  })
})
