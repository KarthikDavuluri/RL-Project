// @vitest-environment node
import { createServer, request, type Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createRelay, isLocalOrigin, newPairingToken, parseRange, setupPage, MAX_BODY } from '../../server/relay.mjs'

const TOKEN = 'ABCDEFGH2345'
let dir: string, server: Server, base: string, handler: ReturnType<typeof createRelay>
const streams: AbortController[] = []

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'rl-relay-'))
  mkdirSync(path.join(dir, 'dist')); mkdirSync(path.join(dir, 'maps'))
  writeFileSync(path.join(dir, 'dist', 'index.html'), `<meta http-equiv="Content-Security-Policy" content="connect-src 'self'; x">app`)
  writeFileSync(path.join(dir, 'secret.key'), 'TOP-SECRET')
  writeFileSync(path.join(dir, 'maps', 'city.pmtiles'), '0123456789')
  handler = createRelay({ distDir: path.join(dir, 'dist'), mapsDir: path.join(dir, 'maps'), token: TOKEN, caPem: 'PUBLIC-CERT', caDer: new Uint8Array([48, 1]), caFingerprint: 'AA:BB', qrSvg: '<svg id="qr"></svg>', pairingUrl: `https://10.0.0.2:8443/#pair=${TOKEN}`, port: 8443, standby: ['https://192.168.1.9:8443', 'https://evil.example'] })
  server = createServer(handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  streams.splice(0).forEach((c) => c.abort()); handler.close(); server.closeAllConnections()
  await new Promise<void>((r) => server.close(() => r())); rmSync(dir, { recursive: true, force: true })
})

async function join(id: string, token = TOKEN) {
  const c = new AbortController(); streams.push(c)
  const res = await fetch(`${base}/relay/events?id=${id}&token=${token}`, { signal: c.signal })
  let text = ''
  const reader = res.body!.getReader()
  void (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return; text += new TextDecoder().decode(value) } })().catch(() => undefined)
  return { status: res.status, text: () => text }
}
const send = (id: string, body: string, token = TOKEN) => fetch(`${base}/relay/send?id=${id}&token=${token}`, { method: 'POST', body })
const settle = () => new Promise((r) => setTimeout(r, 60))

