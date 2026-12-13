import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { RescueLinkDB, setDb } from '@/database/db'
import { getPrefs, loadPrefs, setPrefs } from '@/app/prefs'
import { translate } from '@/i18n'
import { STRINGS } from '@/i18n/strings'
import { GUIDE, guideFor, sectionById } from '@/survival-guide/content'
import { raiseAlert, VIBRATION } from '@/services/alerts'
import { TRANSPORT_MODES } from '@/components/communication/TransportModes'
import { CATEGORY_LABEL } from '@/types'
import { makeNode, newKey } from '../helpers'

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
const read = (f: string) => readFileSync(f, 'utf8')
beforeEach(async () => { const db = new RescueLinkDB('ux-' + Math.random()); await db.open(); setDb(db) })

describe('languages', () => {
  it('translate known labels and leave unknown text alone', () => {
    expect(translate('te', 'Send SOS')).toBe('SOS పంపు'); expect(translate('hi', 'Send SOS')).toBe('SOS भेजें')
    expect(translate('en', 'Send SOS')).toBe('Send SOS'); expect(translate('hi', 'zzz')).toBe('zzz')
  })
  it('every label wrapped in t() has Telugu and Hindi text', () => {
    const missing = new Set<string>()
    for (const f of walk('src').filter((x) => x.endsWith('.tsx'))) for (const m of read(f).matchAll(/\bt\('((?:[^'\\]|\\.)*)'\)/g)) if (!STRINGS[m[1]]) missing.add(m[1])
    for (const v of Object.values(CATEGORY_LABEL)) if (!STRINGS[v]) missing.add(v)
    expect([...missing]).toEqual([])
  })
  it('the survival guide has every section in every language', () => {
    for (const lang of ['te', 'hi'] as const) {
      const g = guideFor(lang)
      expect(g.map((s) => s.id)).toEqual(GUIDE.map((s) => s.id))
      g.forEach((s, i) => {
        expect(s.title).not.toBe(GUIDE[i].title)
        for (const k of ['before', 'during', 'after', 'warnings'] as const) expect(s[k]?.length ?? 0, `${lang} ${s.id} ${k}`).toBe(GUIDE[i][k]?.length ?? 0)
      })
      expect(sectionById(GUIDE[0].id, lang)?.title).toBe(g[0].title)
    }
    expect(guideFor('en')).toBe(GUIDE)
  })
})

describe('blackout / low-battery mode', () => {
  it('is remembered, marks the page and slows polling', async () => {
    await setPrefs({ blackout: true, lang: 'te' })
    expect(document.documentElement.classList.contains('rl-blackout')).toBe(true); expect(document.documentElement.lang).toBe('te')
    await setPrefs({ blackout: false, lang: 'en' }); await loadPrefs()
    expect(getPrefs()).toEqual({ lang: 'en', blackout: false })
    const n = await makeNode('CITIZEN', { key: newKey() })
    const normal = n.comm.pollIntervals(); n.comm.setPowerSave(true); const saving = n.comm.pollIntervals()
    expect(saving.flushMs).toBeGreaterThan(normal.flushMs); expect(saving.helloMs).toBeGreaterThan(normal.helloMs)
    expect(read('src/styles/index.css')).toMatch(/\.rl-blackout \*[^{]*\{ animation: none !important/)
  })
})

describe('offline alerts', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('vibrates and notifies when allowed', async () => {
    const vibrate = vi.fn(), shown: string[] = []
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    vi.stubGlobal('Notification', class { static permission = 'granted'; constructor(title: string) { shown.push(title) } })
    await raiseAlert('sos', 'New SOS', 'x')
    expect(vibrate).toHaveBeenCalledWith(VIBRATION.sos); expect(shown).toEqual(['New SOS'])
  })
  it('does not try to vibrate before the page has been tapped', async () => {
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: false }, configurable: true })
    await raiseAlert('sos', 't', 'b'); expect(vibrate).not.toHaveBeenCalled()
    Object.defineProperty(navigator, 'userActivation', { value: undefined, configurable: true })
  })
  it('stays silent about notifications without permission and never throws', async () => {
    const ctor = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: () => { throw new Error('blocked') }, configurable: true })
    vi.stubGlobal('Notification', Object.assign(ctor, { permission: 'denied' }))
    await expect(raiseAlert('assignment', 't', 'b')).resolves.toBeUndefined(); expect(ctor).not.toHaveBeenCalled()
  })
})

describe('honest labels and installable shell', () => {
  it('names the four transport modes exactly', () => {
    expect(TRANSPORT_MODES.map(([n]) => n)).toEqual(['LAN HTTPS Relay (Live)', 'Air-Gapped QR Relay (Live)', 'BLE / LoRa Adapters (Simulated / Protocol Adapter Only)', 'Satellite Modem Adapter (Protocol Adapter Only)', 'Disaster Simulator (Virtual Nodes)'])
    expect(read('src/components/communication/TelemetryPanel.tsx')).toContain('<TransportModes />')
  })
  it('makes no "zero internet requests" claim', () => {
    const all = walk('src').filter((x) => /\.tsx?$/.test(x)).map(read).join('\n')
    expect(all).not.toMatch(/internet requests needed|never uses the internet/i)
    expect(read('src/pages/landing/Landing.tsx')).toContain('Offline-First Core (Optional Online Map Tiles)')
  })
  it('has PNG icons for installing on phones', () => {
    for (const [f, size] of [['icon-192', 192], ['icon-512', 512], ['icon-maskable-512', 512], ['apple-touch-icon', 180]] as const) {
      const png = readFileSync(`public/icons/${f}.png`)
      expect(png.readUInt32BE(16), f).toBe(size)
    }
    expect(read('index.html')).toContain('apple-touch-icon')
  })
})
