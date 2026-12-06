import { useState } from 'react'
import { Button, Card, CardTitle, Empty, Field, Input, Stat, Textarea } from '@/components/ui'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { useApp } from '@/app/AppProvider'
import { download, fmtTime } from '@/utils/format'
import { CATEGORY_LABEL, effectiveSeverity } from '@/types'
import { uid, nowIso } from '@/utils/id'
import { buildSummary, emergenciesToCsv } from '@/services/reports'

export default function Reports() {
  const { user } = useApp()
  const data = useLive(async () => { const db = getDb(); return { e: await db.emergencies.toArray(), a: await db.assignments.toArray(), u: await db.rescueUpdates.toArray(), t: await db.rescueTeams.toArray() } }, [])
  const reports = useLive(() => getDb().incidentReports.toArray().then((r) => r.sort((a, b) => b.createdAt.localeCompare(a.createdAt))), [])
  const audit = useLive(() => getDb().auditLogs.orderBy('at').reverse().limit(25).toArray(), [])
  const [r, setR] = useState({ title: '', body: '', emergencyId: '' })
  if (!data) return null
  const s = buildSummary(data.e, data.a, data.u)
  return (
    <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-semibold">Reports</h1><Button variant="secondary" onClick={() => download(`rescuelink-emergencies-${Date.now()}.csv`, emergenciesToCsv(data.e), 'text/csv')}>Export incidents CSV</Button></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6"><Stat label="Total" value={s.total} /><Stat label="Resolved" value={s.resolved} tone="text-ok" /><Stat label="Open" value={s.open} /><Stat label="People rescued" value={s.rescued} /><Stat label="Injured reported" value={s.injured} /><Stat label="Avg resolve (min)" value={s.avgResolveMin ?? '—'} /></div>
      <div className="grid gap-4 lg:grid-cols-2"><Card><CardTitle>By severity</CardTitle>{Object.entries(s.bySeverity).map(([k, v]) => <div key={k} className="flex justify-between py-1 text-sm"><span>{k}</span><span>{v}</span></div>)}</Card>
        <Card><CardTitle>By category</CardTitle>{Object.entries(s.byCategory).map(([k, v]) => <div key={k} className="flex justify-between py-1 text-sm"><span>{CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL]}</span><span>{v}</span></div>)}{!Object.keys(s.byCategory).length && <Empty>No data</Empty>}</Card></div>
      <Card><CardTitle>Completed missions</CardTitle>{data.a.filter((a) => a.status === 'COMPLETED').length ? <ul className="space-y-1 text-sm">{data.a.filter((a) => a.status === 'COMPLETED').map((a) => { const e = data.e.find((x) => x.id === a.emergencyId); const up = data.u.filter((u) => u.assignmentId === a.id); return <li key={a.id} className="flex justify-between"><span>{data.t.find((t) => t.id === a.teamId)?.name} — {e ? `${CATEGORY_LABEL[e.category]} (${effectiveSeverity(e)})` : a.emergencyId}</span><span className="text-muted">{up.reduce((n, u) => n + (u.rescued ?? 0), 0)} rescued · {fmtTime(a.updatedAt)}</span></li> })}</ul> : <Empty>No completed missions.</Empty>}</Card>
      <Card><CardTitle>Incident reports</CardTitle>
        <form className="grid gap-3" onSubmit={async (e) => { e.preventDefault(); if (!r.title.trim() || !user) return; await getDb().incidentReports.add({ id: uid('rep'), title: r.title.trim(), body: r.body.trim(), emergencyId: r.emergencyId || undefined, authorId: user.id, createdAt: nowIso() }); setR({ title: '', body: '', emergencyId: '' }) }}>
          <Field label="Title"><Input value={r.title} onChange={(e) => setR({ ...r, title: e.target.value })} /></Field><Field label="Details"><Textarea value={r.body} onChange={(e) => setR({ ...r, body: e.target.value })} /></Field><div><Button type="submit" variant="secondary">Save report</Button></div></form>
        <ul className="mt-4 space-y-2">{reports?.map((x) => <li key={x.id} className="rounded-lg bg-white/5 p-3 text-sm"><div className="font-medium">{x.title}</div><div className="text-xs text-muted">{fmtTime(x.createdAt)}{x.emergencyId ? ` · ${x.emergencyId}` : ''}</div><p className="mt-1 whitespace-pre-wrap">{x.body}</p></li>)}</ul></Card>
      <Card><CardTitle>Audit log (latest)</CardTitle><ul className="space-y-1 text-xs">{audit?.map((a) => <li key={a.id} className="flex justify-between gap-2"><span>{a.action} {a.target ?? ''} {a.detail ?? ''}</span><span className="text-muted">{fmtTime(a.at)}</span></li>)}</ul></Card>
    </div>)
}
