import { test, expect, chromium } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrap, openNode, registerCitizen, registerAdmin, loginAs, sendManualSos, PW } from './helpers'

test('reloading while offline keeps the session, data and the app shell', async ({ context }) => {
  const p = await openNode(context, 'citizen'); await registerCitizen(p, 'ravi', 'Ravi K'); await p.evaluate(() => navigator.serviceWorker.ready)
  await context.setOffline(true); await sendManualSos(p, '17.4', '78.5'); await p.reload(); await expect(p.getByText('Medical Emergency').first()).toBeVisible()
  await expect(p.getByText('SOS STORED LOCALLY — WAITING FOR COMMUNICATION NODE.')).toBeVisible() // honest: no node acknowledged it
  await p.goto('/citizen/shelters'); await expect(p.getByText('Shelters & hospitals')).toBeVisible()
})

test('browser restart: accounts, SOS and queue survive closing the browser entirely', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rl-profile-'))
  let ctx = await chromium.launchPersistentContext(dir, { baseURL: 'http://localhost:4173' })
  let p = await ctx.newPage(); await p.goto('/login?node=citizen'); await registerCitizen(p, 'mina', 'Mina D'); await sendManualSos(p, '12.9', '77.6', 'sprained ankle')
  await expect(p.getByText('Medical Emergency').first()).toBeVisible(); await ctx.close()
  ctx = await chromium.launchPersistentContext(dir, { baseURL: 'http://localhost:4173' }); p = await ctx.newPage(); await p.goto('/citizen/my-alerts?node=citizen')
  if (await p.getByRole('button', { name: 'Sign in' }).isVisible().catch(() => false)) await loginAs(p, 'mina')
  await p.goto('/citizen/my-alerts'); await expect(p.getByText('Medical Emergency').first()).toBeVisible(); await expect(p.getByText(/12\.9000, 77\.6000/)).toBeVisible()
  const queued = await p.evaluate(async () => new Promise<number>((res, rej) => { const r = indexedDB.open('rescuelink-citizen'); r.onsuccess = () => { const t = r.result.transaction('messageQueue').objectStore('messageQueue').count(); t.onsuccess = () => res(t.result) }; r.onerror = () => rej(r.error) }))
  expect(queued).toBeGreaterThan(0); await ctx.close()
})

test('multiple tabs of the same device share one live database', async ({ context }) => {
  const a = await openNode(context, 'citizen'); await registerCitizen(a, 'tab', 'Tab User'); const b = await openNode(context, 'citizen', '/citizen/my-alerts'); await expect(b.getByText('You have not created any SOS alerts.')).toBeVisible()
  await sendManualSos(a); await expect(b.getByText('Medical Emergency').first()).toBeVisible() // appears in the other tab without reload (Dexie liveQuery)
})

test('network partition: SOS stays stored locally, then completes when the link returns', async ({ context }) => {
  const { citizen, command } = await bootstrap(context)
  await citizen.goto('/settings'); const toggle = citizen.getByLabel(/Enable same-device "local tabs" channel/); await toggle.uncheck(); await expect(citizen.getByText('Local tabs:')).toHaveCount(0) // wait until the channel is really closed (status chip gone)
  await citizen.goto('/citizen'); await sendManualSos(citizen)
  await expect(citizen.getByText('SOS STORED LOCALLY — WAITING FOR COMMUNICATION NODE.')).toBeVisible(); await expect(citizen.getByText('Received by Command Center')).toHaveCount(0)
  await command.goto('/command/incidents'); await expect(command.getByText('Asha Rao')).toHaveCount(0) // nothing leaked around the partition
  await citizen.goto('/settings'); await toggle.check(); await expect(citizen.getByText('Local tabs:')).toBeVisible(); await citizen.goto('/citizen/my-alerts')
  await expect(citizen.getByText('Received by Command Center').first()).toBeVisible({ timeout: 45_000 })
  await command.goto('/command/incidents'); await expect(command.getByText('Asha Rao').first()).toBeVisible()
})

test('GPS: when the device provides a position it is captured and shown with accuracy', async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 17.4399, longitude: 78.4983, accuracy: 15 }, baseURL: 'http://localhost:4173' })
  const p = await openNode(ctx, 'citizen'); await registerCitizen(p, 'geo', 'Geo User'); await expect(p.getByText('17.43990, 78.49830')).toBeVisible({ timeout: 20_000 })
  await p.getByRole('button', { name: 'Emergency SOS' }).click(); await expect(p.getByText('Your location found')).toBeVisible(); await expect(p.getByText('±15 m').first()).toBeVisible()
  await p.getByRole('button', { name: 'Send SOS' }).click(); await p.waitForURL('**/citizen/my-alerts'); await expect(p.getByText(/17\.4399, 78\.4983/)).toBeVisible(); await ctx.close()
})
void registerAdmin; void PW
