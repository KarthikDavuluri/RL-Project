import { RescueLinkDB, setDb } from '@/database/db'
import { CommunicationManager } from '@/communication/CommunicationManager'
import { BaseTransport, type SendResult, type TransportCapabilities } from '@/communication/TransportInterface'
import { MemoryDedup, DbDedup } from '@/communication/MessageDeduplication'
import { NodeRegistry } from '@/communication/NodeRegistry'
import { installInboundHandlers } from '@/services/inbound'
import { generateNetworkKeyBytes, provisionKey } from '@/communication/MessageEncryption'
import type { NodeType } from '@/types'

let n = 0
/** Test-only transport that records frames; it is explicitly NOT a radio. */
export class CaptureTransport extends BaseTransport {
  readonly id = 'local' as const
  sent: Uint8Array[] = []
  fail = false
  /** Test double standing in for a physical radio. Set false to model the same-device dev channel. */
  physical = true
  async initialize() { this.setStatus({ state: 'DISCONNECTED', detail: 'test' }) }
  async connect() { this.setStatus({ state: 'CONNECTED', detail: 'test capture', hardwareVerified: false }) }
  async disconnect() { this.setStatus({ state: 'DISCONNECTED', detail: 'test' }) }
  async send(f: Uint8Array): Promise<SendResult> { if (this.fail) return { ok: false, error: 'radio busy' }; this.sent.push(f); return { ok: true } }
  inject(f: Uint8Array) { this.emit(f) }
  getCapabilities(): TransportCapabilities { return { id: 'local', label: 'capture', mtu: 65535, broadcast: true, providesSignalInfo: false, physicalRadio: this.physical, driverImplemented: true, requirements: [] } }
}
export interface TestNode { db: RescueLinkDB; comm: CommunicationManager; tr: CaptureTransport; use(): void }
export async function makeNode(type: NodeType, opts: { aliases?: string[]; key?: Uint8Array | null; nodeId?: string; connect?: boolean; dbDedup?: boolean; requireSignature?: boolean; allowUnverifiedSos?: boolean } = {}): Promise<TestNode> {
  const db = new RescueLinkDB(`test-${type}-${++n}-${Math.random().toString(36).slice(2)}`)
  await db.open(); setDb(db)
  const nodeId = opts.nodeId ?? `${type.toLowerCase()}-${n}`
  await db.applicationSettings.put({ key: 'node.id', value: nodeId, updatedAt: '' }) // identity/cert are bound to this id
  if (opts.key) await provisionKey(opts.key)
  const tr = new CaptureTransport(); await tr.initialize(); if (opts.connect !== false) await tr.connect()
  const comm = new CommunicationManager({ nodeId, nodeType: type, name: type, transports: [tr], aliases: () => opts.aliases ?? [], dedup: opts.dbDedup ? new DbDedup() : new MemoryDedup(), registry: new NodeRegistry(false), persistRoutes: false, requireSignature: opts.requireSignature, allowUnverifiedSos: opts.allowUnverifiedSos })
  installInboundHandlers(comm)
  return { db, comm, tr, use: () => setDb(db) }
}
export const newKey = () => generateNetworkKeyBytes()
export async function deliverAll(from: TestNode, to: TestNode) {
  const frames = from.tr.sent.splice(0)
  to.use()
  for (const f of frames) await to.comm.onFrame('local', f)
  return frames.length
}
