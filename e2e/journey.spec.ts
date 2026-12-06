import { test, expect } from '@playwright/test'
import { bootstrap, sendManualSos, trackExternalRequests, trackCspViolations } from './helpers'

test('full offline journey: citizen SOS → command receives, inspects, assigns → rescue accepts and completes', async ({ context }) => {
  const external = trackExternalRequests(context)
  const { command, citizen, rescue } = await bootstrap(context); const csp = trackCspViolations(command)

  // ---- go offline (no internet) and prove the installed app keeps working after a reload ----
  await citizen.evaluate(() => navigator.serviceWorker.ready); await command.evaluate(() => navigator.serviceWorker.ready)
  await context.setOffline(true)
  for (const p of [citizen, command, rescue]) { await p.reload(); await expect(p.getByText('Offline Mode:')).toBeVisible() }
  await expect(citizen.getByText('ACTIVE').first()).toBeVisible()

  // ---- Citizen: create and submit an SOS (manual location, as GPS is not granted here) ----
  await citizen.goto('/citizen'); await expect(citizen.getByText('Welcome, Asha Rao')).toBeVisible(); await expect(citizen.getByText(/Status: (DENIED|IDLE|ACQUIRING|UNAVAILABLE|TIMEOUT)/)).toBeVisible()
  await sendManualSos(citizen)
  await expect(citizen.getByText('Medical Emergency').first()).toBeVisible(); await expect(citizen.getByText('HIGH').first()).toBeVisible() // rule H6: citizen rated High; no life-threatening keyword in the injury text
  // persistence: reload offline, the alert is still there
  await citizen.reload(); await expect(citizen.getByText('Medical Emergency').first()).toBeVisible(); await expect(citizen.getByText(/17\.3850, 78\.4867/)).toBeVisible()
  // delivery status is evidence-based: it only reaches "Received by Command Center" after the command center's signed ACK arrives
  await expect(citizen.getByText('Received by Command Center').first()).toBeVisible({ timeout: 30_000 })

  // ---- Command center: the SOS arrived over the mesh channel; inspect it ----
  await command.goto('/command/incidents'); await expect(command.getByText('Asha Rao').first()).toBeVisible({ timeout: 30_000 }); await command.getByText('Asha Rao').first().click()
  const panel = command.getByRole('button', { name: 'Assign' }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')
  await expect(command.getByText('Authenticated')).toBeVisible(); await expect(command.getByText(/Rules: /)).toBeVisible(); void panel
  await command.getByLabel('Team to assign').selectOption({ label: 'Alpha Rescue (available)' }); await command.getByRole('button', { name: 'Assign' }).click(); await expect(command.getByText('Team assigned')).toBeVisible()
  await expect(citizen.getByText('Rescue Assigned').first()).toBeVisible({ timeout: 30_000 }) // command → citizen STATUS_UPDATE, signed by the command certificate

  // ---- Rescue team: receive, accept, work through every stage, complete ----
  await rescue.goto('/rescue/requests'); await expect(rescue.getByText('Asha Rao').first()).toBeVisible({ timeout: 30_000 }); await rescue.getByRole('button', { name: 'Accept' }).click(); await expect(rescue.getByRole('button', { name: 'Accept' })).toHaveCount(0) // wait for the local write before navigating
  await rescue.goto('/rescue/assignments'); await expect(rescue.getByText('Asha Rao').first()).toBeVisible()
  for (const label of ['Team En Route', 'Team Reached Location', 'Rescue In Progress', 'Victim Rescued', 'Mission Completed']) {
    await rescue.getByRole('button', { name: `Update: ${label}` }).click()
    if (label === 'Mission Completed') await rescue.getByLabel('People rescued').fill('2')
    await rescue.getByRole('button', { name: 'Save and send to command' }).click(); await expect(rescue.getByRole('button', { name: `Update: ${label}` })).toHaveCount(0)
  }
  await expect(rescue.getByText('Mission Completed').first()).toBeVisible()

  // ---- Command monitors progress & acknowledgements; citizen sees resolution ----
  await command.goto('/command/incidents'); await command.getByText('Asha Rao').first().click()
  await expect(command.locator('tbody').getByText('Resolved').first()).toBeVisible({ timeout: 30_000 }); await expect(command.getByText(/mission completed|victim rescued/i).first()).toBeVisible()
  await command.goto('/command/network'); await expect(command.getByText('Message delivery history (outgoing)')).toBeVisible(); await expect(command.getByText(/✓ (received|acknowledged)/i).first()).toBeVisible()
  await citizen.goto('/citizen/my-alerts'); await expect(citizen.getByText('Resolved').first()).toBeVisible({ timeout: 30_000 })

  // ---- the whole journey made zero requests off this origin and violated no CSP ----
  expect(external, `external requests: ${external.join(', ')}`).toEqual([]); expect(csp).toEqual([])
})
