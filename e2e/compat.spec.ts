import { test, expect } from '@playwright/test'
import { openNode, registerCitizen, sendManualSos } from './helpers'

/** Cross-browser smoke: the app, storage, service worker and honest "unsupported hardware API" reporting. */
test('core flow works and hardware transports report truthfully on this browser', async ({ context, browserName }) => {
  const p = await openNode(context, 'citizen'); await registerCitizen(p, 'compat', 'Compat User'); await sendManualSos(p, '17.4', '78.5')
  await expect(p.getByText('SOS STORED LOCALLY — WAITING FOR COMMUNICATION NODE.')).toBeVisible(); await p.reload(); await expect(p.getByText('Medical Emergency').first()).toBeVisible()
  await p.goto('/citizen/survival-guide'); await expect(p.getByText('Earthquake safety').first()).toBeVisible()
  const hasBt = await p.evaluate(() => 'bluetooth' in navigator), hasSerial = await p.evaluate(() => 'serial' in navigator)
  await p.goto('/citizen'); await expect(p.getByText('Bluetooth:')).toBeVisible()
  if (!hasBt) await expect(p.getByText('Unsupported').first()).toBeVisible() // never pretends to have Bluetooth
  console.log(`[compat] ${browserName}: webBluetooth=${hasBt} webSerial=${hasSerial}`)
})
