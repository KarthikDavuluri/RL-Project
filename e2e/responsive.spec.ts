import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { bootstrap, sendManualSos, openNode } from './helpers'

const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, mobile: { width: 390, height: 844 } } as const
const overflow = (p: Page) => p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, wide: [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 2 && !e.closest('[aria-hidden="true"], table, svg, .leaflet-container, [class*="overflow-x"], pre, code, textarea, nav[aria-label*="Guide"]') }).slice(0, 3).map((e) => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 50)}`) }))

/** One test per viewport: every route of every portal must lay out without horizontal overflow; emergency + navigation controls must be reachable. */
for (const [vpName, vp] of Object.entries(VIEWPORTS)) test(`responsive audit — ${vpName} (${vp.width}×${vp.height})`, async ({ context }) => {
  test.setTimeout(180_000); mkdirSync('e2e-screenshots', { recursive: true })
  const { command, citizen, rescue } = await bootstrap(context); await sendManualSos(citizen); await expect(citizen.getByText('Received by Command Center').first()).toBeVisible({ timeout: 30_000 })
  const pub = await openNode(context, 'public', '/login')
  const pages: [string, Page, string[]][] = [
    ['public', pub, ['/', '/login']],
    ['citizen', citizen, ['/citizen', '/citizen/sos', '/citizen/my-alerts', '/citizen/map', '/citizen/shelters', '/citizen/survival-guide', '/settings']],
    ['rescue', rescue, ['/rescue', '/rescue/requests', '/rescue/assignments', '/rescue/map', '/rescue/team']],
    ['command', command, ['/command', '/command/incidents', '/command/teams', '/command/map', '/command/network', '/command/reports', '/command/simulation']],
  ]
  const problems: string[] = []
  for (const [, page] of pages) await page.setViewportSize(vp)
  for (const [portal, page, routes] of pages) {
    await page.bringToFront() // background tabs do not render, which makes screenshots hang
    for (const r of routes) {
      await page.goto(r); await page.waitForLoadState('load'); await page.waitForTimeout(300); const o = await overflow(page)
      if (o.sw > o.iw + 1 || o.wide.length) problems.push(`${r}: scrollWidth ${o.sw} vs ${o.iw} ${o.wide.join(' | ')}`)
      if (['/citizen', '/rescue', '/command', '/login', '/', '/command/network', '/command/incidents'].includes(r)) await page.screenshot({ path: `e2e-screenshots/${vpName}-${portal}-${r.replace(/\//g, '_') || 'home'}.png` })
    }
    if (portal === 'citizen') {
      await page.goto('/citizen'); const sos = page.getByRole('button', { name: 'Emergency SOS' }); const b = (await sos.boundingBox())!
      if (!(b.y >= 0 && b.y + b.height <= vp.height && b.width >= 44 && b.height >= 44)) problems.push(`SOS button not fully visible / too small (${JSON.stringify(b)})`)
      if (vp.width < 1024) { await page.getByRole('button', { name: 'Open menu' }).click(); for (const l of ['Home', 'SOS', 'My alerts', 'Map', 'Shelters', 'Survival guide']) await expect(page.getByRole('link', { name: l, exact: true })).toBeVisible(); await page.getByRole('button', { name: 'Close menu' }).click() }
      else for (const l of ['Home', 'SOS', 'My alerts', 'Map', 'Shelters', 'Survival guide']) await expect(page.getByRole('link', { name: l, exact: true })).toBeVisible()
    }
    if (portal === 'command' && vp.width < 1024) { await page.goto('/command'); await page.getByRole('button', { name: 'Open menu' }).click(); for (const l of ['Incidents', 'Teams', 'Live map', 'Network', 'Reports', 'Simulation']) await expect(page.getByRole('link', { name: l })).toBeVisible(); await page.getByRole('button', { name: 'Close menu' }).click() }
    if (portal === 'rescue') { await page.goto('/rescue'); for (const l of vp.width < 1024 ? [] : ['Requests', 'Assignments', 'Map', 'Team']) await expect(page.getByRole('link', { name: l, exact: true })).toBeVisible() }
  }
  expect(problems, problems.join('\n')).toEqual([])
})
