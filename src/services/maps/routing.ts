/** Offline routing over imported road GeoJSON (Dijkstra on a node graph). With no road data it falls back to a straight line and says so. */
import { haversine, type LatLng } from '@/utils/geo'
export interface RouteResult { kind: 'ROAD' | 'STRAIGHT_LINE'; path: LatLng[]; distanceM: number; note?: string }
const key = (p: LatLng) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`

export class RoadGraph {
  private adj = new Map<string, { to: string; w: number }[]>()
  private pts = new Map<string, LatLng>()
  constructor(fc?: GeoJSON.FeatureCollection) { fc?.features.forEach((f) => this.addGeom(f.geometry)) }
  get size() { return this.pts.size }
  private addGeom(g: GeoJSON.Geometry | null) {
    if (!g) return
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const a: LatLng = { lat: line[i - 1][1], lng: line[i - 1][0] }, b: LatLng = { lat: line[i][1], lng: line[i][0] }
      const ka = key(a), kb = key(b); this.pts.set(ka, a); this.pts.set(kb, b)
      const w = haversine(a, b)
      this.adj.set(ka, [...(this.adj.get(ka) ?? []), { to: kb, w }]); this.adj.set(kb, [...(this.adj.get(kb) ?? []), { to: ka, w }])
    }
  }
  nearest(p: LatLng): { k: string; d: number } | null {
    let best: { k: string; d: number } | null = null
    for (const [k, q] of this.pts) { const d = haversine(p, q); if (!best || d < best.d) best = { k, d } }
    return best
  }
  shortest(from: LatLng, to: LatLng, maxSnapM = 2000): RouteResult {
    const s = this.nearest(from), t = this.nearest(to)
    const straight = (note: string): RouteResult => ({ kind: 'STRAIGHT_LINE', path: [from, to], distanceM: haversine(from, to), note })
    if (!s || !t) return straight('No offline road data imported – showing straight-line bearing and distance only.')
    if (s.d > maxSnapM || t.d > maxSnapM) return straight('Start or destination is far from imported roads – showing straight line.')
    const dist = new Map<string, number>([[s.k, 0]]), prev = new Map<string, string>(), done = new Set<string>()
    const open = new Set<string>([s.k])
    while (open.size) {
      let u = '', best = Infinity
      for (const k of open) { const d = dist.get(k)!; if (d < best) { best = d; u = k } }
      open.delete(u); if (done.has(u)) continue; done.add(u)
      if (u === t.k) break
      for (const e of this.adj.get(u) ?? []) {
        const nd = best + e.w
        if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, u); open.add(e.to) }
      }
    }
    if (!dist.has(t.k)) return straight('Roads are not connected between these points – showing straight line.')
    const path: LatLng[] = []
    for (let k: string | undefined = t.k; k; k = prev.get(k)) path.unshift(this.pts.get(k)!)
    return { kind: 'ROAD', path: [from, ...path, to], distanceM: dist.get(t.k)! + s.d + t.d }
  }
}
