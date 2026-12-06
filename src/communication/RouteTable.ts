/**
 * Learned routes with lifecycle management.
 *  - Multiple candidate next hops per destination (concrete node ids AND logical addresses: `command-center`, `team:<id>`).
 *  - Learned passively from route histories ("traffic from X reached me via neighbour N") and confirmed when an ACK returns over that hop.
 *  - FRESH  (confirmed < 3 min)  → used for directed forwarding.
 *  - STALE  (3–10 min)           → NOT used; the next message floods (controlled rediscovery) and the returning ACK/route history re-teaches the path.
 *  - EXPIRED (> 10 min)          → removed.
 *  - A hop that fails twice (retry needed because no ACK arrived) is banned for 5 min and the next candidate is used.
 * Hints are an optimisation only: retransmissions flood, CRITICAL SOS never relies on a hint, so wrong/stale routes cost latency, never delivery.
 */
import { getDb } from '@/database/db'

export interface RouteEntry { key: string; destination: string; nextHop: string; hops: number; updatedAt: number; confirmedAt: number; failures: number; bannedUntil?: number }
export const ROUTE_STALE_MS = 3 * 60_000
export const ROUTE_TTL_MS = 10 * 60_000
export const ROUTE_FAIL_LIMIT = 2
export const ROUTE_BAN_MS = 5 * 60_000
export type RouteState = 'NONE' | 'FRESH' | 'STALE' | 'EXPIRED'
const BROADCAST = '*'
const k = (d: string, n: string) => `${d}|${n}`

export class RouteTable {
  private map = new Map<string, RouteEntry>()
  constructor(private persist = true) {}
  async load() { if (this.persist) for (const r of await getDb().routeEntries.toArray()) this.map.set(r.key, r) }
  private save(e: RouteEntry) { if (this.persist) void getDb().routeEntries.put(e).catch(() => undefined) }
  private drop(key: string) { this.map.delete(key); if (this.persist) void getDb().routeEntries.delete(key).catch(() => undefined) }

  /** Learn (or refresh) "to reach `destination`, hand it to `nextHop`". Shorter routes win; a longer route only replaces a stale/banned one. */
  learn(destination: string, nextHop: string, hops: number, now = Date.now()): boolean {
    if (destination === BROADCAST || !nextHop) return false
    const key = k(destination, nextHop); const cur = this.map.get(key)
    const e: RouteEntry = cur ? { ...cur, hops: Math.min(cur.hops, hops), updatedAt: now, confirmedAt: Math.max(cur.confirmedAt, now) } : { key, destination, nextHop, hops, updatedAt: now, confirmedAt: now, failures: 0 }
    if (cur && now < (cur.bannedUntil ?? 0)) return false // don't re-learn a banned hop from passive observation
    this.map.set(key, e); this.save(e); return true
  }
  /** An ACK came back for traffic we sent via this hop: strongest evidence the route works. */
  confirm(destination: string, nextHop: string, now = Date.now()) {
    const e = this.map.get(k(destination, nextHop)); if (!e) return
    const c = { ...e, confirmedAt: now, updatedAt: now, failures: 0, bannedUntil: undefined }; this.map.set(e.key, c); this.save(c)
  }
  /** Directed delivery got no ACK: count a failure; ban after ROUTE_FAIL_LIMIT. */
  reportFailure(destination: string, nextHop: string, now = Date.now()) {
    const e = this.map.get(k(destination, nextHop)); if (!e) return
    const c = { ...e, failures: e.failures + 1, bannedUntil: e.failures + 1 >= ROUTE_FAIL_LIMIT ? now + ROUTE_BAN_MS : e.bannedUntil }; this.map.set(e.key, c); this.save(c)
  }
  private candidates(destination: string, now: number) {
    return [...this.map.values()].filter((e) => e.destination === destination && now - e.confirmedAt < ROUTE_TTL_MS && now >= (e.bannedUntil ?? 0))
  }
  state(destination: string, now = Date.now()): RouteState {
    const all = [...this.map.values()].filter((e) => e.destination === destination); if (!all.length) return 'NONE'
    const live = this.candidates(destination, now); if (!live.length) return all.some((e) => now - e.confirmedAt < ROUTE_TTL_MS) ? 'STALE' : 'EXPIRED'
    return live.some((e) => now - e.confirmedAt < ROUTE_STALE_MS) ? 'FRESH' : 'STALE'
  }
  /** Best FRESH next hop, or undefined (→ flood / rediscover). */
  nextHopFor(destination: string, now = Date.now()): string | undefined {
    return this.candidates(destination, now).filter((e) => now - e.confirmedAt < ROUTE_STALE_MS)
      .sort((a, b) => a.hops - b.hops || b.confirmedAt - a.confirmedAt || a.failures - b.failures)[0]?.nextHop
  }
  /** Remove expired entries (called periodically). */
  prune(now = Date.now()) { for (const e of [...this.map.values()]) if (now - e.confirmedAt >= ROUTE_TTL_MS) this.drop(e.key); return this.map.size }
  forget(destination: string) { for (const e of [...this.map.values()]) if (e.destination === destination) this.drop(e.key) }
  all(now = Date.now()): (RouteEntry & { state: RouteState })[] {
    return [...this.map.values()].filter((e) => now - e.confirmedAt < ROUTE_TTL_MS).map((e) => ({ ...e, state: (now >= (e.bannedUntil ?? 0) ? (now - e.confirmedAt < ROUTE_STALE_MS ? 'FRESH' : 'STALE') : 'STALE') as RouteState }))
  }
}
