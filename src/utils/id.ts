/** Collision-resistant IDs generated fully offline. */
export function uid(prefix = ''): string {
  const c = globalThis.crypto as Crypto
  const core = typeof c.randomUUID === 'function'
    ? c.randomUUID()
    : Array.from(c.getRandomValues(new Uint8Array(16)), (b: number) => b.toString(16).padStart(2, '0')).join('')
  return prefix ? `${prefix}-${core}` : core
}
/** Short human-readable emergency ID, e.g. EMG-7F3A9C21 (still 32 bits of randomness + time component). */
export function emergencyId(): string {
  const r = globalThis.crypto.getRandomValues(new Uint8Array(4))
  const hex = Array.from(r, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  return `EMG-${Date.now().toString(36).toUpperCase()}-${hex}`
}
export const nowIso = () => new Date().toISOString()
