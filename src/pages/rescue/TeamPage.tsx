import { useState } from 'react'
import { Card, CardTitle, Button, Input, Field, Empty } from '@/components/ui'
import { useMyTeam } from '@/hooks/useData'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { uid, nowIso } from '@/utils/id'

export default function TeamPage() {
  const team = useMyTeam()
  const members = useLive(() => (team ? getDb().teamMembers.where('teamId').equals(team.id).toArray() : []), [team?.id])
  const [m, setM] = useState({ name: '', skill: '' })
  if (!team) return <Empty>Team record not found on this device.</Empty>
  return (
    <div className="mx-auto max-w-4xl space-y-4"><h1 className="text-2xl font-semibold">{team.name}</h1>
      <div className="grid gap-4 md:grid-cols-2">
        <Card><CardTitle>Leader</CardTitle><div className="font-medium">{team.leaderName}</div><div className="text-sm text-muted">{team.leaderPhone ?? 'No phone recorded'}</div></Card>
        <Card><CardTitle>Resources</CardTitle><dl className="grid grid-cols-2 gap-1 text-sm">{Object.entries(team.resources).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="capitalize text-muted">{k.replace(/([A-Z])/g, ' $1')}</dt><dd>{v}</dd></div>)}</dl></Card></div>
      <Card><CardTitle>Members</CardTitle>
        {members?.length ? <ul className="mb-3 divide-y divide-line">{members.map((x) => <li key={x.id} className="flex items-center justify-between py-2 text-sm"><span>{x.name} <span className="text-muted">· {x.skill}</span></span><button className="text-xs text-muted hover:text-red-300" onClick={() => getDb().teamMembers.delete(x.id)}>Remove</button></li>)}</ul> : <Empty>No members listed.</Empty>}
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (!m.name.trim()) return; await getDb().teamMembers.add({ id: uid('mem'), teamId: team.id, name: m.name.trim(), skill: m.skill.trim() || 'Rescuer', createdAt: nowIso() }); setM({ name: '', skill: '' }) }}>
          <Field label="Name"><Input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} /></Field><Field label="Skill"><Input value={m.skill} onChange={(e) => setM({ ...m, skill: e.target.value })} /></Field><Button type="submit" variant="secondary">Add member</Button></form></Card>
    </div>)
}
