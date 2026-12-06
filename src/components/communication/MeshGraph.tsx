import { useMemo, useState } from 'react'
import { Users, Radio, RadioTower, LifeBuoy, CircleHelp } from 'lucide-react'

export type GType = 'CITIZEN' | 'RESCUE_TEAM' | 'COMMAND_CENTER' | 'RELAY' | 'UNKNOWN'
export type GState = 'ONLINE' | 'STALE' | 'OFFLINE'
export interface GNode { id: string; label: string; type: GType; state: GState; x?: number; y?: number; self?: boolean }
export interface GLink { a: string; b: string; kind?: 'BLUETOOTH' | 'LORA' | 'OBSERVED'; up?: boolean; weight?: number }

export const TYPE_COLOR: Record<GType, string> = { CITIZEN: '#38bdf8', RESCUE_TEAM: '#22c55e', COMMAND_CENTER: '#ff5a2c', RELAY: '#a78bfa', UNKNOWN: '#6b7280' }
const STATE_COLOR: Record<GState, string> = { ONLINE: '#22c55e', STALE: '#eab308', OFFLINE: '#ef4444' }
const ICON = { CITIZEN: Users, RESCUE_TEAM: LifeBuoy, COMMAND_CENTER: RadioTower, RELAY: Radio, UNKNOWN: CircleHelp } as const
const W = 1000, H = 600, PAD = 70

/** Deterministic force-directed layout (repulsion + springs + gravity). `self` is pinned to the centre. */
function forceLayout(nodes: GNode[], links: GLink[]): Map<string, { x: number; y: number }> {
  const n = nodes.length; const pos = nodes.map((nd, i) => nd.self ? { x: W / 2, y: H / 2 } : { x: W / 2 + Math.cos((i / n) * 6.283) * 220, y: H / 2 + Math.sin((i / n) * 6.283) * 170 })
  const idx = new Map(nodes.map((nd, i) => [nd.id, i])); const ed = links.map((l) => [idx.get(l.a), idx.get(l.b)] as const).filter((e): e is [number, number] => e[0] !== undefined && e[1] !== undefined)
  for (let it = 0; it < 260; it++) {
    const cool = 1 - it / 260; const f = pos.map(() => ({ x: 0, y: 0 }))
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y; const d2 = Math.max(dx * dx + dy * dy, 80); const d = Math.sqrt(d2); const rep = 26000 / d2
      dx /= d; dy /= d; f[i].x += dx * rep; f[i].y += dy * rep; f[j].x -= dx * rep; f[j].y -= dy * rep
    }
    for (const [a, b] of ed) { const dx = pos[b].x - pos[a].x, dy = pos[b].y - pos[a].y; const d = Math.max(Math.hypot(dx, dy), 1); const s = (d - 150) * 0.02; f[a].x += (dx / d) * s; f[a].y += (dy / d) * s; f[b].x -= (dx / d) * s; f[b].y -= (dy / d) * s }
    for (let i = 0; i < n; i++) { f[i].x += (W / 2 - pos[i].x) * 0.004; f[i].y += (H / 2 - pos[i].y) * 0.006 }
    for (let i = 0; i < n; i++) if (!nodes[i].self) { pos[i].x = Math.min(W - PAD, Math.max(PAD, pos[i].x + f[i].x * cool * 6)); pos[i].y = Math.min(H - PAD, Math.max(PAD, pos[i].y + f[i].y * cool * 6)) }
  }
  return new Map(nodes.map((nd, i) => [nd.id, pos[i]]))
}

interface Props { nodes: GNode[]; links: GLink[]; /** hop-by-hop route to animate */ path?: string[]; /** every edge a flood tried */ trace?: [string, string][]; onNodeClick?: (id: string) => void; selected?: string; className?: string; label?: string }

