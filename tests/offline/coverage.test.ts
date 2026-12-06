import { Blob as NodeBlob } from 'node:buffer'
import { RescueLinkDB, setDb } from '@/database/db'
import { importTiles } from '@/services/maps/tiles'
import { coverageAt, packageCovers, viewCoverage, renamePackage } from '@/services/maps/coverage'
import { tileXY } from '@/utils/geo'
const Blob = NodeBlob as unknown as typeof globalThis.Blob

describe('offline map coverage indicator', () => {
  beforeEach(async () => { const db = new RescueLinkDB('cov-' + Math.random()); await db.open(); setDb(db) })
  const { x, y } = tileXY(17.385, 78.4867, 14)
  const mk = async () => importTiles('Hyderabad core', [{ path: `14/${x}/${y}.png`, blob: new Blob(['a']) }, { path: `14/${x + 1}/${y}.png`, blob: new Blob(['b']) }, { path: `15/${x * 2}/${y * 2}.png`, blob: new Blob(['c']) }])
  it('reports whether a coordinate/zoom is inside an imported package', async () => {
    const p = await mk(); expect(packageCovers(p, 17.385, 78.4867, 14)).toBe(true); expect(packageCovers(p, 17.385, 78.4867, 18)).toBe(false); expect(packageCovers(p, 48.8, 2.35)).toBe(false)
    expect(coverageAt([p], 17.385, 78.4867)).toMatchObject({ covered: true, packages: ['Hyderabad core'], minZoom: 14, maxZoom: 15 }); expect(coverageAt([p], 0, 0).covered).toBe(false)
  })
  it('measures real tile coverage of a viewport from stored tiles', async () => {
    await mk(); const z14 = (await viewCoverage({ south: 17.3851, west: 78.4868, north: 17.3852, east: 78.4869 }, 14)); expect(z14).toMatchObject({ present: 1, total: 1, ratio: 1 })
    const none = await viewCoverage({ south: 40, west: 10, north: 40.01, east: 10.01 }, 14); expect(none.ratio).toBe(0)
    const z16 = await viewCoverage({ south: 17.3851, west: 78.4868, north: 17.3852, east: 78.4869 }, 16); expect(z16.ratio).toBe(0) // zoom not imported
  })
  it('no packages → zero coverage, never an exception; packages can be renamed', async () => {
    expect((await viewCoverage({ south: 0, west: 0, north: 1, east: 1 }, 10)).ratio).toBe(0)
    const p = await mk(); await renamePackage(p.id, '  City  '); expect(coverageAt([{ ...p, name: 'City' }], 17.385, 78.4867).packages).toEqual(['City']); await expect(renamePackage(p.id, '  ')).rejects.toThrow()
  })
})
