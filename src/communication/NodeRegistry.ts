import type { CommNode, NodeType } from '@/types'
import { getDb } from '@/database/db'

export const STALE_AFTER_MS = 2 * 60_000
export const OFFLINE_AFTER_MS = 10 * 60_000

export interface NodeInfo { id: string; type: NodeType; name: string; transports: string[]; capabilities: string[]; lat?: number; lng?: number; rssi?: number; hops?: number; aliases?: string[]; boot?: string }

/** Tracks every node ever heard on any transport (discovery via HELLO beacons and any authenticated traffic). */
export class NodeRegistry {
  private nodes = new Map<string, CommNode>()
  constructor(private persist = true) {}
  async load() {
    if (!this.persist) return
    for (const n of await getDb().communicationNodes.toArray()) this.nodes.set(n.id, n)
  }
  /** Returns true if this is the first time the node was seen. */
  async touch(info: NodeInfo, now = Date.now()): Promise<boolean> {
    const prev = this.nodes.get(info.id)
    const node: CommNode = {
      ...prev, ...info, transports: [...new Set([...(prev?.transports ?? []), ...info.transports])],
      state: 'ONLINE', lastSeen: new Date(now).toISOString(),
    }
    this.nodes.set(info.id, node)
    if (this.persist) await getDb().communicationNodes.put(node)
    return !prev
  }
  refreshStates(now = Date.now()) {
    for (const n of this.nodes.values()) {
      const age = now - Date.parse(n.lastSeen)
      n.state = age > OFFLINE_AFTER_MS ? 'OFFLINE' : age > STALE_AFTER_MS ? 'STALE' : 'ONLINE'
    }
  }
  markOffline(id: string) { const n = this.nodes.get(id); if (n) n.state = 'OFFLINE' }
  get(id: string) { return this.nodes.get(id) }
  all(): CommNode[] { this.refreshStates(); return [...this.nodes.values()] }
  /** Neighbours currently considered reachable. */
  online(): CommNode[] { return this.all().filter((n) => n.state !== 'OFFLINE') }
  commandNodes(): CommNode[] { return this.online().filter((n) => n.type === 'COMMAND_CENTER') }
}
