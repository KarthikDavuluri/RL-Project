import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import https from 'node:https'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
// @ts-expect-error plain .mjs server modules
import { createRelay } from '../server/relay.mjs'
// @ts-expect-error plain .mjs server modules
import { ensureCerts } from '../server/certs.mjs'

/**
 * REAL multi-hop proof with three separate browsers (separate storage) and the real HTTPS relay:
 *    A (citizen)  <-- WebRTC -->  B (relay phone)  <-- WebRTC -->  C (command center)
 * A and C are NOT allowed to introduce themselves to each other, and no message frame may travel through the relay
 * (only the introductions). So an SOS from A can reach C only by hopping through B over the direct device links.
 */
const TOKEN = 'MESHPROOF2026'
let server: https.Server, base = ''
const blocked = { data: 0, intro: 0 }

test.beforeAll(async () => {
  const certs = ensureCerts(mkdtempSync(path.join(tmpdir(), 'rl-mesh-')), { ips: ['127.0.0.1'], name: 'meshtest.local' })
  const handler = createRelay({ distDir: path.join(process.cwd(), 'dist'), token: TOKEN, caPem: certs.caPem, caDer: certs.caDer, caFingerprint: certs.caFingerprint, port: 0, selfAddresses: ['127.0.0.1'] })
  server = https.createServer({ key: certs.key, cert: certs.cert }, handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `https://localhost:${(server.address() as AddressInfo).port}`
})
test.afterAll(async () => { server?.closeAllConnections?.(); await new Promise((r) => server?.close(r)) })

const isSignal = (b: Buffer) => b.length > 2 && b[0] === 0x52 && b[1] === 0x53
const idOf: Record<string, string> = {}

/** The only traffic that may pass the relay is an introduction, and A and C may only be introduced to B. */
async function restrict(ctx: BrowserContext, who: 'A' | 'B' | 'C') {
  await ctx.route('**/relay/send**', async (route) => {
    const raw = Buffer.from(route.request().postData() ?? '', 'base64')
    if (!isSignal(raw)) { blocked.data++; return route.fulfill({ status: 200, contentType: 'application/json', body: '{"delivered":0}' }) }
    const s = JSON.parse(raw.subarray(2).toString('utf8')) as { from: string; to?: string }
    if (who === 'B') idOf.B = s.from // always the newest id: a device that reloads gets a new one
    if (who !== 'B' && s.to && s.to !== idOf.B) { blocked.intro++; return route.fulfill({ status: 200, contentType: 'application/json', body: '{"delivered":1}' }) }
    return route.continue()
  })
}

async function openDevice(browserCtx: () => Promise<BrowserContext>, who: 'A' | 'B' | 'C', portal: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browserCtx(); await restrict(ctx, who)
  const page = await ctx.newPage()
  await page.goto(`${base}${portal}#pair=${TOKEN}`)
  return { ctx, page }
}
const direct = (p: Page, n: number) => expect(p.getByText(new RegExp(`Direct link:\\s*${n} device`))).toBeVisible({ timeout: 90_000 })

test('an SOS from A reaches C only by hopping through B (no relay data path, no A-C link)', async ({ browser }) => {
  const mk = () => browser.newContext({ ignoreHTTPSErrors: true })
  const B = await openDevice(mk, 'B', '/citizen')       // joins first, so A and C can only be introduced to it
  await expect.poll(() => idOf.B, { timeout: 30_000 }).toBeTruthy()
  const A = await openDevice(mk, 'A', '/citizen')
  const C = await openDevice(mk, 'C', '/command/incidents')

  // topology: A-B and B-C are linked; A-C are not
  await direct(A.page, 1); await direct(C.page, 1); await direct(B.page, 2)
  expect(blocked.intro, 'the A-C introduction was refused at least once').toBeGreaterThan(0)

  // A sends an SOS. It has no neighbour except B, and the relay carries no message frames.
  await A.page.getByRole('link', { name: 'Home', exact: true }).click()
  await A.page.getByRole('button', { name: 'Emergency SOS' }).click(); await A.page.getByRole('button', { name: 'Manual' }).click()
  await A.page.getByLabel('Latitude').fill('17.385'); await A.page.getByLabel('Longitude').fill('78.4867')
  await A.page.getByRole('button', { name: 'Send SOS' }).click(); await A.page.waitForURL('**/citizen/my-alerts')

  // C (command center) shows it: the packet hopped A -> B -> C
  await expect(C.page.getByText('Medical Emergency').first()).toBeVisible({ timeout: 60_000 })
  expect(blocked.data, 'frames were kept off the relay, so the only path was the direct links').toBeGreaterThan(0)

  // control: with B gone the same A and C cannot talk, which shows B really carried it
  await B.ctx.close()
  await A.page.getByRole('link', { name: 'Home', exact: true }).click()
  await A.page.getByRole('button', { name: 'Emergency SOS' }).click(); await A.page.getByRole('button', { name: 'Manual' }).click()
  await A.page.getByLabel('Latitude').fill('17.390'); await A.page.getByLabel('Longitude').fill('78.4900')
  await A.page.getByRole('button', { name: 'Send SOS' }).click(); await A.page.waitForURL('**/citizen/my-alerts')
  await C.page.waitForTimeout(8000)
  await C.page.reload()
  await expect(C.page.getByText('Medical Emergency')).toHaveCount(1)
  await A.ctx.close(); await C.ctx.close()
})
