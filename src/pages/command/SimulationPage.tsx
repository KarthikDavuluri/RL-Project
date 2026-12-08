import { useMemo, useRef, useState } from 'react'
import { FlaskConical, Zap, Waves, Plug, Users, Split, RotateCcw, Play, Send } from 'lucide-react'
import { Simulation, SimOperations, type SimSnapshot } from '@/services/simulation/engine'
import { Button, Card, CardTitle, Badge, Select, Empty } from '@/components/ui'
import { MeshGraph, MeshLegend, type GNode, type GLink } from '@/components/communication/MeshGraph'
import type { Severity } from '@/types'
import { cn } from '@/utils/cn'

const WEST = ['citizen-1', 'citizen-2', 'citizen-3', 'relay-1', 'relay-2']
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
interface Scenario { id: string; name: string; blurb: string; icon: typeof Zap; run: (s: Simulation, send: (from: string, sev?: Severity) => Promise<void>) => Promise<void> }
const SCENARIOS: Scenario[] = [
  { id: 'quake', name: 'Earthquake', blurb: 'Central relay-4 collapses; three citizens send CRITICAL SOS.', icon: Zap,
    run: async (s, send) => { s.reset(); s.setNodeUp('relay-4', false); for (const c of ['citizen-1', 'citizen-3', 'citizen-5']) await send(c) } },
  { id: 'flood', name: 'Flood', blurb: 'Two relays drown, 25% radio loss. Does the mesh still deliver?', icon: Waves,
    run: async (s, send) => { s.reset(); s.lossRate = 0.25; s.setNodeUp('relay-5', false); s.setNodeUp('relay-7', false); for (const c of ['citizen-4', 'citizen-6', 'citizen-2']) await send(c, 'HIGH') } },
  { id: 'blackout', name: 'Power blackout', blurb: 'The north relays lose power; traffic must route around them.', icon: Plug,
    run: async (s, send) => { s.reset(); s.setNodeUp('relay-3', false); s.setNodeUp('relay-6', false); for (const c of ['citizen-5', 'citizen-1']) await send(c) } },
  { id: 'mass', name: 'Mass casualty', blurb: 'Every citizen sends an SOS at once — watch dedup and relaying.', icon: Users,
    run: async (s, send) => { s.reset(); for (let i = 1; i <= 6; i++) await send(`citizen-${i}`, i % 2 ? 'CRITICAL' : 'HIGH') } },
  { id: 'split', name: 'Network split', blurb: 'The west side is cut off, then the partition heals.', icon: Split,
    run: async (s, send) => { s.reset(); s.partition(WEST, false); await send('citizen-2'); await wait(500); s.partition(WEST, true); await send('citizen-2') } },
]

