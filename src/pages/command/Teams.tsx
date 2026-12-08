import { useState } from 'react'
import { useApp } from '@/app/AppProvider'
import { useTeams } from '@/hooks/useData'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { Button, Card, CardTitle, Field, Input, Modal, Notice, AvailBadge, Empty, Select } from '@/components/ui'
import { provisionRescueTeam } from '@/services/auth'
import { formatDistance, haversine } from '@/utils/geo'
import { timeAgo } from '@/utils/format'
import { CATEGORY_LABEL, type RescueTeam, type Availability } from '@/types'
import { OverdueTeams } from '@/components/rescue/CheckIn'
import { isOverdue } from '@/services/checkin'

export default function Teams() {
  const { user } = useApp(); const teams = useTeams()
  const asg = useLive(() => getDb().assignments.toArray(), []), ems = useLive(() => getDb().emergencies.toArray(), [])
  const [open, setOpen] = useState(false), [edit, setEdit] = useState<RescueTeam | null>(null), [err, setErr] = useState('')
  const [f, setF] = useState({ teamName: '', leaderName: '', username: '', password: '', leaderPhone: '' })
  async function register() {
    setErr('')
    try { await provisionRescueTeam(user!, f); setOpen(false); setF({ teamName: '', leaderName: '', username: '', password: '', leaderPhone: '' }) } catch (e) { setErr((e as { issues?: { message: string }[] }).issues?.[0]?.message ?? (e as Error).message) }
  }
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-semibold">Rescue teams</h1><Button onClick={() => setOpen(true)}>Register team</Button></div>
      <OverdueTeams />
      {!teams?.length && <Empty>No teams yet. Register a team to create its local login account and record.</Empty>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{teams?.map((t) => {
        const mine = asg?.filter((a) => a.teamId === t.id) ?? []; const done = mine.filter((a) => a.status === 'COMPLETED')
        return <Card key={t.id} className="space-y-3"><div className="flex items-start justify-between"><div><div className="font-medium">{t.name}</div><div className="text-xs text-muted">Leader {t.leaderName}</div></div><AvailBadge a={t.availability} /></div>
          {t.checkInEveryMin ? <div className={isOverdue(t, Date.now()) ? 'text-xs font-semibold text-red-300' : 'text-xs text-muted'}>{isOverdue(t, Date.now()) ? 'CHECK-IN OVERDUE' : `Checks in every ${t.checkInEveryMin} min`} · last {timeAgo(t.checkInAt)}</div> : null}
          <div className="text-xs text-muted">{t.lat !== undefined ? `Last position ${t.lat.toFixed(4)}, ${t.lng!.toFixed(4)} · ${timeAgo(t.locationAt)}` : 'Position unknown'}</div>
          <div className="grid grid-cols-5 gap-1 text-center text-xs">{Object.entries(t.resources).map(([k, v]) => <div key={k} className="rounded-lg bg-white/5 p-1.5"><div className="text-base font-semibold">{v}</div><div className="truncate text-muted">{k.replace('medKits', 'med').replace('personnel', 'ppl')}</div></div>)}</div>
          <div className="text-sm text-muted">Missions: {mine.length} · Completed: {done.length}</div>
          {!!done.length && <ul className="text-xs text-muted">{done.slice(0, 3).map((a) => <li key={a.id}>✓ {ems?.find((e) => e.id === a.emergencyId) ? CATEGORY_LABEL[ems.find((e) => e.id === a.emergencyId)!.category] : a.emergencyId} · {timeAgo(a.updatedAt)}</li>)}</ul>}
          <Button size="sm" variant="secondary" onClick={() => setEdit(t)}>Manage resources & status</Button></Card> })}</div>
      <Modal open={open} onClose={() => setOpen(false)} title="Register rescue team"><div className="space-y-3">
        <Notice>Creates a local rescue-team account on THIS device. Give the credentials to the team in person; their device needs the same network key (Settings).</Notice>
        <Field label="Team name"><Input value={f.teamName} onChange={set('teamName')} /></Field><Field label="Leader name"><Input value={f.leaderName} onChange={set('leaderName')} /></Field>
        <Field label="Leader phone (optional)"><Input value={f.leaderPhone} onChange={set('leaderPhone')} /></Field><Field label="Login username"><Input value={f.username} onChange={set('username')} /></Field>
        <Field label="Initial password" hint="8+ characters, letters and numbers"><Input type="password" value={f.password} onChange={set('password')} /></Field>
        {err && <Notice tone="danger">{err}</Notice>}<Button className="w-full" onClick={register}>Create team account</Button></div></Modal>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Manage ${edit?.name ?? ''}`}>{edit && <div className="space-y-3">
        <Field label="Availability"><Select value={edit.availability} onChange={(e) => setEdit({ ...edit, availability: e.target.value as Availability })}>{['AVAILABLE', 'BUSY', 'RETURNING', 'UNAVAILABLE'].map((a) => <option key={a}>{a}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3">{(Object.keys(edit.resources) as (keyof RescueTeam['resources'])[]).map((k) => <Field key={k} label={k}><Input type="number" min={0} value={edit.resources[k]} onChange={(e) => setEdit({ ...edit, resources: { ...edit.resources, [k]: Math.max(0, +e.target.value || 0) } })} /></Field>)}</div>
        <Button className="w-full" onClick={async () => { await getDb().rescueTeams.update(edit.id, { availability: edit.availability, resources: edit.resources, updatedAt: new Date().toISOString() }); setEdit(null) }}>Save</Button></div>}</Modal>
    </div>)
}
