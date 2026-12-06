import { useMemo, useState } from 'react'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { useApp } from '@/app/AppProvider'
import { timeAgo } from '@/utils/format'
import { Card, CardTitle, Empty, Badge } from '@/components/ui'
import { MeshGraph, MeshLegend, type GLink, type GNode, type GType } from './MeshGraph'
import type { CommNode } from '@/types'

const TYPE_OK: Record<string, true> = { CITIZEN: true, RESCUE_TEAM: true, COMMAND_CENTER: true, RELAY: true }

/** Live topology built ONLY from nodes actually heard and routes actually seen. Nothing here is simulated. */
export function TopologyView() {
  const { comm, user } = useApp()
  const [sel, setSel] = useState<string>()
  const nodes = useLive(() => getDb().communicationNodes.toArray(), []) ?? []
  const msgs = useLive(() => getDb().messages.orderBy('receivedAt').reverse().limit(150).toArray(), []) ?? []
  const selfId = comm?.nodeId ?? 'this-device'
  const selfType: GType = user?.role === 'CITIZEN' ? 'CITIZEN' : user?.role === 'RESCUE_TEAM' ? 'RESCUE_TEAM' : 'COMMAND_CENTER'
  const gnodes: GNode[] = useMemo(() => [
    { id: selfId, label: 'This device', type: selfType, state: 'ONLINE', self: true },
    ...nodes.filter((n) => n.id !== selfId).map((n) => ({ id: n.id, label: n.name, type: (n.type in TYPE_OK ? n.type : 'UNKNOWN') as GType, state: n.state as GNode['state'] })),
  ], [nodes, selfId, selfType])
  const links: GLink[] = useMemo(() => {
    const e = new Map<string, number>()
    for (const m of msgs) {
      const path = m.direction === 'IN' || m.direction === 'RELAY' ? [...m.route, selfId] : m.route
      for (let i = 1; i < path.length; i++) { if (path[i - 1] === path[i]) continue; const k = [path[i - 1], path[i]].sort().join('|'); e.set(k, (e.get(k) ?? 0) + 1) }
    }
    const ids = new Set(gnodes.map((n) => n.id)); const out = new Map<string, GLink>()
    const kindOf = (id: string): GLink['kind'] => { const t = nodes.find((n) => n.id === id)?.transports ?? []; return t.includes('LORA') ? 'LORA' : t.includes('BLUETOOTH') ? 'BLUETOOTH' : 'OBSERVED' }
    for (const n of nodes) if (n.id !== selfId && (n.hops ?? 9) <= 1) out.set([selfId, n.id].sort().join('|'), { a: selfId, b: n.id, kind: kindOf(n.id), weight: 0 }) // heard directly = direct radio neighbour
    for (const [k, n] of e) { const [a, b] = k.split('|'); if (ids.has(a) && ids.has(b)) out.set(k, { a, b, kind: out.get(k)?.kind ?? kindOf(a === selfId ? b : a), weight: n }) }
    return [...out.values()]
  }, [msgs, gnodes, nodes, selfId])
  return (
    <Card className="overflow-hidden"><CardTitle right={<span className="text-xs text-muted">{nodes.length} node(s) heard · {links.length} observed link(s)</span>}>Communication topology (live)</CardTitle>
      {nodes.length === 0 && !msgs.length ? <Empty>No other nodes have been heard yet. Connect a transport; nodes appear after HELLO beacons or relayed traffic arrive.</Empty> : (
        <div className="-mx-4 overflow-hidden border-y border-line"><MeshGraph nodes={gnodes} links={links} selected={sel} onNodeClick={(id) => setSel((s) => (s === id ? undefined : id))} label="Communication topology" /></div>)}
      <div className="mt-3"><MeshLegend extra="Rings: green online · yellow stale · dashed offline. Line thickness = observed traffic. Hover a node to see its neighbours." /></div>
      {nodes.length > 0 && <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead className="text-left text-xs text-muted uppercase"><tr><th className="py-1">Node</th><th>Type</th><th>Status</th><th>Transports</th><th>Hops</th><th>Signal</th><th>Last seen</th></tr></thead>
        <tbody>{nodes.map((n) => <tr key={n.id} className="border-t border-line"><td className="py-1.5"><div>{n.name}</div><div className="font-mono text-[11px] text-muted">{n.id}</div></td><td>{n.type}</td><td><Badge className={n.state === 'ONLINE' ? 'text-green-300' : n.state === 'STALE' ? 'text-yellow-300' : 'text-muted'}>{n.state}</Badge></td><td className="text-xs">{n.transports.join(', ') || '—'}</td><td>{n.hops ?? '—'}</td><td className="text-xs">{n.rssi !== undefined ? `${n.rssi} dBm` : '—'}</td><td className="text-xs text-muted">{timeAgo(n.lastSeen)}</td></tr>)}</tbody></table></div>}
    </Card>)
}
