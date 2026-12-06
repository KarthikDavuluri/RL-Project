import { importTiles, getTileBlob, parseTilePath, deletePackage } from '@/services/maps/tiles'
import { importGeoJson } from '@/services/maps/geojsonImport'
import { RoadGraph } from '@/services/maps/routing'
import { RescueLinkDB, setDb, getDb } from '@/database/db'
import { vi } from 'vitest'
import { Blob as NodeBlob } from 'node:buffer'
// jsdom's Blob is not structured-cloneable by fake-indexeddb; real browsers store Blobs natively.
const Blob = NodeBlob as unknown as typeof globalThis.Blob

const readBlob = (b: Blob) => b.text()
describe('offline maps', () => {
  beforeEach(async () => { const db = new RescueLinkDB('maps-' + Math.random()); await db.open(); setDb(db) })
  it('tiles load from local storage and make NO network request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network used!'))
    const pkg = await importTiles('t', [{ path: 'tiles/14/11000/7000.png', blob: new Blob(['A']) }, { path: 'tiles/15/22000/14000.png', blob: new Blob(['B']) }])
    expect(pkg).toMatchObject({ tileCount: 2, minZoom: 14, maxZoom: 15 }); expect(pkg.bounds).toHaveLength(4)
    expect(await readBlob((await getTileBlob(14, 11000, 7000))!)).toBe('A'); expect(await getTileBlob(14, 1, 1)).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled(); fetchSpy.mockRestore()
  })
  it('rejects packages with no tiles; parses z/x/y paths', async () => {
    await expect(importTiles('x', [{ path: 'readme.txt', blob: new Blob(['']) }])).rejects.toThrow(/No tiles/); expect(parseTilePath('a/b/3/4/5.PNG')).toMatchObject({ z: 3, x: 4, y: 5 })
  })
  it('deleting a package removes its tiles', async () => { const p = await importTiles('t', [{ path: '1/0/0.png', blob: new Blob(['A']) }]); await deletePackage(p.id); expect(await getDb().mapTiles.count()).toBe(0) })
  it('imports GeoJSON shelters/hospitals/zones/roads and validates structure', async () => {
    const fc = { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { kind: 'shelter', name: 'S' }, geometry: { type: 'Point', coordinates: [78.4, 17.3] } }, { type: 'Feature', properties: { kind: 'hospital', name: 'H' }, geometry: { type: 'Point', coordinates: [78.5, 17.4] } },
      { type: 'Feature', properties: { kind: 'zone', name: 'Z' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }, { type: 'Feature', properties: { kind: 'road' }, geometry: { type: 'LineString', coordinates: [[78.4, 17.3], [78.5, 17.4]] } }, { type: 'Feature', properties: { kind: 'shelter' }, geometry: { type: 'Point', coordinates: [999, 999] } }] }
    expect(await importGeoJson('p', fc)).toMatchObject({ shelters: 1, hospitals: 1, zones: 1, roads: 1 }); await expect(importGeoJson('bad', { nope: true })).rejects.toThrow()
  })
  it('routes over imported roads (Dijkstra) and falls back to labelled straight line without roads', () => {
    const g = new RoadGraph({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [0, 0.01], [0.01, 0.01], [0.01, 0]] } }, { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [0.01, 0]] } }] })
    const r = g.shortest({ lat: 0, lng: 0 }, { lat: 0, lng: 0.01 }); expect(r.kind).toBe('ROAD'); expect(r.distanceM).toBeGreaterThan(1000); expect(r.distanceM).toBeLessThan(1200)
    const none = new RoadGraph().shortest({ lat: 0, lng: 0 }, { lat: 1, lng: 1 }); expect(none.kind).toBe('STRAIGHT_LINE'); expect(none.note).toMatch(/No offline road data/)
  })
})