export default function SimulationPage() {
  const sim = useRef(Simulation.city()); const ops = useRef(new SimOperations(sim.current))
  const [snap, setSnap] = useState<SimSnapshot>(sim.current.snapshot()); const [src, setSrc] = useState('citizen-1'), [sev, setSev] = useState<Severity>('CRITICAL')
  const [path, setPath] = useState<string[]>([]); const [trace, setTrace] = useState<[string, string][]>([])
  const [sel, setSel] = useState<string>(); const [busy, setBusy] = useState(false), [scenario, setScenario] = useState<string>(), [, bump] = useState(0)
  const s = sim.current
  const refresh = () => { ops.current.receiveAll(); setSnap(s.snapshot()); bump((n) => n + 1) }
  const one = async (from: string, sv: Severity = sev) => { const r = await s.sendSOS(from, sv); setPath(r.delivered ? r.path : [from]); setTrace(r.trace ?? []); refresh(); await wait(900) }
  const run = async (fn: () => void | Promise<void>) => { setBusy(true); try { await fn() } finally { setBusy(false); refresh() } }
  const gnodes: GNode[] = useMemo(() => snap.nodes.map((n) => ({ id: n.id, label: n.id, type: n.type, state: n.up ? 'ONLINE' : 'OFFLINE', x: n.x, y: n.y })), [snap.nodes])
  const glinks: GLink[] = snap.links.map((l) => ({ a: l.a, b: l.b, kind: l.kind, up: l.up }))
  const sources = snap.nodes.filter((n) => n.type === 'CITIZEN' || n.type === 'RESCUE_TEAM')
  const st = snap.stats; const done = snap.results.filter((r) => r.delivered); const rate = snap.results.length ? Math.round((done.length / snap.results.length) * 100) : null
  const avgHops = done.length ? (done.reduce((a, r) => a + r.hops, 0) / done.length).toFixed(1) : '—'
  const node = sel ? snap.nodes.find((n) => n.id === sel) : undefined
  const downCount = snap.nodes.filter((n) => !n.up).length, downLinks = snap.links.filter((l) => !l.up).length
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border-2 border-dashed border-violet/60 bg-violet/10 p-3 text-center text-sm font-semibold tracking-wide text-violet-200"><FlaskConical className="mr-2 inline" size={16} />Disaster Simulator (Virtual Nodes) · SIMULATION MODE — virtual nodes only. Nothing here is saved to the operational database or sent over any real transport.</div>

      <div className="grid gap-4 xl:grid-cols-[1fr_330px]">
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4"><CardTitle>Virtual city mesh</CardTitle>
            <div className="mb-3 flex gap-1.5 text-xs"><Badge>{snap.nodes.length} nodes</Badge><Badge>{snap.links.length} links</Badge>{downCount > 0 && <Badge className="border-sev-critical/50 text-red-300">{downCount} down</Badge>}{downLinks > 0 && <Badge className="border-sev-medium/50 text-yellow-300">{downLinks} links cut</Badge>}</div></div>
          <MeshGraph nodes={gnodes} links={glinks} path={path} trace={trace} selected={sel} onNodeClick={(id) => setSel((x) => (x === id ? undefined : id))} className="h-[28rem] w-full" label="Simulated mesh topology" />
          <div className="space-y-2 px-4 py-3">
            <MeshLegend extra="Click a node to fail or restore it. White line = delivered route, orange = every link the flood tried." />
            {node && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2 text-sm"><b>{node.id}</b><span className="text-muted">{node.type.replace('_', ' ').toLowerCase()}</span><Badge className={node.up ? 'text-green-300' : 'text-red-300'}>{node.up ? 'up' : 'failed'}</Badge>
              <Button size="sm" variant={node.up ? 'danger' : 'secondary'} disabled={busy} onClick={() => run(() => s.setNodeUp(node.id, !node.up))}>{node.up ? 'Fail this node' : 'Restore this node'}</Button>
              {(node.type === 'CITIZEN') && <Button size="sm" disabled={busy || !node.up} onClick={() => run(() => one(node.id))}><Send size={14} />Send SOS from here</Button>}</div>}
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="space-y-3"><CardTitle>Send SOS</CardTitle>
            <div className="flex gap-2"><Select value={src} onChange={(e) => setSrc(e.target.value)} aria-label="Source node">{sources.map((c) => <option key={c.id}>{c.id}</option>)}</Select>
              <Select value={sev} onChange={(e) => setSev(e.target.value as Severity)} aria-label="Severity" className="w-32">{(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Severity[]).map((x) => <option key={x}>{x}</option>)}</Select></div>
            <div className="flex gap-2"><Button className="flex-1" disabled={busy} onClick={() => run(() => one(src))}>Generate SOS</Button><Button variant="secondary" disabled={busy} onClick={() => run(async () => { for (let i = 0; i < 5; i++) await one(src) })}>×5</Button></div>
            <label className="block text-sm">TTL: <b>{snap.ttl}</b><input type="range" min={1} max={8} value={snap.ttl} onChange={(e) => { s.ttl = +e.target.value; refresh() }} className="w-full accent-[#ff5a2c]" aria-label="TTL" /></label>
            <label className="block text-sm">Radio loss: <b>{Math.round(s.lossRate * 100)}%</b><input type="range" min={0} max={80} value={s.lossRate * 100} onChange={(e) => { s.lossRate = +e.target.value / 100; refresh() }} className="w-full accent-[#ff5a2c]" aria-label="Link loss" /></label>
            <div className="grid grid-cols-2 gap-2"><Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => s.disconnectKind('BLUETOOTH', false))}>Bluetooth down</Button><Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => s.disconnectKind('BLUETOOTH', true))}>Bluetooth up</Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => s.disconnectKind('LORA', false))}>LoRa down</Button><Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => s.disconnectKind('LORA', true))}>LoRa up</Button></div>
            <Button variant="ghost" size="sm" onClick={() => { s.reset(); ops.current.lifecycle.clear(); setPath([]); setTrace([]); setSel(undefined); setScenario(undefined); refresh() }}><RotateCcw size={14} />Reset simulation</Button></Card>
        </div>
      </div>

      <Card><CardTitle>Disaster scenarios</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{SCENARIOS.map((sc) => (
          <button key={sc.id} disabled={busy} onClick={() => { setScenario(sc.id); void run(() => sc.run(s, (f, v) => one(f, v))) }}
            className={cn('lift group rounded-3xl border bg-surface p-4 text-left hover:border-accent/60 hover:bg-white/5 disabled:opacity-50', scenario === sc.id ? 'border-accent' : 'border-line')}>
            <sc.icon className="mb-2 text-accent" size={20} /><div className="font-medium">{sc.name}</div><p className="mt-1 text-xs text-muted">{sc.blurb}</p>
            <span className="mt-3 inline-flex items-center gap-1 text-xs text-accent"><Play size={12} />Run</span></button>))}</div></Card>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {([['Generated', st.generated], ['Relayed', st.relayed], ['Received', st.received], ['Dropped', st.dropped], ['Acknowledged', st.acknowledged]] as const).map(([l, v]) => <div key={l} className="rounded-xl border border-line bg-surface px-3 py-2"><div className="text-[11px] text-muted uppercase">{l}</div><div className="text-2xl font-semibold tabular-nums">{v}</div></div>)}
        <div className="rounded-xl border border-line bg-surface px-3 py-2"><div className="text-[11px] text-muted uppercase">Delivery rate</div><div className="text-2xl font-semibold tabular-nums">{rate === null ? '—' : `${rate}%`}</div></div>
        <div className="rounded-xl border border-line bg-surface px-3 py-2"><div className="text-[11px] text-muted uppercase">Avg hops</div><div className="text-2xl font-semibold tabular-nums">{avgHops}</div></div>
      </div>
      {!!Object.keys(st.droppedBy).length && <div className="flex flex-wrap gap-2 text-xs">{Object.entries(st.droppedBy).map(([k, v]) => <Badge key={k}>{k}: {v}</Badge>)}</div>}

      <Card><CardTitle>Messages (simulated)</CardTitle>{snap.results.length ? <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted uppercase"><tr><th className="p-2">From</th><th>Path</th><th>Hops</th><th>TTL left</th><th>Delivery</th><th>Ack</th><th>Command ops</th></tr></thead>
        <tbody>{[...snap.results].reverse().slice(0, 15).map((r) => { const l = ops.current.lifecycle.get(r.messageId); return <tr key={r.messageId} className="cursor-pointer border-t border-line hover:bg-white/5" onClick={() => { setPath(r.delivered ? r.path : [r.from]); setTrace(r.trace ?? []) }}>
          <td className="p-2">{r.from}</td><td className="text-xs">{r.path.join(' → ')}</td><td>{r.hops}</td><td>{r.ttlLeft}</td><td className={r.delivered ? 'text-green-300' : 'text-red-300'}>{r.delivered ? `${r.deliveryMs} ms` : `dropped (${r.dropReason ?? '?'})`}</td><td>{r.acked ? '✓' : '—'}</td>
          <td>{r.delivered ? <span className="flex items-center gap-1 text-xs">{l}{l === 'RECEIVED' && <button className="text-accent" onClick={(e) => { e.stopPropagation(); ops.current.assign(r.messageId); refresh() }}>assign</button>}{l === 'TEAM_ASSIGNED' && <button className="text-accent" onClick={(e) => { e.stopPropagation(); ops.current.complete(r.messageId); refresh() }}>complete</button>}</span> : '—'}</td></tr> })}</tbody></table></div> : <Empty>Run a scenario or generate an SOS to watch it propagate.</Empty>}</Card>
      <Card><CardTitle>Event log</CardTitle><ul className="max-h-32 overflow-y-auto font-mono text-xs text-muted">{snap.log.slice().reverse().map((l, i) => <li key={i}>{l}</li>)}</ul></Card>
    </div>)
}
