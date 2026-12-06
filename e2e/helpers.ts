import { expect, type BrowserContext, type Page } from '@playwright/test'

export const PW = 'Passw0rd!x'
const ORIGIN = 'http://localhost:4173'

/** One browser TAB = one RescueLink node: ?node=<name> selects its own IndexedDB. Tabs of one context talk over the same-device dev channel. */
export async function openNode(ctx: BrowserContext, node: string, path = '/login') { const p = await ctx.newPage(); await p.goto(`${path}?node=${node}`); return p }

export function trackExternalRequests(ctx: BrowserContext) {
  const bad: string[] = []
  ctx.on('request', (r) => { const u = r.url(); if (!u.startsWith(ORIGIN) && !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith('about:')) bad.push(u) })
  return bad
}
export function trackCspViolations(page: Page) {
  const v: string[] = []
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) v.push(m.text()) })
  page.on('pageerror', (e) => { if (/Content Security Policy/i.test(String(e))) v.push(String(e)) })
  return v
}
export const CODES = { RESCUE_TEAM: 'rescue2026', COMMAND_CENTER: 'CC2026' } as const
type RoleKey = 'CITIZEN' | 'RESCUE_TEAM' | 'COMMAND_CENTER'
async function chooseRole(p: Page, role: RoleKey) { await p.getByLabel('Select role').selectOption(role) }
async function fillCode(p: Page, role: RoleKey) { if (role !== 'CITIZEN') await p.getByLabel('Secret code', { exact: true }).fill(CODES[role]) }
export async function registerAdmin(p: Page, user = 'hqadmin', name = 'HQ Operator') {
  await chooseRole(p, 'COMMAND_CENTER'); await p.getByRole('tab', { name: 'Create account' }).click()
  await p.getByLabel('Full name').fill(name); await p.getByLabel('Username').fill(user); await p.getByLabel('Password', { exact: true }).fill(PW); await fillCode(p, 'COMMAND_CENTER')
  await p.getByRole('button', { name: 'Set up command center' }).click(); await p.waitForURL('**/command')
}
export async function registerCitizen(p: Page, user: string, name: string) {
  await chooseRole(p, 'CITIZEN'); await p.getByRole('tab', { name: 'Create account' }).click()
  await p.getByLabel('Full name').fill(name); await p.getByLabel('Username').fill(user); await p.getByLabel('Password', { exact: true }).fill(PW)
  await p.getByRole('button', { name: 'Create account' }).click(); await p.waitForURL('**/citizen')
}
export async function registerRescueDevice(p: Page, user: string, name: string, team: string) {
  await chooseRole(p, 'RESCUE_TEAM'); await p.getByRole('tab', { name: 'Create account' }).click(); await p.getByLabel('Team name').fill(team)
  await p.getByLabel('Full name').fill(name); await p.getByLabel('Username').fill(user); await p.getByLabel('Password', { exact: true }).fill(PW); await fillCode(p, 'RESCUE_TEAM')
  await p.getByRole('button', { name: 'Create account' }).click(); await p.waitForURL('**/rescue')
}
export async function loginAs(p: Page, user: string, password = PW, role: RoleKey = 'CITIZEN') {
  await chooseRole(p, role); await p.getByRole('tab', { name: 'Sign in' }).click()
  await p.getByLabel('Username').fill(user); await p.getByLabel('Password', { exact: true }).fill(password); await fillCode(p, role)
  await p.getByRole('button', { name: 'Sign in' }).click()
}
export async function registerTeam(command: Page, team: string, user: string) {
  await command.goto('/command/teams'); await command.getByRole('button', { name: 'Register team' }).click()
  await command.getByLabel('Team name').fill(team); await command.getByLabel('Leader name').fill(`${team} Leader`); await command.getByLabel('Login username').fill(user); await command.getByLabel('Initial password').fill(PW)
  await command.getByRole('button', { name: 'Create team account' }).click(); await expect(command.getByText(team, { exact: true }).first()).toBeVisible()
}
/** Real provisioning flow through the UI: authority init → enrolment request → bundle → fingerprint-confirmed import. */
export async function initAuthority(command: Page) {
  await command.goto('/settings'); await command.getByRole('button', { name: 'Initialize authority' }).click()
  await expect(command.getByText(/Authority [0-9a-f]{4}(-[0-9a-f]{4}){3}/).first()).toBeVisible()
}
export async function authorityFingerprint(command: Page) {
  await command.goto('/settings'); const t = await command.getByText(/Authority [0-9a-f]{4}(-[0-9a-f]{4}){3}/).first().textContent(); return /([0-9a-f]{4}(?:-[0-9a-f]{4}){3})/.exec(t!)![1]
}
export async function provisionDevice(command: Page, device: Page, role: 'CITIZEN' | 'RESCUE_TEAM' | 'RELAY', name: string, team?: string) {
  const fp = await authorityFingerprint(command)
  await device.goto('/settings'); await device.getByLabel("This device's name").fill(name); await device.getByRole('button', { name: 'Create enrolment request' }).click()
  const request = await device.getByLabel('Generated code').inputValue(); expect(request).toMatch(/^RLE1-/)
  await command.goto('/settings'); await command.getByLabel(/Enrolment request from the device/).fill(request); await command.getByLabel('Role').selectOption(role); if (team) await command.getByLabel(/^Team/).selectOption({ label: team })
  await command.getByRole('button', { name: 'Issue bundle' }).click(); await expect(command.getByText(/Read this authority fingerprint aloud/)).toBeVisible()
  const bundle = await command.getByLabel('Generated code').last().inputValue(); expect(bundle).toMatch(/^RLP1-/)
  await device.getByLabel(/Provisioning bundle from the command center/).fill(bundle); await device.getByLabel(/Authority fingerprint as read out/).fill(fp)
  await device.getByRole('button', { name: 'Import bundle' }).click(); await expect(device.getByText(/Provisioned as/)).toBeVisible()
}
export async function sendManualSos(p: Page, lat = '17.385', lng = '78.4867', injury = 'trapped under debris') {
  await p.getByRole('button', { name: 'Emergency SOS' }).click(); await p.getByRole('button', { name: 'Manual' }).click()
  await p.getByLabel('Latitude').fill(lat); await p.getByLabel('Longitude').fill(lng); await p.getByText('Add details (optional)').click(); await p.getByLabel('Injury information').fill(injury)
  await p.getByRole('button', { name: 'Send SOS' }).click(); await p.waitForURL('**/citizen/my-alerts')
}
/** Whole disaster-response network in one browser context: command (authority), rescue team, citizen, all provisioned through the UI. */
export async function bootstrap(ctx: BrowserContext) {
  const command = await openNode(ctx, 'command'); await registerAdmin(command); await initAuthority(command); await registerTeam(command, 'Alpha Rescue', 'alpha')
  const citizen = await openNode(ctx, 'citizen'); await registerCitizen(citizen, 'asha', 'Asha Rao')
  const rescue = await openNode(ctx, 'rescue'); await registerRescueDevice(rescue, 'alphatab', 'Alpha Tablet', 'Alpha Rescue')
  await provisionDevice(command, citizen, 'CITIZEN', 'Asha phone'); await provisionDevice(command, rescue, 'RESCUE_TEAM', 'Alpha tablet', 'Alpha Rescue')
  await citizen.goto('/citizen'); await rescue.goto('/rescue'); await command.goto('/command')
  return { command, citizen, rescue }
}

