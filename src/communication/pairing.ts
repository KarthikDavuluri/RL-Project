/**
 * Wi-Fi relay pairing. The relay prints a random code at start-up and refuses devices that do not present it.
 * The code arrives through the setup QR code (`#pair=CODE`, never sent to a server as part of the page request) or is typed in Settings.
 */
import { getSetting, setSetting } from '@/database/settings'
import { allowRelayOrigin } from '@/app/networkGuard'

const TOKEN = /^[A-Za-z0-9_-]{8,64}$/
export interface StandbyRelay { origin: string; token: string }
export interface RelayConfig { token: string; standby: StandbyRelay | null }

const PRIVATE = [/^10\./, /^127\./, /^192\.168\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./]
/** Only a machine on the local network may be used as a relay. Public host names are refused. */
export function isLocalHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.local')) return true
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(host) && PRIVATE.some((r) => r.test(host))
}

/** Accepts a bare pairing code or a pairing link (`host:port/#pair=CODE`, with or without the scheme). */
export function parsePairing(input: string): { origin?: string; token: string } | null {
  const text = input.trim()
  if (TOKEN.test(text)) return { token: text }
  const m = /^(.*?)\/?#pair=([A-Za-z0-9_-]{8,64})$/.exec(text)
  if (!m) return null
  if (!m[1]) return { token: m[2] }
  try {
    const u = new URL(m[1].includes('://') ? m[1] : ['https:', '', m[1]].join('/'))
    return u.protocol === 'https:' && isLocalHost(u.hostname) ? { origin: u.origin, token: m[2] } : null
  } catch { return null }
}

const listeners = new Set<() => void>()
export function onRelayConfigChange(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } }
const changed = () => { for (const l of listeners) l() }

export async function getRelayConfig(): Promise<RelayConfig> {
  const token = await getSetting<string>('relay.token', '')
  const standby = await getSetting<StandbyRelay | null>('relay.standby', null)
  if (standby) allowRelayOrigin(standby.origin)
  return { token, standby }
}
export async function setRelayToken(input: string) {
  const p = input.trim() ? parsePairing(input) : { token: '' }
  if (!p) throw new Error('That is not a pairing code or pairing link')
  await setSetting('relay.token', p.token); changed()
}
/** `input` is the standby relay's pairing link; empty removes the standby. */
export async function setStandbyRelay(input: string) {
  if (!input.trim()) { await setSetting('relay.standby', null); changed(); return null }
  const p = parsePairing(input)
  if (!p?.origin) throw new Error('Enter the standby relay’s full pairing link, e.g. other-laptop.local:8443/#pair=CODE (local network addresses only)')
  const standby = { origin: p.origin, token: p.token }
  await setSetting('relay.standby', standby); allowRelayOrigin(standby.origin); changed()
  return standby
}

/** Reads `#pair=CODE` from the address bar (QR scan), removes it from the visible URL and history, and returns the code. */
export function takePairingFromUrl(loc: Pick<Location, 'hash' | 'pathname' | 'search'> = location, hist: Pick<History, 'replaceState' | 'state'> = history): string | null {
  const m = /^#pair=([A-Za-z0-9_-]{8,64})$/.exec(loc.hash)
  if (!m) return null
  hist.replaceState(hist.state, '', loc.pathname + loc.search)
  return m[1]
}
