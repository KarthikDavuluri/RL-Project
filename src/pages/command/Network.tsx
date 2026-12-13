import { useState } from 'react'
import { Bluetooth, Radio, Laptop, SatelliteDish } from 'lucide-react'
import { useApp } from '@/app/AppProvider'
import { Button, Card, CardTitle, Badge, Empty, Notice, Field, Input } from '@/components/ui'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { timeAgo, fmtTime } from '@/utils/format'
import * as Q from '@/communication/MessageQueue'
import type { Transport } from '@/communication/TransportInterface'
import { setSetting } from '@/database/settings'
import { DEFAULT_LORA_CONFIG, type LoRaTransport } from '@/communication/LoRaTransport'
import { cn } from '@/utils/cn'
import { TopologyView } from '@/components/communication/TopologyView'
import { Diagnostics } from '@/components/communication/Diagnostics'
import { REGIONS } from '@/communication/LoRaRegions'
import { TransportModes } from '@/components/communication/TransportModes'

function TransportCard({ t, icon }: { t: Transport; icon: React.ReactNode }) {
  const { snapshot } = useApp(); const s = snapshot?.transports[t.id] ?? t.getStatus(); const cap = t.getCapabilities()
  const [err, setErr] = useState('')
  const tone = s.state === 'CONNECTED' ? 'text-green-300' : s.state === 'ERROR' ? 'text-red-300' : 'text-muted'
  return (
    <Card className="space-y-3"><div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2 font-medium">{icon}{cap.label}</div><Badge className={tone}>{s.state}</Badge></div>
      <p className="text-sm text-muted">{s.detail}</p>
      <div className="flex flex-wrap gap-1.5 text-xs"><Badge>{cap.physicalRadio ? 'Physical radio' : 'Not a radio'}</Badge><Badge className={s.hardwareVerified ? 'text-green-300' : ''}>{s.hardwareVerified ? 'Hardware verified' : 'No hardware verified'}</Badge>{s.rssi !== undefined && <Badge>RSSI {s.rssi} dBm</Badge>}{s.snr !== undefined && <Badge>SNR {s.snr}</Badge>}{s.deviceName && <Badge>{s.deviceName}</Badge>}</div>
      <details className="text-xs text-muted"><summary className="cursor-pointer">Requirements</summary><ul className="mt-1 list-disc pl-5">{cap.requirements.map((r) => <li key={r}>{r}</li>)}</ul></details>
      {err && <Notice tone="danger">{err}</Notice>}{s.lastError && s.state !== 'CONNECTED' && <div className="text-xs text-red-300">Last error: {s.lastError}</div>}
      <div className="flex gap-2">{s.state === 'CONNECTED' ? <Button variant="secondary" size="sm" onClick={() => t.disconnect()}>Disconnect</Button>
        : <Button size="sm" disabled={s.state === 'UNSUPPORTED' || s.state === 'CONNECTING'} onClick={async () => { setErr(''); try { await t.connect() } catch (e) { setErr((e as Error).message) } }}>Connect</Button>}</div></Card>)
}
export default function Network() {
  const { transports, comm, snapshot } = useApp()
  const nodes = useLive(() => getDb().communicationNodes.toArray(), [])
  const queue = useLive(() => getDb().messageQueue.toArray(), [])
  const msgs = useLive(async () => (await getDb().messages.orderBy('receivedAt').reverse().limit(30).toArray()), [])
  const [cfg, setCfg] = useState(transports.lora.getConfig())
  const [region, setRegion] = useState(transports.lora.getRegion().id), [cfgErr, setCfgErr] = useState(''), [cfgOk, setCfgOk] = useState(false)
  const applyCfg = () => { setCfgErr(''); setCfgOk(false); try { const l = transports.lora as LoRaTransport; l.setRegion(region); l.configure(cfg); void setSetting('lora.config', { ...cfg, region }); setCfgOk(true) } catch (e) { setCfgErr((e as Error).message) } }
  return (
    <div className="space-y-4"><h1 className="text-2xl font-semibold">Communication network</h1>
      <Card><CardTitle>Transport modes</CardTitle><TransportModes /></Card>
      <Notice>Only transports with verified hardware count as real links. "Local tabs" is a same-device development channel and is never shown as Bluetooth or LoRa.</Notice>
      <div className="grid gap-4 lg:grid-cols-3"><TransportCard t={transports.bluetooth} icon={<Bluetooth size={18} className="text-accent" />} /><TransportCard t={transports.lora} icon={<Radio size={18} className="text-accent" />} /><TransportCard t={transports.local} icon={<Laptop size={18} className="text-accent" />} /><TransportCard t={transports.satellite} icon={<SatelliteDish size={18} className="text-accent" />} /></div>
      <TopologyView />
      <Card><CardTitle>LoRa radio configuration & regulatory guard-rails</CardTitle><div className="mb-3 max-w-md"><Field label="Region" hint={REGIONS[region].note}><select className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-sm" value={region} onChange={(e) => setRegion(e.target.value)}>{Object.values(REGIONS).map((r) => <option key={r.id} value={r.id}>{r.label} (max {r.maxPowerDbm} dBm)</option>)}</select></Field></div><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {([['frequencyHz', 'Frequency (Hz)'], ['spreadingFactor', 'SF'], ['bandwidthHz', 'Bandwidth (Hz)'], ['codingRate', 'CR (5-8)'], ['txPowerDbm', 'TX dBm'], ['syncWord', 'Sync word']] as const).map(([k, l]) => <Field key={k} label={l}><Input type="number" value={cfg[k]} onChange={(e) => setCfg({ ...cfg, [k]: +e.target.value })} /></Field>)}</div>
        <div className="mt-3 flex gap-2"><Button size="sm" variant="secondary" onClick={applyCfg}>Apply (used at next connect)</Button><Button size="sm" variant="ghost" onClick={() => setCfg(DEFAULT_LORA_CONFIG)}>Defaults</Button></div>{cfgErr && <div className="mt-2"><Notice tone="danger">{cfgErr}</Notice></div>}{cfgOk && <div className="mt-2"><Notice tone="ok">Saved. Applied at next connect.</Notice></div>}<p className="mt-2 text-xs text-muted">All nodes must share these values. The app refuses out-of-band frequencies/power for the selected region and enforces the duty-cycle budget, but you remain responsible for complying with your local regulations.</p></Card>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card><CardTitle right={<Button size="sm" variant="ghost" onClick={() => comm?.sendHello()}>Send HELLO beacon</Button>}>Known nodes ({nodes?.length ?? 0})</CardTitle>
          {nodes?.length ? <table className="w-full text-sm"><tbody>{nodes.map((n) => <tr key={n.id} className="border-t border-line"><td className="py-2"><div className="font-medium">{n.name}</div><div className="font-mono text-[11px] text-muted">{n.id}</div></td><td>{n.type}</td><td className={cn(n.state === 'ONLINE' ? 'text-green-300' : n.state === 'STALE' ? 'text-yellow-300' : 'text-muted')}>{n.state}</td><td className="text-right text-xs text-muted">{timeAgo(n.lastSeen)}{n.hops !== undefined ? ` · ${n.hops} hop` : ''}</td></tr>)}</tbody></table> : <Empty>No nodes heard yet. Nodes appear after HELLO beacons arrive over a connected transport.</Empty>}</Card>
        <Card><CardTitle>Message queue ({snapshot?.pending ?? 0} pending, {snapshot?.failed ?? 0} failed)</CardTitle>
          {queue?.length ? <ul className="max-h-72 space-y-1 overflow-y-auto text-xs">{queue.sort((a, b) => b.createdAt - a.createdAt).map((q) => <li key={q.messageId} className="flex items-center justify-between gap-2 rounded bg-white/5 px-2 py-1.5"><span>{q.envelope.messageType} · {q.kind} · <b>{q.state}</b> · {q.attempts}/{q.maxAttempts}{q.lastError ? ` · ${q.lastError}` : ''}</span>{(q.state === 'FAILED' || q.state === 'EXPIRED') && <button className="text-accent" onClick={() => Q.retryNow(q.messageId)}>retry</button>}</li>)}</ul> : <Empty>Queue is empty.</Empty>}</Card></div>
      <Diagnostics />
      <Card><CardTitle>Recent message log</CardTitle>{msgs?.length ? <ul className="space-y-1 text-xs">{msgs.map((m) => <li key={m.messageId} className="flex justify-between gap-2 rounded bg-white/5 px-2 py-1"><span>{m.direction} · {m.messageType} · {m.severity} · route {m.route.join(' → ') || '—'}{m.viaTransport ? ` · via ${m.viaTransport}` : ''}</span><span className="text-muted">{fmtTime(m.receivedAt)}</span></li>)}</ul> : <Empty>No messages.</Empty>}</Card>
    </div>)
}
