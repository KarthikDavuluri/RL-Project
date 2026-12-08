import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import { makeNode, newKey } from '../helpers'
import { createSOS } from '@/services/emergency'
import { Simulation } from '@/services/simulation/engine'
import { installNetworkGuard, getViolations, isExternalUrl } from '@/app/networkGuard'

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
// Owner-approved exception: the optional online map (loader script, the three keyless tile layers and their Content-Security-Policy hosts). Allowed only in those files.
const GOOGLE_ONLY: Record<string, RegExp> = { 'src/services/maps/onlineLayers.ts': /^https:\/\/(tile\.openstreetmap\.org\/\{z\}|server\.arcgisonline\.com\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/\{z\}|\{s\}\.basemaps\.cartocdn\.com\/dark_all\/\{z\})/, 'src/services/maps/google.ts': /^https:\/\/maps\.googleapis\.com\/maps\/api\/js/, 'vite.config.ts': /^https:\/\/(\$\{h\}|\*\.google\.com|fonts\.(googleapis|gstatic)\.com|tile\.openstreetmap\.org$|server\.arcgisonline\.com$|\*\.basemaps\.cartocdn\.com$)/ }
const ALLOWED = [/www\.w3\.org\/(2000\/svg|1999\/xlink)/, /^https?:\/\/localhost/]

describe('network audit', () => {
  it('source and HTML contain no external URLs (CDNs, remote fonts, map tiles, APIs)', () => {
    const files = [...walk('src'), 'index.html', 'vite.config.ts'].filter((f) => /\.(tsx?|css|html)$/.test(f))
    const bad: string[] = []
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/https?:\/\/[^\s'"`)<>]+/g)) if (!ALLOWED.some((a) => a.test(m[0])) && !GOOGLE_ONLY[f]?.test(m[0])) bad.push(`${f}: ${m[0]}`)
    expect(bad).toEqual([])
  })
  it('no forbidden cloud/AI dependencies are installed', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')); const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).join(' ')
    expect(deps).not.toMatch(/firebase|supabase|openai|anthropic|tensorflow|onnx|transformers|googleapis|axios|mapbox/i)
  })
  it('runtime guard blocks and records any cross-origin request', async () => {
    installNetworkGuard(); await expect(fetch('https://tile.openstreetmap.org/1/1/1.png')).rejects.toThrow(/blocked/); expect(getViolations()).toHaveLength(1)
    expect(isExternalUrl('/map-data/x.json')).toBe(false); expect(isExternalUrl('https://example.com/a')).toBe(true)
  })
  it('normal operation (SOS, queue, mesh, simulation) performs zero network requests', async () => {
    const spy = vi.spyOn(globalThis, 'fetch'); const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open')
    const n = await makeNode('CITIZEN', { key: newKey() })
    await createSOS({ citizenId: 'c', name: 'A', category: 'FIRE', peopleAffected: 1, lat: 1, lng: 1, locationSource: 'MANUAL', injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'HIGH', description: '', commPriority: 'HIGH' }, n.comm)
    await n.comm.flush(Date.now() + 1); await Simulation.demo().sendSOS('citizen-1')
    expect(spy).not.toHaveBeenCalled(); expect(xhr).not.toHaveBeenCalled(); spy.mockRestore(); xhr.mockRestore()
  })
  it('no ML/AI libraries are imported anywhere in src', () => {
    const src = walk('src').filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n'); expect(src).not.toMatch(/from ['"](@tensorflow|onnxruntime|openai|@anthropic|@xenova|brain\.js|ml5)/)
  })
  it('built app shell is precached by the service worker (needs `npm run build`)', () => {
    if (!existsSync('dist/sw.js')) throw new Error('dist/sw.js missing — run `npm run build` before tests (npm run verify does this)')
    const sw = readFileSync('dist/sw.js', 'utf8'); expect(sw).toContain('index.html'); expect(sw).toMatch(/\.js/); expect(sw).toContain('sample-region.geojson')
    expect(sw).not.toMatch(/https?:\/\/(?!localhost)/); expect(JSON.parse(readFileSync('dist/manifest.webmanifest', 'utf8')).display).toBe('standalone')
  })
})
