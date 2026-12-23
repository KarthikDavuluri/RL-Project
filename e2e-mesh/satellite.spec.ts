import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import https from 'node:https'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
// @ts-expect-error plain .mjs server modules
import { createRelay } from '../server/relay.mjs'
// @ts-expect-error plain .mjs server modules
import { ensureCerts } from '../server/certs.mjs'

/**
 * Full satellite path in three separate browsers, using the SATELLITE SIMULATOR (no real satellite):
 *    A (citizen phone)  --local Wi-Fi-->  G (rescue base laptop + satellite modem)  ==satellite==>  C (control room)
 * C is cut off from the local network completely (no relay, no direct links). The only way an SOS can reach it is
 * the satellite path through G. Control step: while G's satellite is off, nothing reaches C.
 */
const TOKEN = 'SATPROOF2026'
let server: https.Server, base = ''
const satSessions: { who: string; bytes: number; at: number; got: number }[] = []

test.beforeAll(async () => {
  const certs = ensureCerts(mkdtempSync(path.join(tmpdir(), 'rl-sat-')), { ips: ['127.0.0.1'], name: 'sattest.local' })
  const handler = createRelay({ distDir: path.join(process.cwd(), 'dist'), token: TOKEN, caPem: certs.caPem, caDer: certs.caDer, caFingerprint: certs.caFingerprint, port: 0, selfAddresses: ['127.0.0.1'] })
  server = https.createServer({ key: certs.key, cert: certs.cert }, handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `https://localhost:${(server.address() as AddressInfo).port}`
})
test.afterAll(async () => { server?.closeAllConnections?.(); await new Promise((r) => server?.close(r)) })

async function device(browserCtx: () => Promise<BrowserContext>, who: string, portal: string, offLan = false): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browserCtx()
  if (offLan) await ctx.route(/\/relay\/(events|send)/, (r) => r.abort()) // far away: no local network at all
  await ctx.route('**/relay/sat/session**', async (r) => {
    const b = r.request().postData() ?? ''; const res = await r.fetch(); const j = await res.json() as { mt: string | null }
    satSessions.push({ who, bytes: b ? Buffer.from(b, 'base64').length : 0, at: Date.now(), got: j.mt ? Buffer.from(j.mt, 'base64').length : 0 })
    await r.fulfill({ response: res, json: j })
  })
  const page = await ctx.newPage(); await page.goto(`${base}${portal}#pair=${TOKEN}`)
  return { ctx, page }
}
async function useSatellite(p: Page) {
  await p.getByRole('button', { name: 'Use satellite simulator' }).click()
  await expect(p.getByText('SIMULATED', { exact: true })).toBeVisible({ timeout: 20_000 })
}
async function sendSos(p: Page, lat: string, lng: string) {
  await p.getByRole('link', { name: 'Home', exact: true }).click()
  await p.getByRole('button', { name: 'Emergency SOS' }).click(); await p.getByRole('button', { name: 'Manual' }).click()
  await p.getByLabel('Latitude').fill(lat); await p.getByLabel('Longitude').fill(lng)
  await p.getByRole('button', { name: 'Send SOS' }).click(); await p.waitForURL('**/citizen/my-alerts')
}

test('an SOS reaches a control room that has NO local network, only through the satellite gateway', async ({ browser }) => {
  const mk = () => browser.newContext({ ignoreHTTPSErrors: true })
  const C = await device(mk, 'C', '/command/network', true)
  await useSatellite(C.page)
  await C.page.getByRole('link', { name: 'Incidents' }).first().click()

  const G = await device(mk, 'G', '/rescue')
  const A = await device(mk, 'A', '/citizen')
  await expect(A.page.getByText(/Wi-Fi link:\s*(device in reach|\d+ device)/i).first()).toBeVisible({ timeout: 60_000 })

  // control: G's satellite is OFF, so C cannot receive anything
  const t0 = Date.now()
  await sendSos(A.page, '17.385', '78.4867')
  await C.page.waitForTimeout(8000)
  await expect(C.page.getByText('Medical Emergency')).toHaveCount(0)

  // G turns its satellite gateway on: the SOS it is holding goes out by satellite
  await G.page.goto(`${base}/settings`)
  const tSat = Date.now()
  await useSatellite(G.page)
  await expect(C.page.getByText('Medical Emergency').first()).toBeVisible({ timeout: 60_000 })
  const tDelivered = Date.now()
  await C.page.setViewportSize({ width: 1280, height: 800 }); await C.page.screenshot({ path: 'docs/results/screen-control-room.png' })
  await G.page.locator('#satellite').scrollIntoViewIfNeeded(); await G.page.locator('#satellite').screenshot({ path: 'docs/results/screen-gateway-satellite.png' })

  // and back: the control room verifies it; the acknowledgement travels back by satellite to the field gateway G
  const gotBefore = satSessions.filter((s) => s.who === 'G' && s.got > 0).length
  await C.page.getByText('Medical Emergency').first().click()
  await C.page.getByRole('button', { name: /Verify & acknowledge/ }).click()
  await expect.poll(() => satSessions.filter((s) => s.who === 'C' && s.bytes > 0).length, { timeout: 60_000 }).toBeGreaterThan(0)
  await expect.poll(() => satSessions.filter((s) => s.who === 'G' && s.got > 0).length, { timeout: 60_000 }).toBeGreaterThan(gotBefore)
  const tAcked = Date.now()
  const fromG = satSessions.filter((s) => s.who === 'G' && s.bytes > 0)
  expect(fromG.length, 'G sent satellite messages').toBeGreaterThan(0)
  expect(satSessions.filter((s) => s.who === 'A'), 'the citizen phone never used the satellite').toHaveLength(0)

  // results for the report graphs
  const out = path.join(process.cwd(), 'docs', 'results'); mkdirSync(out, { recursive: true })
  writeFileSync(path.join(out, 'e2e-satellite.json'), JSON.stringify({
    sosCreatedToSatelliteOnMs: tSat - t0, satelliteOnToControlRoomMs: tDelivered - tSat, controlRoomReplyToGatewayMs: tAcked - tDelivered,
    satelliteMessagesFromGateway: fromG.length, bytesFromGateway: fromG.reduce((n, s) => n + s.bytes, 0),
    satelliteMessagesFromControlRoom: satSessions.filter((s) => s.who === 'C' && s.bytes > 0).length,
    satelliteMessagesReceivedByGateway: satSessions.filter((s) => s.who === 'G' && s.got > 0).length,
    satelliteMessagesReceivedByControlRoom: satSessions.filter((s) => s.who === 'C' && s.got > 0).length,
    note: 'SIMULATED satellite network (server/satsim.mjs) in real Chromium browsers; not a real satellite link.',
  }, null, 2))
  await A.ctx.close(); await G.ctx.close(); await C.ctx.close()
})
