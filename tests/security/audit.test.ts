import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { RescueLinkDB, setDb, getDb } from '@/database/db'
import * as auth from '@/services/auth'
import { PermissionError } from '@/security/authz'
import { popupElement } from '@/components/maps/MapView'
import { assignTeam, respondToAssignment } from '@/services/assignment'
import { overrideSeverity, closeEmergency, acknowledgeEmergency, createSOS } from '@/services/emergency'
import { restoreAll } from '@/database/backup'
import { importGeoJson } from '@/services/maps/geojsonImport'
import { rotateKey, issueProvisioningBundle, revokeDevice } from '@/security/provisioning'
import { initAuthority } from '@/security/identity'
import { makeNode, newKey } from '../helpers'

/** URL-shaped string constants inside bundled libraries (XML namespaces, docs links in error messages). None is ever requested: CSP connect-src 'self', the runtime guard and the Playwright network capture enforce that. */
const KNOWN_LIBRARY_STRINGS = /w3\.org|localhost|react\.dev|reactrouter\.com|bit\.ly|github\.com\/ungap|json-schema\.org|leafletjs\.com|tailwindcss\.com|tinyurl\.com|\[\$\{/
/** The optional online map layers (tile templates in the bundle, host entries in the CSP). Nothing else may name an outside server. */
const ONLINE_MAP_URLS = /^https:\/\/(tile\.openstreetmap\.org(\/\{z\}|;|$)|server\.arcgisonline\.com(\/ArcGIS\/rest\/services\/World_Imagery\/|;|$)|(\{s\}|\*)\.basemaps\.cartocdn\.com(\/dark_all\/|;|$))/
/** Attribution links and a URL-parsing base inside the offline map pack libraries; allowed only in the chunks that bundle them. */
const MAP_PACK_STRINGS = /^(https:\/\/protomaps\.com|https:\/\/openstreetmap\.org\/copyright|http:\/\/example\.com|https:\/\/github\.com\/protomaps\/PMTiles\/)/
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
const src = () => walk('src').filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => [f, readFileSync(f, 'utf8')] as const)

describe('offline security audit — static guarantees', () => {
  it('no unsafe HTML sinks or dynamic code execution anywhere in src', () => {
    const bad: string[] = []
    for (const [f, s] of src()) for (const re of [/dangerouslySetInnerHTML/, /\.innerHTML\s*=/, /outerHTML\s*=/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function\s*\(/, /setTimeout\(\s*['"`]/]) if (re.test(s)) bad.push(`${f}: ${re}`)
    expect(bad).toEqual([])
  })
  it('every Leaflet popup/tooltip is built from DOM nodes (never from strings)', () => {
    const calls = src().flatMap(([f, s]) => [...s.matchAll(/\.bind(?:Popup|Tooltip)\(([^)]*\)?)/g)].map((m) => `${f}: ${m[1]}`)); expect(calls.length).toBeGreaterThan(0)
    expect(calls.filter((c) => !c.includes('popupElement('))).toEqual([])
  })
  it('hostile text in map labels/popups is inert (textContent only, no elements, no handlers)', () => {
    const el = popupElement(['<img src=x onerror=alert(1)>', '<script>alert(2)</script>', 'javascript:alert(3)']); expect(el.querySelectorAll('img,script,iframe,a').length).toBe(0)
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>'); expect(el.innerHTML).not.toContain('<img'); expect(el.innerHTML).toContain('&lt;img')
  })
  it('no plaintext backup export path exists in the UI; encrypted export is the only one', () => {
    const users = src().filter(([f, s]) => /\bexportAll\(/.test(s) && !f.endsWith('database/backup.ts')).map(([f]) => f); expect(users).toEqual([])
    const settings = readFileSync('src/pages/settings/Settings.tsx', 'utf8'); expect(settings).toContain('exportEncrypted'); expect(settings).not.toMatch(/JSON\.stringify\(await exportAll/)
  })
  it('localStorage holds only the session record, the last GPS fix and nothing key-like; sessionStorage only the profile name', () => {
    const keys = src().flatMap(([f, s]) => [...s.matchAll(/(?:localStorage|sessionStorage)\.(?:setItem|getItem)\(\s*([^,)]+)/g)].map((m) => `${f.split('/').pop()}:${m[1].trim()}`))
    for (const k of keys) expect(k).toMatch(/SESSION_KEY|rl\.lastFix|rl\.profile/)
  })
  it('no embedded secrets: no PEM blocks, no long base64 literals, no key-shaped codes, no password literals (except the labelled dev seed)', () => {
    const bad: string[] = []
    for (const [f, s] of src()) {
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(s)) bad.push(`${f}: PEM`)
      // security/accessCodes.ts ships SHA-256 *digests* of the role codes (64 hex chars) — not secrets; the plaintext codes must never appear
      if (!f.endsWith('security/accessCodes.ts') && /['"`][A-Za-z0-9+/]{44,}={0,2}['"`]/.test(s)) bad.push(`${f}: long base64 literal`)
      if (/rescue2026|CC2026/.test(s) && !f.endsWith('services/seed.ts')) bad.push(`${f}: plaintext role access code`)
      if (/RLK[12]-[A-Za-z0-9_-]{43,}/.test(s) || /RLP1-[A-Za-z0-9_-]{40,}/.test(s)) bad.push(`${f}: key-shaped code`)
      if (!f.endsWith('services/seed.ts') && /password\s*[:=]\s*['"][^'"]{4,}['"]/i.test(s)) bad.push(`${f}: password literal`)
    }
    expect(bad).toEqual([])
  })
  it('built bundle: strict CSP present, dev credentials tree-shaken out, no external URLs, no source maps (needs `npm run build`)', () => {
    if (!existsSync('dist/index.html')) throw new Error('dist missing — run `npm run build` (npm run verify does)')
    const html = readFileSync('dist/index.html', 'utf8'); expect(html).toContain("default-src 'self'"); expect(html).toContain("script-src 'self'"); expect(html).toContain("object-src 'none'"); expect(html).not.toMatch(/script-src[^;"]*unsafe-(inline|eval)/); expect(html).toMatch(/connect-src 'self'/)
    const js = walk('dist').filter((f) => /\.(js|css|html|webmanifest)$/.test(f)).map((f) => [f, readFileSync(f, 'utf8')] as const)
    for (const [f, s] of js) { expect(s, f).not.toContain('DevPass123'); expect(s, f).not.toContain('dev-command'); for (const m of s.matchAll(/https?:\/\/[^\s'"`)<>\\]+/g)) if (!ONLINE_MAP_URLS.test(m[0]) && !(/assets\/(packLayer|index)-/.test(f) && MAP_PACK_STRINGS.test(m[0]))) expect(m[0], f).toMatch(KNOWN_LIBRARY_STRINGS) }
    expect(walk('dist').some((f) => f.endsWith('.map'))).toBe(false)
  })
})

describe('role enforcement and privilege escalation (service layer)', () => {
  beforeEach(async () => { const db = new RescueLinkDB('authz-' + Math.random()); await db.open(); setDb(db); localStorage.clear() })
  const denied = async (p: Promise<unknown>) => { await expect(p).rejects.toBeInstanceOf(PermissionError) }
  it('a signed-in citizen is refused every privileged operation, and each denial is audited', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); await auth.registerCitizen('ann', 'Ann', 'Passw0rd!'); await auth.login('ann', 'Passw0rd!')
    await denied(assignTeam('E', 'T', undefined, 'u', n.comm)); await denied(overrideSeverity('E', 'LOW', 'u')); await denied(closeEmergency('E', 'u', n.comm)); await denied(acknowledgeEmergency('E', 'u', n.comm)); await denied(respondToAssignment('A', true, undefined, n.comm))
    await denied(restoreAll({ app: 'rescuelink', tables: {} })); await denied(rotateKey(null)); await denied(initAuthority({ name: 'x' })); await denied(revokeDevice('x', null)); await denied(issueProvisioningBundle('RLE1-x', 'COMMAND_CENTER'))
    expect((await getDb().auditLogs.where('action').equals('authz.denied').count())).toBeGreaterThanOrEqual(10)
  })
  it('a rescue team may answer assignments but not assign, override, close, restore or manage keys; command may not create SOS', async () => {
    const n = await makeNode('COMMAND_CENTER', { key: newKey() }); n.use(); const admin = await auth.setupAdmin('boss', 'Boss', 'Passw0rd!'); await auth.provisionRescueTeam(admin, { username: 'alpha', password: 'Passw0rd!', teamName: 'Alpha', leaderName: 'L' })
    await auth.login('alpha', 'Passw0rd!'); await denied(assignTeam('E', 'T', undefined, 'u', n.comm)); await denied(overrideSeverity('E', 'LOW', 'u')); await denied(restoreAll({ app: 'rescuelink', tables: {} })); await denied(rotateKey(null))
    await expect(respondToAssignment('missing', true, undefined, n.comm)).rejects.toThrow(/Unknown assignment/) // permitted → reaches business logic
    await auth.logout(); await auth.login('boss', 'Passw0rd!'); await denied(createSOS({ citizenId: 'c', name: 'n', category: 'FIRE', peopleAffected: 1, lat: 1, lng: 1, locationSource: 'MANUAL', injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'LOW', description: '', commPriority: 'NORMAL' }, n.comm))
  })
  it('privilege escalation by editing the stored session role is rejected (role is verified against the account)', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); await auth.registerCitizen('ann', 'Ann', 'Passw0rd!'); await auth.login('ann', 'Passw0rd!')
    const k = Object.keys(localStorage).find((x) => x.startsWith('rl.session'))!; const s = JSON.parse(localStorage.getItem(k)!); localStorage.setItem(k, JSON.stringify({ ...s, role: 'COMMAND_CENTER' }))
    await denied(overrideSeverity('E', 'LOW', 'u')); await denied(restoreAll({ app: 'rescuelink', tables: {} })); expect(await auth.currentUser()).toBeNull()
  })
  it('self-registration can only ever create a CITIZEN; admin bootstrap works exactly once; rescue accounts need the command center', async () => {
    const { user } = await auth.registerCitizen('ann', 'Ann', 'Passw0rd!', undefined); expect(user.role).toBe('CITIZEN'); const roles = (await getDb().users.toArray()).map((u) => u.role); expect(roles).toEqual(['CITIZEN'])
    await auth.setupAdmin('boss', 'B', 'Passw0rd!'); await expect(auth.setupAdmin('boss2', 'B', 'Passw0rd!')).rejects.toThrow(/already exists/); await expect(auth.provisionCommandOperator(user, 'op', 'Op', 'Passw0rd!')).rejects.toThrow(/Only the command center/)
  })
  it('imports are validated: malformed GeoJSON/backups are rejected without touching existing data', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); await n.db.shelters.add({ id: 's', name: 'keep', lat: 1, lng: 1 })
    await expect(importGeoJson('x', { type: 'nope' })).rejects.toThrow(); await expect(restoreAll({ app: 'rescuelink', tables: { users: [{ id: 'evil' }], notatable: [] } })).rejects.toThrow(); expect(await n.db.shelters.count()).toBe(1); expect(await n.db.users.count()).toBe(0)
  })
})
