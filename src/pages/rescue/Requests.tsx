import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, X, Map } from 'lucide-react'
import { useApp } from '@/app/AppProvider'
import { Button, Empty, Input, Modal, Notice, Field } from '@/components/ui'
import { EmergencyCard } from '@/components/emergency/EmergencyCard'
import { respondToAssignment } from '@/services/assignment'
import { useMyAssignments } from './shared'
import { fmtTime } from '@/utils/format'
import { useT } from '@/i18n'

export default function Requests() {
  const { comm } = useApp(); const asg = useMyAssignments(); const nav = useNavigate()
  const t = useT()
  const [rej, setRej] = useState<string | null>(null), [reason, setReason] = useState(''), [err, setErr] = useState('')
  const incoming = asg?.filter((a) => a.status === 'RECEIVED') ?? []
  const run = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn() } catch (e) { setErr((e as Error).message) } }
  return (
    <div className="mx-auto max-w-4xl space-y-4"><h1 className="text-2xl font-semibold">{t('Incoming emergency requests')}</h1>
      {err && <Notice tone="danger">{err}</Notice>}
      {!incoming.length && <Empty>{t('No pending requests. Assignments arrive from the command center over the mesh.')}</Empty>}
      {incoming.map((a) => a.emergency && (
        <EmergencyCard key={a.id} e={a.emergency}>
          <div className="mt-2 grid gap-1 text-sm text-muted sm:grid-cols-2"><div>Received: {fmtTime(a.createdAt)}</div>{a.emergency.injuryInfo && <div>Injury: {a.emergency.injuryInfo}</div>}{a.instructions && <div className="sm:col-span-2 text-fg">Command instructions: {a.instructions}</div>}</div>
          <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => comm && run(() => respondToAssignment(a.id, true, undefined, comm))}><Check size={16} />{t('Accept')}</Button>
            <Button variant="secondary" onClick={() => setRej(a.id)}><X size={16} />{t('Reject')}</Button><Button variant="ghost" onClick={() => nav(`/rescue/map?a=${a.id}`)}><Map size={16} />{t('View on map')}</Button></div>
        </EmergencyCard>))}
      <Modal open={!!rej} onClose={() => setRej(null)} title="Reject assignment">
        <div className="space-y-3"><Field label="Reason (required)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. vehicle disabled, outside capability" autoFocus /></Field>
          <Button variant="danger" disabled={!reason.trim()} onClick={() => comm && rej && run(async () => { await respondToAssignment(rej, false, reason, comm); setRej(null); setReason('') })}>Reject and notify command</Button></div></Modal>
    </div>)
}
