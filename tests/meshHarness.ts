import { makeNode, type TestNode } from './helpers'
import type { NodeType } from '@/types'
import { initAuthority, type CertRole } from '@/security/identity'
import { installKey, generateRaw } from '@/security/keyring'
import { createEnrolmentRequest, issueProvisioningBundle, importProvisioningBundle } from '@/security/provisioning'

/** Wires several isolated nodes (each with its own DB) together with controllable links. Not a radio: a test double. */
export class Mesh {
  nodes = new Map<string, TestNode>(); private links = new Set<string>(); delivered = 0
  async add(id: string, type: NodeType, key: Uint8Array | null, aliases: string[] = [], requireSignature = false, allowUnverifiedSos = false) { const n = await makeNode(type, { key, nodeId: id, aliases, requireSignature, allowUnverifiedSos }); this.nodes.set(id, n); return n }
  private k = (a: string, b: string) => [a, b].sort().join('|')
  link(a: string, b: string) { this.links.add(this.k(a, b)) }
  cut(a: string, b: string) { this.links.delete(this.k(a, b)) }
  neighbours(id: string) { return [...this.links].map((l) => l.split('|')).filter((p) => p.includes(id)).map((p) => (p[0] === id ? p[1] : p[0])) }
  /** Securely provision `others` from the authority node the way the UI does: enrol request → bundle → fingerprint-confirmed import. */
  async secure(authorityId: string, others: Record<string, CertRole>) {
    const a = this.nodes.get(authorityId)!; a.use(); const trust = await initAuthority({ name: authorityId }); await installKey(generateRaw(), 1)
    for (const [id, role] of Object.entries(others)) {
      const d = this.nodes.get(id)!; d.use(); const req = await createEnrolmentRequest(id)
      a.use(); const { code } = await issueProvisioningBundle(req, role)
      d.use(); await importProvisioningBundle(code, trust.fingerprint)
    }
    return trust
  }
  /** Frames matching `drop` are lost in transit (lost-ACK / lossy-link tests). */
  drop: ((from: string, to: string, f: Uint8Array) => boolean) | null = null
  /** Run send/receive rounds at virtual time `now` until no node has anything left to transmit. */
  async pump(now = Date.now(), maxRounds = 40) {
    // finish background work (flushes started by createSOS/send) on the DB it belongs to BEFORE switching databases — the app has one DB, the harness fakes several
    for (const n of this.nodes.values()) { n.use(); await n.comm.idle() }
    for (let r = 0; r < maxRounds; r++) {
      let moved = 0
      for (const [id, n] of this.nodes) {
        n.use(); await n.comm.flush(now); await n.comm.idle()
        const frames = n.tr.sent.splice(0)
        for (const f of frames) for (const nb of this.neighbours(id)) { if (this.drop?.(id, nb, f)) continue; const t = this.nodes.get(nb)!; t.use(); await t.comm.onFrame('local', f); await t.comm.idle(); moved++; this.delivered++ }
      }
      if (!moved) return r
    }
    return maxRounds
  }
}
