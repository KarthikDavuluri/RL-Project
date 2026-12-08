// @vitest-environment node
import { existsSync, readFileSync, statSync } from 'node:fs'
import { RescueLinkDB, setDb, getDb } from '@/database/db'
import { effectiveLayer, tilesLookDead, ONLINE_LAYERS } from '@/services/maps/onlineLayers'
import { importPmtiles, packBlob, removePackData, blobSource } from '@/services/maps/pmtilesPacks'
import { seedDefaultPois, DEFAULT_POI_PACKAGE } from '@/services/maps/defaultPois'
import { deletePackage } from '@/services/maps/tiles'
import { PMTiles } from 'pmtiles'

// Leaflet needs a browser window; these tests use Node because they need real Blob reading and never draw anything.
vi.mock('leaflet', () => ({ default: { GridLayer: { extend: () => class {} } } }))

/** Smallest valid PMTiles v3 archive: one PNG tile at z0. */
function tinyPmtiles(tileType = 2): Blob {
  const tile = new Uint8Array([137, 80, 78, 71])
  const dir = new Uint8Array([1, 0, 1, tile.length, 1]) // 1 entry: id 0, run length 1, length, offset 0
  const meta = new TextEncoder().encode('{}')
  const h = new DataView(new ArrayBuffer(127))
  new Uint8Array(h.buffer).set(new TextEncoder().encode('PMTiles')); h.setUint8(7, 3)
  const u64 = (at: number, v: number) => h.setBigUint64(at, BigInt(v), true)
  const root = 127, metaAt = root + dir.length, data = metaAt + meta.length
  u64(8, root); u64(16, dir.length); u64(24, metaAt); u64(32, meta.length); u64(40, data); u64(48, 0); u64(56, data); u64(64, tile.length); u64(72, 1); u64(80, 1); u64(88, 1)
  h.setUint8(96, 1); h.setUint8(97, 1); h.setUint8(98, 1); h.setUint8(99, tileType); h.setUint8(100, 0); h.setUint8(101, 0)
  h.setInt32(102, 780000000, true); h.setInt32(106, 170000000, true); h.setInt32(110, 790000000, true); h.setInt32(114, 180000000, true)
  return new Blob([h.buffer, dir, meta, tile])
}

const store = new Map<string, Response>()
beforeAll(() => {
  vi.stubGlobal('caches', { open: async () => ({ put: async (k: string, r: Response) => { store.set(k, r) }, match: async (k: string) => store.get(k)?.clone(), delete: async (k: string) => store.delete(k) }) })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(async () => { store.clear(); const db = new RescueLinkDB('maps-' + Math.random()); await db.open(); setDb(db) })

describe('online layers with offline fallback', () => {
  it('offers street, satellite and dark layers without any key', () => {
    expect(ONLINE_LAYERS.map((l) => l.id)).toEqual(['street', 'satellite', 'dark'])
    for (const l of ONLINE_LAYERS) expect(l.url).not.toMatch(/key|token/i)
  })
  it('falls back when offline, when tiles fail, or when online maps are switched off', () => {
    expect(effectiveLayer('dark', { allowed: true, online: true, failed: false })).toBe('dark')
    expect(effectiveLayer('dark', { allowed: true, online: false, failed: false })).toBe('offline')
    expect(effectiveLayer('dark', { allowed: true, online: true, failed: true })).toBe('offline')
    expect(effectiveLayer('dark', { allowed: false, online: true, failed: false })).toBe('offline')
    expect(tilesLookDead(0, 4)).toBe(true); expect(tilesLookDead(1, 40)).toBe(false); expect(tilesLookDead(0, 1)).toBe(false)
  })
})

describe('bundled world overview', () => {
  it('ships with the app', () => {
    const file = 'public/map-data/world-countries.json'
    expect(existsSync(file)).toBe(true); expect(statSync(file).size).toBeGreaterThan(100_000)
    expect(JSON.parse(readFileSync(file, 'utf8')).objects.countries.geometries.length).toBeGreaterThan(200)
  })
})

describe('offline map packs', () => {
  it('imports, stores, reads and deletes a .pmtiles file', async () => {
    const file = tinyPmtiles()
    const pkg = await importPmtiles('city.pmtiles', file)
    expect(pkg).toMatchObject({ name: 'city', kind: 'PMTILES', tileFormat: 'png', minZoom: 0, maxZoom: 0, bounds: [17, 78, 18, 79] })
    const stored = (await packBlob(pkg.id))!
    const tile = await new PMTiles(blobSource(stored, pkg.id)).getZxy(0, 0, 0)
    expect(new Uint8Array(tile!.data)).toEqual(new Uint8Array([137, 80, 78, 71]))
    await deletePackage(pkg.id)
    expect(await packBlob(pkg.id)).toBeNull(); expect(await getDb().mapPackages.count()).toBe(0)
    await removePackData('nothing')
  })
  it('refuses files that are not map packs or use unknown tiles', async () => {
    await expect(importPmtiles('a.pmtiles', new Blob(['hello world'.repeat(50)]))).rejects.toThrow(/not a readable/)
    await expect(importPmtiles('b.pmtiles', tinyPmtiles(0))).rejects.toThrow(/not supported/)
    expect(await getDb().mapPackages.count()).toBe(0)
  })
})

describe('built-in places', () => {
  const load = async () => JSON.parse(readFileSync('public/map-data/default-pois.geojson', 'utf8'))
  it('populate the map once, label the sample shelters honestly, and stay deleted', async () => {
    expect(await seedDefaultPois(load)).toBeGreaterThan(100)
    const shelters = await getDb().shelters.toArray()
    expect(shelters.length).toBeGreaterThan(0)
    for (const s of shelters) expect(s.name).toMatch(/SAMPLE/)
    expect(await getDb().hospitals.count()).toBeGreaterThan(100)
    expect(await seedDefaultPois(load)).toBe(0)
    await deletePackage(DEFAULT_POI_PACKAGE)
    expect(await seedDefaultPois(load)).toBe(0); expect(await getDb().shelters.count()).toBe(0); expect(await getDb().hospitals.count()).toBe(0)
  })
})
