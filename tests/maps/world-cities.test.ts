import { describe, expect, it } from 'vitest'
import { WORLD_CITIES } from '@/data/worldCities'
import { cityLabel, findCity, pickCityLabels } from '@/services/maps/cities'
import { unwrapRing } from '@/services/maps/worldBasemap'

const flat = (c: { lat: number; lng: number }) => ({ x: c.lng * 20, y: -c.lat * 20 })

describe('offline world cities', () => {
  it('covers every inhabited continent, not just Hyderabad', () => {
    for (const name of ['Hyderabad', 'Tokyo', 'London', 'Cairo', 'New York', 'Sao Paulo', 'Sydney']) expect(findCity(name)?.name).toBe(name)
    expect(WORLD_CITIES.length).toBeGreaterThan(300)
    expect(new Set(WORLD_CITIES.map((c) => c.country)).size).toBeGreaterThan(150)
  })
  it('has valid, unique entries', () => {
    for (const c of WORLD_CITIES) {
      expect(c.name).toBeTruthy()
      expect(Math.abs(c.lat)).toBeLessThanOrEqual(90)
      expect(Math.abs(c.lng)).toBeLessThanOrEqual(180)
    }
    expect(new Set(WORLD_CITIES.map(cityLabel)).size).toBe(WORLD_CITIES.length)
  })
  it('finds by full label or the start of a name, and gives nothing for unknown text', () => {
    expect(findCity('paris, france')?.country).toBe('France')
    expect(findCity('  vijaya ')?.name).toBe('Vijayawada')
    expect(findCity('zzzz')).toBeNull()
    expect(findCity('a')).toBeNull()
  })
  it('shows only major cities zoomed out, more when zoomed in, none at street level', () => {
    const far = pickCityLabels(WORLD_CITIES, 2, flat)
    expect(far.length).toBeGreaterThan(20)
    expect(far.every((c) => c.major)).toBe(true)
    expect(pickCityLabels(WORLD_CITIES, 6, flat).some((c) => !c.major)).toBe(true)
    expect(pickCityLabels(WORLD_CITIES, 13, flat)).toEqual([])
  })
  it('never stacks two labels on top of each other', () => {
    const same = pickCityLabels(WORLD_CITIES.slice(0, 5), 6, () => ({ x: 0, y: 0 }))
    expect(same).toHaveLength(1)
  })
})

describe('country outlines at the date line', () => {
  it('keeps a ring continuous instead of jumping across the map', () => {
    expect(unwrapRing([[179, 65], [-179, 66], [-178, 64], [179, 65]])).toEqual([[179, 65], [181, 66], [182, 64], [179, 65]])
  })
  it('leaves the polar outline of Antarctica as stored', () => {
    const polar = [[180, -90], [-180, -90], [-180, -84]]
    expect(unwrapRing(polar)).toBe(polar)
  })
})