describe('relay pairing', () => {
  it('refuses to join or broadcast without the pairing code', async () => {
    const paired = await join('paired01'); await settle()
    expect((await fetch(`${base}/relay/events?id=intruder`)).status).toBe(401)
    expect((await fetch(`${base}/relay/events?id=intruder&token=WRONGWRONG`)).status).toBe(401)
    expect((await send('intruder', 'QUJD', 'WRONGWRONG')).status).toBe(401)
    expect((await fetch(`${base}/relay/send?id=intruder`, { method: 'POST', body: 'QUJD' })).status).toBe(401)
    await settle()
    expect(paired.text()).not.toContain('QUJD'); expect(handler.clientCount()).toBe(1)
  })
  it('passes frames between paired devices only, and a sender must have joined', async () => {
    const a = await join('device0a'), b = await join('device0b'); await settle()
    expect((await send('neverjoined', 'QUJD')).status).toBe(409)
    expect(await (await send('device0a', 'QUJD')).json()).toEqual({ delivered: 1 })
    await settle()
    expect(b.text()).toContain('event: frame\ndata: QUJD'); expect(a.text()).not.toContain('data: QUJD')
    expect((await send('device0a', '<script>')).status).toBe(400)
  })
  it('drops oversized bodies without dying', async () => {
    await join('device0a'); await settle()
    await send('device0a', 'A'.repeat(MAX_BODY + 10)).catch(() => undefined)
    expect((await fetch(`${base}/relay/info`)).status).toBe(200)
  })
  it('slows down guessing', async () => {
    for (let i = 0; i < 20; i++) await send('guesser1', 'QUJD', `WRONG${i}XXXX`)
    expect((await send('guesser1', 'QUJD', 'WRONGAGAIN')).status).toBe(429)
    expect((await fetch(`${base}/relay/info?token=${TOKEN}`)).status).toBe(429)
  })
  it('tells a device whether its code is right without revealing the code', async () => {
    expect(await (await fetch(`${base}/relay/info`)).json()).toEqual({ rescuelink: true, devices: 0, pairingRequired: true })
    expect((await (await fetch(`${base}/relay/info?token=${TOKEN}`)).json()).paired).toBe(true)
    expect((await (await fetch(`${base}/relay/info?token=nopenope`)).json()).paired).toBe(false)
  })
  it('refuses web pages from the public internet', async () => {
    expect((await fetch(`${base}/relay/info`, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    const ok = await fetch(`${base}/relay/info`, { headers: { origin: 'https://192.168.1.9:8443' } })
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://192.168.1.9:8443')
    expect(isLocalOrigin('https://laptop.local:8443')).toBe(true); expect(isLocalOrigin('https://8.8.8.8')).toBe(false); expect(isLocalOrigin('null')).toBe(false)
  })
  it('generates unambiguous random codes', () => {
    const a = newPairingToken(), b = newPairingToken()
    expect(a).toMatch(/^[A-HJ-NP-Z2-9]{12}$/); expect(a).not.toBe(b)
  })
})

describe('relay files', () => {
  it('shows the QR code and pairing code only to the relay computer', async () => {
    const local = await (await fetch(`${base}/setup`)).text()
    expect(local).toContain(TOKEN); expect(local).toContain('<svg id="qr">'); expect(local).toContain('/rootca.pem')
    const remote = setupPage({ local: false, token: TOKEN, pairingUrl: 'x', qrSvg: '<svg id="qr"></svg>', caFingerprint: 'AA', urls: { port: 8443 } })
    expect(remote).not.toContain(TOKEN); expect(remote).not.toContain('id="qr"'); expect(remote).toMatch(/Android/); expect(remote).toMatch(/iPhone/)
  })
  it('hands out the public certificate and never a key file', async () => {
    expect(await (await fetch(`${base}/rootca.pem`)).text()).toBe('PUBLIC-CERT')
    expect((await fetch(`${base}/rootca.cer`)).headers.get('content-disposition')).toContain('.cer')
    const status = (p: string) => new Promise<string>((resolve) => request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: p }, (res) => { let b = ''; res.on('data', (c) => { b += c }); res.on('end', () => resolve(`${res.statusCode} ${b}`)) }).end())
    for (const p of ['/../secret.key', '/%2e%2e/secret.key', '/..%2fsecret.key', '/maps/..%2fsecret.key']) expect(await status(p)).not.toContain('TOP-SECRET')
  })
  it('survives malformed requests', async () => {
    expect((await fetch(`${base}/%E0%A4%A`)).status).toBe(400)
    expect((await fetch(`${base}/maps/%E0%A4%A`)).status).toBe(400)
    expect((await fetch(`${base}/relay/info`)).status).toBe(200)
  })
  it('lets the page reach a local standby relay only', async () => {
    const html = await (await fetch(`${base}/`)).text()
    expect(html).toContain("connect-src 'self' https://*.local:* https://192.168.1.9:8443;"); expect(html).not.toContain('evil.example')
  })
  it('lists map packs and serves byte ranges', async () => {
    expect(await (await fetch(`${base}/maps/index.json`)).json()).toEqual({ packs: [{ name: 'city.pmtiles', size: 10 }] })
    const part = await fetch(`${base}/maps/city.pmtiles`, { headers: { range: 'bytes=2-5' } })
    expect(part.status).toBe(206); expect(part.headers.get('content-range')).toBe('bytes 2-5/10'); expect(await part.text()).toBe('2345')
    expect(await (await fetch(`${base}/maps/city.pmtiles`)).text()).toBe('0123456789')
    expect((await fetch(`${base}/maps/city.pmtiles`, { headers: { range: 'bytes=50-60' } })).status).toBe(416)
    expect((await fetch(`${base}/maps/missing.pmtiles`)).status).toBe(404)
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 }); expect(parseRange('bytes=a-b', 10)).toBe('bad'); expect(parseRange(undefined, 10)).toBeNull()
  })
})