/** Assign the team in the command UI, then let the rescue device accept and complete every stage. Used by several specs. */
export async function runMission(command: Page, citizen: Page, rescue: Page, citizenName: string, teamLabel = 'Alpha Rescue (available)') {
  await command.goto('/command/incidents'); await expect(command.getByText(citizenName).first()).toBeVisible({ timeout: 30_000 }); await command.getByText(citizenName).first().click()
  await command.getByLabel('Team to assign').selectOption({ label: teamLabel }); await command.getByRole('button', { name: 'Assign' }).click(); await expect(command.getByText('Team assigned')).toBeVisible()
  await rescue.goto('/rescue/requests'); await expect(rescue.getByText(citizenName).first()).toBeVisible({ timeout: 30_000 }); await rescue.getByRole('button', { name: 'Accept' }).click(); await expect(rescue.getByRole('button', { name: 'Accept' })).toHaveCount(0)
  await rescue.goto('/rescue/assignments')
  for (const label of ['Team En Route', 'Team Reached Location', 'Rescue In Progress', 'Victim Rescued', 'Mission Completed']) {
    await rescue.getByRole('button', { name: `Update: ${label}` }).click(); if (label === 'Mission Completed') await rescue.getByLabel('People rescued').fill('1')
    await rescue.getByRole('button', { name: 'Save and send to command' }).click(); await expect(rescue.getByRole('button', { name: `Update: ${label}` })).toHaveCount(0)
  }
  await command.goto('/command/incidents'); await command.getByText(citizenName).first().click(); await expect(command.locator('tbody').getByText('Resolved').first()).toBeVisible({ timeout: 30_000 })
  await citizen.goto('/citizen/my-alerts'); await expect(citizen.getByText('Resolved').first()).toBeVisible({ timeout: 30_000 })
}
export const tilePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
export function tileXY(lat: number, lng: number, z: number) { const n = 2 ** z; const r = (lat * Math.PI) / 180; return { x: Math.floor(((lng + 180) / 360) * n), y: Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n) } }

/** Sign out and WAIT until the session is really gone (a following goto('/login') would otherwise bounce back to the portal). */
export async function signOut(p: Page) { await p.getByTestId('header-logout').click(); await p.waitForURL((u) => !/^\/(citizen|command|rescue)/.test(u.pathname)) }
