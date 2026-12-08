import { useEffect, useState } from 'react'
import { Button, Card, CardTitle, Notice, Select } from '@/components/ui'
import { useApp } from '@/app/AppProvider'
import { useT } from '@/i18n'
import { CHECKIN_CHOICES, checkIn, checkInDueAt, isOverdue, setCheckInTimer } from '@/services/checkin'
import { useTeams } from '@/hooks/useData'
import type { RescueTeam } from '@/types'

const useNow = (ms = 5000) => { const [now, setNow] = useState(Date.now); useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms]); return now }
const minutes = (ms: number) => `${Math.max(0, Math.ceil(ms / 60_000))} min`

export function CheckInCard({ team }: { team: RescueTeam }) {
  const { comm } = useApp(); const t = useT(); const now = useNow()
  const [err, setErr] = useState('')
  const due = checkInDueAt(team)
  const run = (fn: () => Promise<unknown>) => { setErr(''); void fn().catch((e) => setErr((e as Error).message)) }
  return (
    <Card><CardTitle>{t('Safety check-in')}</CardTitle>
      <div className="flex flex-wrap items-center gap-2">
        <Select className="w-36" aria-label="Check-in interval" value={String(team.checkInEveryMin ?? 0)} onChange={(e) => comm && run(() => setCheckInTimer(team.id, Number(e.target.value), comm))}>
          {CHECKIN_CHOICES.map((m) => <option key={m} value={m}>{m ? `${m} min` : t('Off')}</option>)}</Select>
        {due !== null && <Button onClick={() => comm && run(() => checkIn(team.id, comm))}>{t('Check in now')}</Button>}
      </div>
      <p className="mt-2 text-sm text-muted">{due === null ? 'When on, the command center is alerted if you miss a check-in.' : now > due ? <b className="text-red-300">{t('Check-in overdue')}</b> : `Next check-in due in ${minutes(due - now)}.`}</p>
      {err && <div className="mt-2"><Notice tone="danger">{err}</Notice></div>}
    </Card>)
}

/** Command center: teams that promised to check in and have not. */
export function OverdueTeams() {
  const teams = useTeams(); const now = useNow()
  const late = (teams ?? []).filter((t) => isOverdue(t, now))
  if (!late.length) return null
  return (
    <Notice tone="danger"><b>HIGH PRIORITY: missed check-in.</b> {late.map((t) => `${t.name} (last ${minutes(now - Date.parse(t.checkInAt!))} ago, due every ${t.checkInEveryMin} min)`).join(' · ')}. Try to reach the team.</Notice>)
}
