import { preferGoogle } from '@/services/maps/google'
import { allowedForMaps } from '@/app/networkGuard'

describe('online map selection', () => {
  it('uses Google only with a key, while online and not failed', () => {
    expect(preferGoogle('k', true, false)).toBe(true)
    expect(preferGoogle('', true, false)).toBe(false)
    expect(preferGoogle('k', false, false)).toBe(false)
    expect(preferGoogle('k', true, true)).toBe(false)
  })
  it('network guard stays closed without a key and opens only Google hosts with one', () => {
    const g = new URL('https://maps.googleapis.com/x')
    expect(allowedForMaps(g, '')).toBe(false); expect(allowedForMaps(g, 'k')).toBe(true)
    for (const u of ['https://example.com', 'https://evilgoogleapis.com', 'http://maps.googleapis.com']) expect(allowedForMaps(new URL(u), 'k')).toBe(false)
  })
})
