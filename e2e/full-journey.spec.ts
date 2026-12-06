import { test, expect } from '@playwright/test'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signOut, bootstrap, openNode, registerCitizen, loginAs, sendManualSos, runMission, PW } from './helpers'

test.use({ permissions: ['geolocation'], geolocation: { latitude: 17.39, longitude: 78.49, accuracy: 12 } })

test('citizen journey: register, sign out/in, GPS SOS, alerts, survival guide, offline maps and shelters', async ({ context }) => {
  const p = await openNode(context, 'citizen'); await registerCitizen(p, 'meera', 'Meera S'); await signOut(p); await p.goto('/login'); await loginAs(p, 'meera'); await p.waitForURL('**/citizen')
  await expect(p.getByText('17.39000, 78.49000')).toBeVisible({ timeout: 20_000 }) // GPS fix shown on the dashboard
  await p.getByRole('button', { name: 'Emergency SOS' }).click(); await expect(p.getByText('Your location found')).toBeVisible(); await p.getByRole('button', { name: 'Send SOS' }).click(); await p.waitForURL('**/citizen/my-alerts')
  await expect(p.getByText(/17\.3900, 78\.4900/)).toBeVisible(); await expect(p.getByText('Medical Emergency').first()).toBeVisible(); await expect(p.getByRole('list', { name: 'Delivery status' })).toHaveCount(0) // the timeline panel was removed from My alerts on request
  await p.goto('/citizen/survival-guide'); await expect(p.getByText('Earthquake safety').first()).toBeVisible(); await p.getByRole('button', { name: 'Flood safety' }).click(); await expect(p.getByText(/Move immediately to higher ground/)).toBeVisible()
  await p.goto('/citizen/sos'); await expect(p.getByText('What to do while you wait')).toBeVisible()
  await p.goto('/settings'); await p.getByRole('button', { name: 'Load bundled SAMPLE data' }).click(); await expect(p.getByText(/Loaded bundled SAMPLE dataset/)).toBeVisible()
  await p.goto('/citizen/map'); await expect(p.getByLabel('Offline map')).toBeVisible(); await p.goto('/citizen/shelters'); await expect(p.getByText('SAMPLE Shelter A (School Hall)')).toBeVisible(); await expect(p.getByText('SAMPLE General Hospital')).toBeVisible()
})

test('rescue + command journey: location updates, assignment, completion, monitoring, reports, encrypted backup and recovery', async ({ context }) => {
  test.setTimeout(240_000)
  const { command, citizen, rescue } = await bootstrap(context); await rescue.goto('/rescue'); await expect(rescue.getByText(/17\.39000, 78\.49000/)).toBeVisible({ timeout: 20_000 })
  await command.goto('/command/teams'); await expect(command.getByText(/Last position 17\.39\d+, 78\.49\d+/)).toBeVisible({ timeout: 75_000 }) // rescue location update (re-announced every 30 s) travelled over the mesh channel
  await sendManualSos(citizen); await expect(citizen.getByText('Received by Command Center').first()).toBeVisible({ timeout: 30_000 }); await runMission(command, citizen, rescue, 'Asha Rao')
  await command.goto('/command/network'); await expect(command.getByText('Communication topology (live)')).toBeVisible(); await expect(command.getByText('Message delivery history (outgoing)')).toBeVisible(); await expect(command.getByText(/Known nodes \([2-9]\)/)).toBeVisible()
  await command.goto('/command/reports'); await expect(command.getByText('Completed missions')).toBeVisible(); await expect(command.getByText('Asha Rao').or(command.getByText(/Alpha Rescue —/)).first()).toBeVisible()
  // ---- backup & recovery ----
  await command.goto('/settings'); await command.getByLabel('Backup passphrase').fill('a-long-backup-passphrase'); const dl = command.waitForEvent('download'); await command.getByRole('button', { name: 'Export encrypted backup' }).click(); const file = join(mkdtempSync(join(tmpdir(), 'rl-bk-')), 'backup.json'); await (await dl).saveAs(file); expect(existsSync(file)).toBe(true)
  command.on('dialog', (d) => void d.accept()); await command.getByLabel(/Your password/).fill(PW); await command.locator('input[type=file][accept="application/json,.json"]').setInputFiles(file); await expect(command.getByText(/Restored \d+ records/)).toBeVisible({ timeout: 20_000 })
  await command.goto('/command/incidents'); await expect(command.getByText('Asha Rao').first()).toBeVisible() // data intact after restore
})
