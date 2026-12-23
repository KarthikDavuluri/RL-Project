import { test, expect } from '@playwright/test'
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
 * SOS by text message, in two real browsers with NO network path between them at all (relay blocked for both).
 * The citizen's SOS cannot go out by radio, so the app offers one SMS; the command center pastes the received text.
 * The phone's SMS app (and whether it goes by tower or satellite) cannot be driven from a test: we check the link it opens.
 */
const TOKEN = 'SMSPROOF2026'
let server: https.Server, base = ''
test.beforeAll(async () => {
  const certs = ensureCerts(mkdtempSync(path.join(tmpdir(), 'rl-sms-')), { ips: ['127.0.0.1'], name: 'smstest.local' })
  server = https.createServer({ key: certs.key, cert: certs.cert }, createRelay({ distDir: path.join(process.cwd(), 'dist'), token: TOKEN, caPem: certs.caPem, caDer: certs.caDer, caFingerprint: certs.caFingerprint, port: 0, selfAddresses: ['127.0.0.1'] }))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); base = `https://localhost:${(server.address() as AddressInfo).port}`
})
test.afterAll(async () => { server?.closeAllConnections?.(); await new Promise((r) => server?.close(r)) })

test('citizen with no network sends SOS as a text; command center imports it as an incident', async ({ browser }) => {
  const mk = async (portal: string) => { const ctx = await browser.newContext({ ignoreHTTPSErrors: true }); await ctx.route(/\/relay\/(events|send|sat)/, (r) => r.abort()); const page = await ctx.newPage(); await page.goto(`${base}${portal}#pair=${TOKEN}`); return { ctx, page } }
  const A = await mk('/citizen'), C = await mk('/command/incidents')

  await A.page.getByRole('link', { name: 'Home', exact: true }).click()
  await A.page.getByRole('button', { name: 'Emergency SOS' }).click(); await A.page.getByRole('button', { name: 'Manual' }).click()
  await A.page.getByLabel('Latitude').fill('17.385'); await A.page.getByLabel('Longitude').fill('78.4867')
  await A.page.getByRole('button', { name: 'Send SOS' }).click(); await A.page.waitForURL('**/citizen/my-alerts')

  await A.page.getByLabel('SOS text').first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]').screenshot({ path: 'docs/results/screen-citizen-sms-sos.png' })
  const text = (await A.page.getByLabel('SOS text').first().textContent())!.trim()
  expect(text).toMatch(/^SOS RL1\|EMG-/); expect(text.length).toBeLessThanOrEqual(160)
  const href = await A.page.getByRole('link', { name: /Send by SMS/ }).first().getAttribute('href')
  expect(href).toBe(`sms:?&body=${encodeURIComponent(text)}`)

  await expect(C.page.getByText('Medical Emergency')).toHaveCount(0) // nothing arrived by radio
  await C.page.getByLabel('SOS text messages').fill(`Message from +91 98765 43210:\n${text}`)
  await C.page.getByRole('button', { name: 'Import' }).click()
  await expect(C.page.getByText(/Imported 1 SOS/)).toBeVisible()
  await expect(C.page.getByText('Medical Emergency').first()).toBeVisible()
  await C.page.setViewportSize({ width: 1280, height: 900 }); await C.page.screenshot({ path: 'docs/results/screen-command-sms-import.png' })
  await A.ctx.close(); await C.ctx.close()
})
