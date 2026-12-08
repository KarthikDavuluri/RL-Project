/**
 * Runtime offline guard. Any fetch/XHR to a different origin is blocked and recorded, so the app can PROVE it makes
 * no external requests. Same-origin requests (app shell, bundled data) are allowed.
 */
import { GOOGLE_MAPS_KEY } from '@/config'
export interface Violation { url: string; at: number; via: 'fetch' | 'xhr' | 'beacon' }
const violations: Violation[] = []
let installed = false
/** Only when the owner configured a Google Maps key: the map script's own requests to Google are let through. Everything else stays blocked. */
const GOOGLE_HOST = /(^|\.)(googleapis\.com|gstatic\.com|google\.com|ggpht\.com|googleusercontent\.com)$/
export const allowedForMaps = (x: URL, key: string) => !!key && x.protocol === 'https:' && GOOGLE_HOST.test(x.hostname)
/** The one standby relay the user configured (a local-network address, validated by the pairing code that stores it). */
const relayOrigins = new Set<string>()
export const allowRelayOrigin = (origin: string) => { relayOrigins.add(origin) }
const external = (u: string) => { try { const x = new URL(u, globalThis.location?.href ?? 'http://localhost'); return /^https?:$/.test(x.protocol) && !relayOrigins.has(x.origin) && !allowedForMaps(x, GOOGLE_MAPS_KEY) && x.origin !== (globalThis.location?.origin ?? 'http://localhost') } catch { return false } }
export function installNetworkGuard() {
  if (installed || typeof window === 'undefined') return
  installed = true
  const f = window.fetch?.bind(window)
  if (f) window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    if (external(url)) { violations.push({ url, at: Date.now(), via: 'fetch' }); return Promise.reject(new TypeError('RescueLink offline guard: external request blocked')) }
    return f(input, init)
  }
  const open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    if (external(String(url))) { violations.push({ url: String(url), at: Date.now(), via: 'xhr' }); throw new Error('RescueLink offline guard: external request blocked') }
    return (open as (...a: unknown[]) => void).call(this, method, url, ...rest)
  } as typeof open
  const sb = navigator.sendBeacon?.bind(navigator)
  if (sb) navigator.sendBeacon = (url: string | URL, d?: BodyInit | null) => { if (external(String(url))) { violations.push({ url: String(url), at: Date.now(), via: 'beacon' }); return false } return sb(url, d) }
}
export const getViolations = () => [...violations]
export const clearViolations = () => { violations.length = 0 }
export const isExternalUrl = external
