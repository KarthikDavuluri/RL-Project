import { useState } from 'react'
import { CheckCircle2, Send, XCircle, UserPlus } from 'lucide-react'
import { Button, Card, CardTitle, Input, Notice, Select, SeverityBadge, StatusBadge, AssignmentBadge, Badge } from '@/components/ui'
import { CATEGORY_LABEL, SEVERITIES, effectiveSeverity, type Emergency, type Severity } from '@/types'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { useApp } from '@/app/AppProvider'
import { acknowledgeEmergency, closeEmergency, overrideSeverity, sendInstruction } from '@/services/emergency'
import { assignTeam, teamAddress } from '@/services/assignment'
import { fmtTime } from '@/utils/format'
import { VoiceClip } from './VoiceClip'

export function IncidentPanel({ id, onClose }: { id: string; onClose?: () => void }) {
  const { comm, user } = useApp()
  const e = useLive(() => getDb().emergencies.get(id), [id])
  const asg = useLive(() => getDb().assignments.where('emergencyId').equals(id).toArray(), [id])
  const upd = useLive(() => getDb().rescueUpdates.where('emergencyId').equals(id).sortBy('createdAt'), [id])
  const msgs = useLive(() => getDb().messages.where('emergencyId').equals(id).sortBy('receivedAt'), [id])
  const teams = useLive(() => getDb().rescueTeams.toArray(), [])
  const [team, setTeam] = useState(''), [text, setText] = useState(''), [err, setErr] = useState(''), [ok, setOk] = useState('')
  if (!e) return <Card>Loading…</Card>
  const act = async (fn: () => Promise<unknown>, msg: string) => { setErr(''); setOk(''); try { await fn(); setOk(msg) } catch (x) { setErr((x as Error).message) } }
  const sev = effectiveSeverity(e)
  const live = asg?.find((a) => a.status !== 'REJECTED')
  const timeline = [
    { t: e.createdAt, s: `SOS created by ${e.name}` },
    ...(asg ?? []).map((a) => ({ t: a.createdAt, s: `Assigned to ${teams?.find((x) => x.id === a.teamId)?.name ?? a.teamId}` + (a.status === 'REJECTED' ? ` — rejected: ${a.rejectReason}` : '') })),
    ...(upd ?? []).map((u) => ({ t: u.createdAt, s: `${u.stage.replace(/_/g, ' ').toLowerCase()}${u.rescued ? `, ${u.rescued} rescued` : ''}${u.note ? ` — ${u.note}` : ''}` })),
  ].sort((a, b) => a.t.localeCompare(b.t))
  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-2"><div><div className="text-lg font-semibold">{CATEGORY_LABEL[e.category]}</div><div className="font-mono text-xs text-muted">{e.id}</div></div>{onClose && <button onClick={onClose} className="text-muted hover:text-fg" aria-label="Close panel"><XCircle size={20} /></button>}</div>
      <div className="flex flex-wrap gap-1.5"><SeverityBadge severity={sev} overridden={!!e.severityOverride} /><StatusBadge status={e.status} /><Badge>{e.verified ? 'Authenticated' : 'Unverified sender'}</Badge>{e.isOutgoing && <Badge>Created on this device</Badge>}</div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm"><dt className="text-muted">Citizen</dt><dd>{e.name} <span className="font-mono text-xs text-muted">{e.citizenId}</span></dd><dt className="text-muted">People</dt><dd>{e.peopleAffected}</dd>
        <dt className="text-muted">GPS</dt><dd className="font-mono text-xs">{e.lat.toFixed(5)}, {e.lng.toFixed(5)} ({e.locationSource}{e.accuracy ? ` ±${Math.round(e.accuracy)}m` : ''})</dd><dt className="text-muted">Injury</dt><dd>{e.injuryLevel.replace('_', ' ').toLowerCase()} {e.injuryInfo && `— ${e.injuryInfo}`}</dd>
        <dt className="text-muted">Battery</dt><dd>{e.battery ?? 'n/a'}{e.battery !== undefined && '%'}</dd><dt className="text-muted">Received</dt><dd>{fmtTime(e.createdAt)}</dd>
        <dt className="text-muted">Origin node</dt><dd className="truncate font-mono text-xs">{e.originNodeId}</dd></dl>
      {e.description && <p className="rounded-lg bg-white/5 p-2 text-sm">{e.description}</p>}
      <VoiceClip emergencyId={e.id} originNodeId={e.originNodeId} />
      <div className="text-xs text-muted">Rules: {e.priorityRules.join(' · ')}</div>
      {err && <Notice tone="danger">{err}</Notice>}{ok && <Notice tone="ok">{ok}</Notice>}
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted">Priority</span>
          <Select className="w-36" value={sev} onChange={(ev) => user && act(() => overrideSeverity(e.id, ev.target.value as Severity, user.id, comm ?? undefined), 'Priority updated')} aria-label="Override priority">{SEVERITIES.map((s) => <option key={s}>{s}</option>)}</Select>
          {e.severityOverride && <Button size="sm" variant="ghost" onClick={() => user && act(() => overrideSeverity(e.id, undefined, user.id, comm ?? undefined), 'Override cleared')}>Reset to rules ({e.computedSeverity})</Button>}
          <Button size="sm" variant="secondary" disabled={!!e.acknowledgedByOperator || e.isOutgoing} onClick={() => user && comm && act(() => acknowledgeEmergency(e.id, user.id, comm), 'Verified and acknowledged to citizen')}><CheckCircle2 size={14} />{e.acknowledgedByOperator ? 'Verified' : 'Verify & acknowledge'}</Button></div>
        <div className="flex flex-wrap items-center gap-2"><Select className="min-w-48 flex-1" value={team} onChange={(ev) => setTeam(ev.target.value)} aria-label="Team to assign"><option value="">Assign team…</option>{teams?.filter((t) => t.userId).map((t) => <option key={t.id} value={t.id} disabled={t.availability === 'UNAVAILABLE'}>{t.name} ({t.availability.toLowerCase()})</option>)}</Select>
          <Button size="sm" disabled={!team || !!live} onClick={() => user && comm && act(() => assignTeam(e.id, team, undefined, user.id, comm), 'Team assigned')}><UserPlus size={14} />Assign</Button></div>
        <form className="flex gap-2" onSubmit={(ev) => { ev.preventDefault(); if (!comm || !text.trim()) return; const dest = live ? teamAddress(live.teamId) : e.originNodeId
          void act(async () => { await sendInstruction(e.id, dest, text, user?.displayName ?? 'Command', comm); setText('') }, live ? 'Instruction queued for assigned team' : 'Instruction queued for citizen') }}>
          <Input value={text} onChange={(ev) => setText(ev.target.value)} placeholder={live ? 'Instruction to assigned team…' : 'Instruction to citizen…'} maxLength={1000} /><Button type="submit" size="md" variant="secondary"><Send size={14} /></Button></form>
        {e.status !== 'RESOLVED' && <Button variant="outline" onClick={() => user && comm && act(() => closeEmergency(e.id, user.id, comm), 'Incident closed')}>Close completed incident</Button>}
      </div>
      <div><CardTitle>Assignments</CardTitle>{asg?.length ? asg.map((a) => <div key={a.id} className="flex items-center justify-between py-1 text-sm"><span>{teams?.find((t) => t.id === a.teamId)?.name ?? a.teamId}</span><AssignmentBadge status={a.status} /></div>) : <p className="text-sm text-muted">None</p>}</div>
      <div><CardTitle>Timeline</CardTitle><ol className="space-y-1 text-sm">{timeline.map((t, i) => <li key={i}><span className="text-xs text-muted">{fmtTime(t.t)}</span> {t.s}</li>)}</ol></div>
      <div><CardTitle>Communication history</CardTitle>{msgs?.length ? <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">{msgs.map((m) => <li key={m.messageId} className="flex justify-between gap-2 rounded bg-white/5 px-2 py-1"><span>{m.direction} · {m.messageType}{m.route.length > 1 ? ` · ${m.route.length - 1} hop(s)` : ''}</span><span className="text-muted">{fmtTime(m.receivedAt)}</span></li>)}</ul> : <p className="text-sm text-muted">No mesh messages (created locally).</p>}</div>
    </Card>)
}
