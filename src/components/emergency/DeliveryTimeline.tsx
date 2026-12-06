import { Check, Circle } from 'lucide-react'
import { STATUS_ORDER, STATUS_LABEL, type EmergencyStatus } from '@/types'
import { cn } from '@/utils/cn'
/** Shows exactly how far an SOS has *actually* progressed. Steps are only ticked when evidence (ack/relay notice/send) exists. */
export function DeliveryTimeline({ status }: { status: EmergencyStatus }) {
  const at = STATUS_ORDER.indexOf(status)
  return (
    <ol className="space-y-1.5" aria-label="Delivery status">
      {STATUS_ORDER.map((s, i) => (
        <li key={s} className={cn('flex items-center gap-2 text-sm', i <= at ? 'text-fg' : 'text-muted/60')}>
          {i <= at ? <Check size={14} className="text-ok" /> : <Circle size={12} />}{STATUS_LABEL[s]}{i === at && <span className="ml-1 rounded bg-accent/20 px-1.5 text-[10px] text-accent">current</span>}
        </li>))}
    </ol>)
}
export const deliveryBanner = (status: EmergencyStatus): { tone: 'warn' | 'info' | 'ok'; text: string } =>
  status === 'CREATED' || status === 'QUEUED' ? { tone: 'warn', text: 'SOS STORED LOCALLY — WAITING FOR COMMUNICATION NODE.' }
  : status === 'TRANSMITTING' ? { tone: 'info', text: 'Transmitted to a communication node. Waiting for acknowledgement — not confirmed delivered yet.' }
  : status === 'RELAYED' ? { tone: 'info', text: 'A relay node forwarded your SOS. Waiting for the command center to acknowledge.' }
  : { tone: 'ok', text: status === 'RESOLVED' ? 'Resolved.' : 'Command center has confirmed receipt.' }
