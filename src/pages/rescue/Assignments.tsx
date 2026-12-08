import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Map as MapIcon, Send } from 'lucide-react'
import { useApp } from '@/app/AppProvider'
import { Button, Card, Empty, Field, Input, Modal, Notice, AssignmentBadge, Textarea } from '@/components/ui'
import { EmergencyCard } from '@/components/emergency/EmergencyCard'
import { updateProgress } from '@/services/assignment'
import { ASSIGNMENT_FLOW, ASSIGNMENT_LABEL, type AssignmentStatus } from '@/types'
import { useMyAssignments, type Joined } from './shared'
import { cn } from '@/utils/cn'
import { useT } from '@/i18n'
import { VoiceClip } from '@/components/emergency/VoiceClip'

export default function Assignments() {
  const { comm } = useApp(); const asg = useMyAssignments(); const nav = useNavigate()
  const t = useT()
  const [sel, setSel] = useState<Joined | null>(null)
  const [f, setF] = useState({ note: '', rescued: '', injured: '', medicalNeeds: '', resourcesNeeded: '' }), [err, setErr] = useState('')
  const mine = asg?.filter((a) => a.status !== 'RECEIVED') ?? []
  const next = (a: Joined): AssignmentStatus | undefined => ASSIGNMENT_FLOW[ASSIGNMENT_FLOW.indexOf(a.status) + 1]
  async function send(a: Joined) {
    const stage = next(a); if (!stage || !comm) return
    setErr('')
    try {
      await updateProgress(a.id, { stage, note: f.note || undefined, rescued: f.rescued ? +f.rescued : undefined, injured: f.injured ? +f.injured : undefined, medicalNeeds: f.medicalNeeds || undefined, resourcesNeeded: f.resourcesNeeded || undefined, completedAt: stage === 'COMPLETED' ? new Date().toISOString() : undefined }, comm)
      setF({ note: '', rescued: '', injured: '', medicalNeeds: '', resourcesNeeded: '' }); setSel(null)
    } catch (e) { setErr((e as Error).message) }
  }
  return (
    <div className="mx-auto max-w-4xl space-y-4"><h1 className="text-2xl font-semibold">{t('My assignments')}</h1>
      {!mine.length && <Empty>{t('No accepted assignments. Accept a request first.')}</Empty>}
      {mine.map((a) => a.emergency && (
        <EmergencyCard key={a.id} e={a.emergency}>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">{ASSIGNMENT_FLOW.map((s, i) => <span key={s} className={cn('rounded-full px-2 py-0.5 text-[11px]', a.status === 'REJECTED' ? 'bg-white/5 text-muted/50' : i <= ASSIGNMENT_FLOW.indexOf(a.status) ? 'bg-accent/20 text-accent' : 'bg-white/5 text-muted/60')}>{ASSIGNMENT_LABEL[s]}</span>)}</div>
          <div className="mt-3 flex flex-wrap items-center gap-2"><AssignmentBadge status={a.status} />
            {next(a) && a.status !== 'REJECTED' && <Button onClick={() => { setSel(a); setErr('') }}><Send size={16} />Update: {ASSIGNMENT_LABEL[next(a)!]}</Button>}
            <Button variant="ghost" onClick={() => nav(`/rescue/map?a=${a.id}`)}><MapIcon size={16} />{t('Navigate')}</Button></div>
        </EmergencyCard>))}
      <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `Report: ${ASSIGNMENT_LABEL[next(sel)!]}` : ''}>
        {sel && <div className="space-y-3"><Notice>Saved locally now; transmitted to command when a node is reachable.</Notice>
          <Field label="Note"><Textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="People rescued"><Input type="number" min={0} value={f.rescued} onChange={(e) => setF({ ...f, rescued: e.target.value })} /></Field><Field label="People injured"><Input type="number" min={0} value={f.injured} onChange={(e) => setF({ ...f, injured: e.target.value })} /></Field></div>
          <Field label="Medical requirements"><Input value={f.medicalNeeds} onChange={(e) => setF({ ...f, medicalNeeds: e.target.value })} /></Field>
          <Field label="Additional resources required"><Input value={f.resourcesNeeded} onChange={(e) => setF({ ...f, resourcesNeeded: e.target.value })} /></Field>
          {next(sel) === 'COMPLETED' && <Notice tone="info">Completion time will be recorded as now.</Notice>}
          {err && <Notice tone="danger">{err}</Notice>}<Button className="w-full" onClick={() => send(sel)}>Save and send to command</Button></div>}
      </Modal>
    </div>)
}
