import { test, expect, chromium } from '@playwright/test'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signOut, openNode, registerAdmin, initAuthority, registerTeam, registerCitizen, registerRescueDevice, provisionDevice, loginAs, sendManualSos, runMission, tilePng, tileXY, trackExternalRequests, PW } from './helpers'

test('clean machine: prepare online once → disconnect → restart → three portals → SOS → assign → complete, with NO network', async () => {
  test.setTimeout(150_000)
  const profile = mkdtempSync(join(tmpdir(), 'rl-clean-')); const tiles = mkdtempSync(join(tmpdir(), 'rl-tiles-')); const { x, y } = tileXY(17.385, 78.4867, 14)
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) { mkdirSync(join(tiles, '14', String(x + dx)), { recursive: true }); writeFileSync(join(tiles, '14', String(x + dx), `${y + dy}.png`), tilePng) }

  // ---------- PREPARATION (internet available, once) ----------
  let ctx = await chromium.launchPersistentContext(profile, { baseURL: 'http://localhost:4173' })
  const command = await openNode(ctx, 'command'); await registerAdmin(command, 'hqadmin', 'HQ Operator'); await initAuthority(command); await registerTeam(command, 'Alpha Rescue', 'alpha')
  await command.evaluate(() => navigator.serviceWorker.ready); await command.reload(); await command.waitForFunction(async () => { const names = await caches.keys(); let n = 0; for (const k of names) n += (await (await caches.open(k)).keys()).length; return n > 20 }, null, { timeout: 30_000 }) // app shell fully precached
  await command.goto('/settings'); await command.getByLabel('Package name').fill('Hyderabad core z14'); await command.locator('input[type=file][webkitdirectory]').setInputFiles(tiles); await expect(command.getByText(/Imported 25 tiles/)).toBeVisible({ timeout: 20_000 })
  await command.getByRole('button', { name: 'Load bundled SAMPLE data' }).click(); await expect(command.getByText(/Loaded bundled SAMPLE dataset/)).toBeVisible()
  const citizen = await openNode(ctx, 'citizen'); await registerCitizen(citizen, 'asha', 'Asha Rao'); const rescue = await openNode(ctx, 'rescue'); await registerRescueDevice(rescue, 'alphatab', 'Alpha Tablet', 'Alpha Rescue')
  await provisionDevice(command, citizen, 'CITIZEN', 'Asha phone'); await provisionDevice(command, rescue, 'RESCUE_TEAM', 'Alpha tablet', 'Alpha Rescue')
  await citizen.goto('/settings'); await citizen.getByRole('button', { name: 'Load bundled SAMPLE data' }).click(); await expect(citizen.getByText(/Loaded bundled SAMPLE dataset/)).toBeVisible()
  await ctx.close() // application fully closed

  // ---------- DISCONNECTED RESTART: a brand-new browser process with the network OFF ----------
  ctx = await chromium.launchPersistentContext(profile, { baseURL: 'http://localhost:4173', offline: true })
  const external = trackExternalRequests(ctx)
  const c2 = await openNode(ctx, 'command', '/login'); const z2 = await openNode(ctx, 'citizen', '/login'); const r2 = await openNode(ctx, 'rescue', '/login');
  for (const [p, user, portal] of [[c2, 'hqadmin', 'command'], [z2, 'asha', 'citizen'], [r2, 'alphatab', 'rescue']] as const) { // explicit login to all three portals
      if (!/\/login/.test(p.url())) { await signOut(p); await p.goto('/login') }
    await loginAs(p, user, PW, portal === 'command' ? 'COMMAND_CENTER' : portal === 'rescue' ? 'RESCUE_TEAM' : 'CITIZEN')
    await p.waitForURL(`**/${portal}`)
    await expect(p.getByText('Offline Mode:')).toBeVisible()
  }
  await c2.goto('/command/map'); await expect(c2.getByText(/Offline tile coverage in view \(z14\): [1-9]\d*%/)).toBeVisible({ timeout: 20_000 }) // imported tiles render from local storage
  await z2.goto('/citizen/shelters'); await expect(z2.getByText('SAMPLE Shelter A (School Hall)')).toBeVisible()
  await z2.goto('/citizen'); await sendManualSos(z2); await expect(z2.getByText('Received by Command Center').first()).toBeVisible({ timeout: 40_000 })
  await runMission(c2, z2, r2, 'Asha Rao')
  expect(external, `off-origin requests: ${external.join(', ')}`).toEqual([]); void PW
  await ctx.close()
})