/** Real mesh graph: nodes laid out from the data (fixed coordinates when given, else force-directed), typed glowing nodes, link kinds, animated packet flow. */
export function MeshGraph({ nodes, links, path, trace, onNodeClick, selected, className, label = 'Mesh topology' }: Props) {
  const [hover, setHover] = useState<string | null>(null)
  const fixed = nodes.length > 0 && nodes.every((n) => n.x !== undefined && n.y !== undefined)
  const key = nodes.map((n) => n.id).join() + '|' + links.map((l) => l.a + l.b).join()
  const pos = useMemo(() => {
    if (!fixed) return forceLayout(nodes, links)
    const xs = nodes.map((n) => n.x!), ys = nodes.map((n) => n.y!); const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    return new Map(nodes.map((n) => [n.id, { x: PAD + ((n.x! - x0) / Math.max(x1 - x0, 1)) * (W - 2 * PAD), y: PAD + ((n.y! - y0) / Math.max(y1 - y0, 1)) * (H - 2 * PAD) }]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fixed])
  const inPath = new Set<string>(); for (let i = 1; (path?.length ?? 0) > i; i++) inPath.add([path![i - 1], path![i]].sort().join('|'))
  const inTrace = new Set((trace ?? []).map(([a, b]) => [a, b].sort().join('|')))
  const pts = (path ?? []).map((id) => pos.get(id)).filter(Boolean) as { x: number; y: number }[]
  const d = pts.length > 1 ? 'M' + pts.map((p) => `${p.x},${p.y}`).join(' L') : ''
  const active = hover ?? selected
  const neigh = new Set<string>(); if (active) for (const l of links) { if (l.a === active) neigh.add(l.b); if (l.b === active) neigh.add(l.a) }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className ?? 'h-[26rem] w-full'} role="img" aria-label={label} style={{ background: 'radial-gradient(ellipse at 50% 45%, #241d18 0%, #120e0c 75%)' }}>
      <defs>
        <pattern id="mg-grid" width="40" height="40" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#ffffff" opacity=".06" /></pattern>
        <filter id="mg-glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      <rect width={W} height={H} fill="url(#mg-grid)" />
      {links.map((l, i) => {
        const a = pos.get(l.a), b = pos.get(l.b); if (!a || !b) return null; const k = [l.a, l.b].sort().join('|'); const hot = inPath.has(k), tried = inTrace.has(k), down = l.up === false
        const dim = active && !(l.a === active || l.b === active)
        const color = down ? '#ef4444' : hot ? '#ffb08a' : tried ? '#ff7a4d' : l.kind === 'BLUETOOTH' ? '#38bdf8' : '#8a7d72'
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeLinecap="round" opacity={dim ? 0.2 : down ? 0.8 : hot ? 1 : tried ? 0.85 : 0.55}
          strokeWidth={hot ? 4 : tried ? 2.6 : 1.5 + Math.min((l.weight ?? 0) / 3, 3)} strokeDasharray={down ? '7 6' : l.kind === 'BLUETOOTH' ? '3 6' : undefined} filter={hot ? 'url(#mg-glow)' : undefined} />
      })}
      {d && <>
        <path d={d} fill="none" stroke="#fff" strokeWidth="2" strokeDasharray="10 10" opacity=".9"><animate attributeName="stroke-dashoffset" from="20" to="0" dur="0.8s" repeatCount="indefinite" /></path>
        <circle r="7" fill="#fff" filter="url(#mg-glow)" key={d}><animateMotion path={d} dur={`${Math.max(1.2, (pts.length - 1) * 0.55)}s`} repeatCount="indefinite" /></circle>
      </>}
      {nodes.map((n, i) => {
        const p = pos.get(n.id)!; const Icon = ICON[n.type]; const c = TYPE_COLOR[n.type]; const sc = STATE_COLOR[n.state]; const big = n.type === 'COMMAND_CENTER' || n.self
        const r = big ? 27 : 21; const dim = active && active !== n.id && !neigh.has(n.id); const onPath = path?.includes(n.id)
        return (
          <g key={n.id} transform={`translate(${p.x},${p.y})`} opacity={dim ? 0.35 : 1} className={onNodeClick ? 'cursor-pointer' : undefined}
            onClick={() => onNodeClick?.(n.id)} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}
            role={onNodeClick ? 'button' : undefined} aria-label={`${n.label} ${n.type.replace('_', ' ').toLowerCase()} ${n.state.toLowerCase()}`}>
            <title>{`${n.label} · ${n.type.replace('_', ' ').toLowerCase()} · ${n.state.toLowerCase()}`}</title>
            {n.state === 'ONLINE' && <circle r={r + 6} fill="none" stroke={c} strokeWidth="1.5" opacity=".5"><animate attributeName="r" values={`${r + 4};${r + 17};${r + 4}`} dur="3.2s" begin={`${(i % 7) * 0.4}s`} repeatCount="indefinite" /><animate attributeName="opacity" values=".55;0;.55" dur="3.2s" begin={`${(i % 7) * 0.4}s`} repeatCount="indefinite" /></circle>}
            {(onPath || selected === n.id) && <circle r={r + 9} fill="none" stroke="#fff" strokeWidth="2" />}
            <circle r={r} fill={n.state === 'OFFLINE' ? '#221c19' : '#17120f'} stroke={n.state === 'ONLINE' ? c : sc} strokeWidth="3" strokeDasharray={n.state === 'OFFLINE' ? '5 4' : undefined} filter={n.state === 'ONLINE' ? 'url(#mg-glow)' : undefined} />
            <Icon x={-r * 0.5} y={-r * 0.5} width={r} height={r} color={n.state === 'OFFLINE' ? '#6b625b' : c} strokeWidth={2} />
            <circle cx={r * 0.72} cy={-r * 0.72} r="5" fill={sc} stroke="#120e0c" strokeWidth="2" />
            <text y={r + 17} textAnchor="middle" fontSize="15" fill={n.self ? '#fff' : '#c9bfb6'} fontWeight={n.self ? 600 : 400} style={{ paintOrder: 'stroke', stroke: '#120e0c', strokeWidth: 4 }}>{n.label.length > 16 ? n.label.slice(0, 15) + '…' : n.label}</text>
          </g>)
      })}
    </svg>)
}

export function MeshLegend({ extra }: { extra?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
      {(['CITIZEN', 'RELAY', 'RESCUE_TEAM', 'COMMAND_CENTER'] as GType[]).map((t) => <span key={t} className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full" style={{ background: TYPE_COLOR[t] }} />{t === 'COMMAND_CENTER' ? 'command' : t === 'RESCUE_TEAM' ? 'rescue' : t.toLowerCase()}</span>)}
      <span className="flex items-center gap-1.5"><svg width="26" height="6" aria-hidden="true"><line x1="0" y1="3" x2="26" y2="3" stroke="#38bdf8" strokeWidth="2" strokeDasharray="3 5" /></svg>Bluetooth</span>
      <span className="flex items-center gap-1.5"><svg width="26" height="6" aria-hidden="true"><line x1="0" y1="3" x2="26" y2="3" stroke="#8a7d72" strokeWidth="2" /></svg>LoRa</span>
      <span className="flex items-center gap-1.5"><svg width="26" height="6" aria-hidden="true"><line x1="0" y1="3" x2="26" y2="3" stroke="#ef4444" strokeWidth="2" strokeDasharray="6 5" /></svg>down</span>
      {extra && <span>{extra}</span>}
    </div>)
}
