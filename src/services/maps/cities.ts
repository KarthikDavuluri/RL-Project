/** City names on the offline map: which to label at a zoom, and finding one by name. No network. */
import { WORLD_CITIES, type City } from '@/data/worldCities'

export const cityLabel = (c: City) => `${c.name}, ${c.country}`

/** Exact label or city name first, otherwise the first city whose name starts with the text. */
export function findCity(text: string, cities: City[] = WORLD_CITIES): City | null {
  const q = text.trim().toLowerCase()
  if (q.length < 2) return null
  return cities.find((c) => cityLabel(c).toLowerCase() === q || c.name.toLowerCase() === q) ?? cities.find((c) => c.name.toLowerCase().startsWith(q)) ?? null
}

/**
 * Cities to label: only major ones when zoomed far out, and never two labels on top of each other.
 * `project` gives a city's position in screen pixels.
 */
export function pickCityLabels(cities: City[], zoom: number, project: (c: City) => { x: number; y: number }): City[] {
  if (zoom < 2 || zoom > 11) return [] // street level has its own names
  const taken: { x: number; y: number; w: number }[] = [], out: City[] = []
  const ordered = [...cities].sort((a, b) => Number(b.major) - Number(a.major))
  for (const c of ordered) {
    if (zoom < 4 && !c.major) continue
    const p = project(c), w = c.name.length * 6.5 + 12
    if (taken.some((t) => Math.abs(t.y - p.y) < 15 && p.x < t.x + t.w && t.x < p.x + w)) continue
    taken.push({ x: p.x, y: p.y, w }); out.push(c)
  }
  return out
}
