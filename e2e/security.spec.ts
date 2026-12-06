import { test, expect } from '@playwright/test'
import { signOut, bootstrap, openNode, registerAdmin, registerCitizen, loginAs, sendManualSos, trackCspViolations } from './helpers'

test('invalid credentials are rejected with a generic message; no session is created', async ({ context }) => {
  const p = await openNode(context, 'command'); await registerAdmin(p); await signOut(p); await p.goto('/login')
  await loginAs(p, 'hqadmin', 'wrong-Passw0rd', 'COMMAND_CENTER'); await expect(p.getByText('Invalid username or password')).toBeVisible(); await loginAs(p, 'nobody', 'x', 'COMMAND_CENTER'); await expect(p.getByText('Invalid username or password')).toBeVisible()
  await expect(p).toHaveURL(/\/login/)
})

test('unauthorised portal access: signed-out users go to login, citizens cannot open command or rescue portals', async ({ context }) => {
  const c = await openNode(context, 'citizen'); await registerCitizen(c, 'ann', 'Ann'); for (const path of ['/command', '/command/network', '/rescue', '/rescue/assignments']) { await c.goto(path); await expect(c).toHaveURL(/\/citizen$/) }
  await signOut(c); await c.goto('/citizen/sos'); await expect(c).toHaveURL(/\/login/); await c.goto('/command'); await expect(c).toHaveURL(/\/login/)
})

test('hostile text from the network is rendered inert everywhere (XSS) and the production CSP is never violated', async ({ context }) => {
  const { command, citizen } = await bootstrap(context); const csp = trackCspViolations(command)
  const payload = '<img src=x onerror="window.__xss=1">'
  await command.addInitScript(() => { (window as unknown as { __xss?: number }).__xss = undefined })
  await signOut(citizen); await citizen.goto('/login'); await registerCitizen(citizen, 'evil', payload) // hostile display name
  await citizen.goto('/settings'); // same provisioned device, hostile display name: the packet is authentic — the TEXT must still be inert
  await citizen.goto('/citizen'); await citizen.getByRole('button', { name: 'Emergency SOS' }).click(); await citizen.getByRole('button', { name: 'Manual' }).click()
  await citizen.getByLabel('Latitude').fill('17.38'); await citizen.getByLabel('Longitude').fill('78.48'); await citizen.getByText('Add details (optional)').click(); await citizen.getByLabel('Anything else rescuers should know').fill(`<script>window.__xss=2</script> ${payload}`)
  await citizen.getByRole('button', { name: 'Send SOS' }).click(); await citizen.waitForURL('**/citizen/my-alerts')
  for (const path of ['/command', '/command/incidents', '/command/map']) { await command.goto(path); await command.waitForTimeout(800) }
  await command.goto('/command/incidents'); await expect(command.getByText('img src=x', { exact: false }).first()).toBeVisible({ timeout: 30_000 }) // visible as TEXT
  await command.getByText('img src=x', { exact: false }).first().click(); await expect(command.getByText('Authenticated')).toBeVisible()
  expect(await command.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined(); expect(await command.locator('img[src="x"]').count()).toBe(0); expect(await command.locator('script:not([src])').count()).toBe(0)
  expect(csp).toEqual([])
})

test('simulation never touches real records', async ({ context }) => {
  const { command, citizen } = await bootstrap(context); await sendManualSos(citizen); await expect(citizen.getByText('Received by Command Center').first()).toBeVisible({ timeout: 30_000 })
  await command.goto('/command/simulation'); await expect(command.getByText(/SIMULATION MODE/)).toBeVisible(); await command.getByRole('button', { name: '×5' }).click(); await command.getByRole('button', { name: 'Generate SOS' }).click()
  await expect(command.getByText('Generated').locator('xpath=following-sibling::div')).not.toHaveText('0')
  const counts = await command.evaluate(async () => new Promise<{ emergencies: number; messages: number }>((res) => { const r = indexedDB.open('rescuelink-command'); r.onsuccess = () => { const db = r.result; const c = (s: string) => new Promise<number>((ok) => { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => ok(q.result) }); void Promise.all([c('emergencies'), c('messages')]).then(([emergencies, messages]) => res({ emergencies, messages })) } }))
  expect(counts.emergencies).toBe(1) // only Asha's real SOS
  await command.goto('/command/incidents'); await expect(command.getByText('Asha Rao').first()).toBeVisible(); expect(await command.locator('tbody tr').count()).toBe(1)
  expect(await command.evaluate(async () => (await (await indexedDB.databases()).map((d) => d.name))).then((n) => n.some((x) => /sim/i.test(String(x))))).toBe(false)
})
