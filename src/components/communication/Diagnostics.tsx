import { useApp } from '@/app/AppProvider'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { Card, CardTitle, Empty, Badge, Stat } from '@/components/ui'
import { fmtTime, timeAgo } from '@/utils/format'
import * as Q from '@/communication/MessageQueue'
import { cn } from '@/utils/cn'

const STATE_TONE: Record<string, string> = { ACKED: 'text-green-300', AWAITING_ACK: 'text-yellow-300', PENDING: 'text-yellow-300', FAILED: 'text-red-300', EXPIRED: 'text-red-300', RELAYED_OUT: 'text-muted', TRANSMITTING: 'text-blue-300' }

export function Diagnostics() {
  const { comm, snapshot, transports } = useApp()
  const queue = useLive(() => getDb().messageQueue.toArray(), []) ?? []
  const acks = useLive(() => getDb().acknowledgements.toArray(), []) ?? []
  const msgs = useLive(() => getDb().messages.orderBy('receivedAt').reverse().limit(60).toArray(), []) ?? []
  const audit = useLive(() => getDb().auditLogs.where('action').startsWith('comm.').reverse().limit(12).sortBy('at'), []) ?? []
  const qm = new Map(queue.map((q) => [q.messageId, q]))
  const out = msgs.filter((m) => m.direction === 'OUT' && m.messageType !== 'HELLO')
  const failed = queue.filter((q) => q.state === 'FAILED' || q.state === 'EXPIRED')
  const duty = (transports.lora as unknown as { dutyStatus?: () => { fraction: number; usedMs: number; budgetMs: number } }).dutyStatus?.()
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6"><Stat label="Pending" value={snapshot?.pending ?? 0} /><Stat label="Failed" value={snapshot?.failed ?? 0} tone={snapshot?.failed ? 'text-sev-critical' : ''} /><Stat label="Acked" value={queue.filter((q) => q.state === 'ACKED').length} tone="text-ok" /><Stat label="Dropped (auth/schema)" value={snapshot?.droppedInvalid ?? 0} /><Stat label="Peers" value={snapshot?.peers ?? 0} /><Stat label="Routes known" value={comm?.routes.all().length ?? 0} /></div>
      {duty && duty.fraction < 1 && <Card><CardTitle>LoRa duty-cycle budget</CardTitle><div className="h-2 overflow-hidden rounded bg-white/10"><div className={cn('h-full', duty.usedMs / duty.budgetMs > 0.8 ? 'bg-sev-critical' : 'bg-accent')} style={{ width: `${Math.min(100, (duty.usedMs / duty.budgetMs) * 100)}%` }} /></div><p className="mt-1 text-xs text-muted">{(duty.usedMs / 1000).toFixed(1)} s of {(duty.budgetMs / 1000).toFixed(0)} s airtime used in the last hour ({(duty.fraction * 100).toFixed(1)} %). Transmissions that would exceed it are deferred, not dropped.</p></Card>}
      <Card><CardTitle>Message delivery history (outgoing)</CardTitle>
        {out.length ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead className="text-left text-xs text-muted uppercase"><tr><th className="py-1">Time</th><th>Type</th><th>To</th><th>Delivery state</th><th>Attempts</th><th>ACK</th></tr></thead>
          <tbody>{out.map((m) => { const q = qm.get(m.messageId); const a = acks.find((x) => x.messageId === m.messageId); return (
            <tr key={m.messageId} className="border-t border-line"><td className="py-1.5 text-xs text-muted">{fmtTime(m.receivedAt)}</td><td>{m.messageType}</td><td className="font-mono text-xs">{m.destinationNodeId}</td>
              <td><span className={cn('font-medium', STATE_TONE[q?.state ?? ''])}>{q?.state ?? '—'}</span>{q?.lastError && <span className="block text-xs text-red-300">{q.lastError}</span>}</td><td>{q ? `${q.attempts}/${q.maxAttempts}` : '—'}</td>
              <td className="text-xs">{a ? <>✓ {a.stage.toLowerCase()} <span className="text-muted">from {a.fromNodeId.slice(0, 12)}, {timeAgo(a.receivedAt)}</span></> : '—'}</td></tr>) })}</tbody></table></div> : <Empty>No outgoing messages.</Empty>}</Card>
      {!!failed.length && <Card className="border-sev-critical/40"><CardTitle>Failed transmissions ({failed.length})</CardTitle><ul className="space-y-1 text-sm">{failed.map((q) => <li key={q.messageId} className="flex items-center justify-between gap-2"><span>{q.envelope.messageType} {q.envelope.emergencyId} — {q.lastError ?? q.state}</span><button className="text-accent" onClick={() => Q.retryNow(q.messageId)}>Retry now</button></li>)}</ul></Card>}
      <Card><CardTitle>Communication diagnostics (recent)</CardTitle>{audit.length ? <ul className="space-y-1 text-xs">{audit.map((a) => <li key={a.id} className="flex justify-between gap-2"><span><Badge>{a.action}</Badge> {a.detail}</span><span className="text-muted">{fmtTime(a.at)}</span></li>)}</ul> : <Empty>No dropped packets or recoveries recorded.</Empty>}</Card>
    </div>)
}
