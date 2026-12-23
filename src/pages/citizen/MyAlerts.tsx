import { useMyEmergencies } from '@/hooks/useData'
import { EmergencyCard } from '@/components/emergency/EmergencyCard'
import { deliveryBanner } from '@/components/emergency/DeliveryTimeline'
import { Empty, Notice, CardTitle, Button } from '@/components/ui'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { fmtTime } from '@/utils/format'
import { useState } from 'react'
import * as Q from '@/communication/MessageQueue'
import { useT } from '@/i18n'
import { useApp } from '@/app/AppProvider'
import { VoiceClip } from '@/components/emergency/VoiceClip'
import { SmsSosSend } from '@/components/emergency/SmsSos'

export default function MyAlerts() {
  const mine = useMyEmergencies()
  const [open, setOpen] = useState<string | null>(null)
  const t = useT()
  const { snapshot } = useApp()
  const noReceipt = !!snapshot && !snapshot.authorityPinned
  const msgs = useLive(() => getDb().messages.where('messageType').anyOf(['INSTRUCTION', 'STATUS_UPDATE']).toArray(), [])
  const queue = useLive(() => getDb().messageQueue.toArray(), [])
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">{t('My alerts')}</h1>
      {!mine?.length && <Empty>{t('You have not created any SOS alerts.')}</Empty>}
      {mine?.map((e) => { const b = deliveryBanner(e.status); const q = queue?.find((x) => x.envelope.emergencyId === e.id && x.envelope.messageType === 'SOS'); const ins = msgs?.filter((m) => m.emergencyId === e.id && m.messageType === 'INSTRUCTION')
        return <EmergencyCard key={e.id} e={e} onClick={() => setOpen(open === e.id ? null : e.id)}>
          {(e.status === 'CREATED' || e.status === 'QUEUED') && <div className="mt-3" onClick={(x) => x.stopPropagation()}><Notice tone="warn">{b.text}</Notice></div>}
          {noReceipt && e.status === 'TRANSMITTING' && <div className="mt-3" onClick={(x) => x.stopPropagation()}><Notice tone="warn">Sent, but this phone is not set up, so it cannot be told whether the command center received it. If you can, also call or signal for help.</Notice></div>}
          {!['ACKNOWLEDGED', 'RESCUE_ASSIGNED', 'RESOLVED'].includes(e.status) && <div className="mt-3"><SmsSosSend e={e} /></div>}
          {open === e.id && <div className="mt-4 space-y-3" onClick={(x) => x.stopPropagation()}>
            {e.status !== 'CREATED' && e.status !== 'QUEUED' && <Notice tone={b.tone}>{b.text}</Notice>}
            <VoiceClip emergencyId={e.id} originNodeId={e.originNodeId} />
            {!!ins?.length && <div><CardTitle>{t('Instructions from command')}</CardTitle>{ins.map((m) => <div key={m.messageId} className="rounded-lg bg-white/5 p-2 text-sm">{String((m.envelope.payload as { text?: string }).text)}<div className="text-xs text-muted">{fmtTime(m.receivedAt)}</div></div>)}</div>}
          </div>}
        </EmergencyCard> })}
    </div>)
}
