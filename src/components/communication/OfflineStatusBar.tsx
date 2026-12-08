import { Bluetooth, Radio, Network, WifiOff, Inbox, RefreshCw, ShieldCheck, ShieldAlert } from 'lucide-react'
import { useApp } from '@/app/AppProvider'
import { timeAgo } from '@/utils/format'
import { cn } from '@/utils/cn'
import type { TransportStatus } from '@/communication/TransportInterface'

function Chip({ icon, label, value, tone, title }: { icon: React.ReactNode; label: string; value: string; tone: 'ok' | 'bad' | 'warn' | 'idle'; title?: string }) {
  return (
    <span title={title} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-2.5 py-1 text-xs">
      <span className={cn({ ok: 'text-green-400', bad: 'text-red-400', warn: 'text-yellow-400', idle: 'text-muted' }[tone])}>{icon}</span>
      <span className="text-muted">{label}:</span><span className={cn('font-medium', { ok: 'text-green-300', bad: 'text-red-300', warn: 'text-yellow-300', idle: 'text-fg' }[tone])}>{value}</span>
    </span>)
}
const tr = (s?: TransportStatus): { v: string; t: 'ok' | 'bad' | 'warn' | 'idle' } =>
  !s ? { v: '—', t: 'idle' } : s.state === 'CONNECTED' ? { v: 'Connected', t: 'ok' } : s.state === 'UNSUPPORTED' ? { v: 'Unsupported', t: 'idle' } : s.state === 'ERROR' ? { v: 'Error', t: 'bad' } : s.state === 'CONNECTING' ? { v: 'Connecting', t: 'warn' } : { v: 'Disconnected', t: 'bad' }

/** Always-visible honest status: values come from real transport state, never from simulation. */
export function OfflineStatusBar({ className }: { className?: string }) {
  const { snapshot: s, online } = useApp()
  const bt = tr(s?.transports.bluetooth), lo = tr(s?.transports.lora)
  return (
    <div className={cn('flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0', className)} aria-label="Communication status" tabIndex={0}>
      <Chip icon={<WifiOff size={13} />} label="Offline Mode" value="ACTIVE" tone="ok" title={online ? 'Offline-First Core (Optional Online Map Tiles): messages never go to the internet.' : 'No internet – RescueLink runs fully offline.'} />
      <Chip icon={<Bluetooth size={13} />} label="Bluetooth" value={bt.v} tone={bt.t} title={`BLE / LoRa Adapters (Simulated / Protocol Adapter Only). ${s?.transports.bluetooth?.detail ?? ''}`} />
      <Chip icon={<Radio size={13} />} label="LoRa Radio" value={lo.v} tone={lo.t} title={`BLE / LoRa Adapters (Simulated / Protocol Adapter Only). ${s?.transports.lora?.detail ?? ''}`} />
      <Chip icon={<Network size={13} />} label="Mesh" value={s?.meshActive ? 'Active' : 'Inactive'} tone={s?.meshActive ? 'ok' : 'idle'} title={s ? `${s.peers} peer node(s) heard` : ''} />
      {s?.selfRevoked ? <Chip icon={<ShieldAlert size={13} />} label="Security" value="DEVICE REVOKED" tone="bad" title="The authority revoked this device. Re-enrol it as a new device in Settings." />
        : s && s.unknownKeyDrops > 0 ? <Chip icon={<ShieldAlert size={13} />} label="Security" value="key outdated — re-provision" tone="bad" title="Packets sealed with a newer key version were refused. Get a new provisioning bundle (Settings → Network security)." />
        : <Chip icon={<ShieldCheck size={13} />} label="Security" value={s?.keyVersion ? `key v${s.keyVersion}${s.authorityPinned ? ' · certified' : ' · legacy'}` : 'no key'} tone={s?.keyVersion && s.authorityPinned ? 'ok' : 'warn'} title={s?.authorityPinned ? 'Messages are sealed and signed by this device certificate' : 'Not provisioned: other devices will refuse this device’s messages'} />}
      <Chip icon={<Inbox size={13} />} label="Pending" value={String(s?.pending ?? 0)} tone={(s?.pending ?? 0) > 0 ? 'warn' : 'idle'} />
      <Chip icon={<RefreshCw size={13} />} label="Last sync" value={s?.lastSync ? timeAgo(s.lastSync) : 'never'} tone="idle" />
      {s?.transports.wifi?.state === 'CONNECTED' && <Chip icon={<Network size={13} />} label="Wi-Fi link" value={s.transports.wifi.hardwareVerified ? 'device in reach' : 'waiting for a device'} tone={s.transports.wifi.hardwareVerified ? 'ok' : 'idle'} title={`LAN HTTPS Relay (Live). ${s.transports.wifi.detail}`} />}
      {s?.transports.local?.state === 'CONNECTED' && <Chip icon={<Network size={13} />} label="Local tabs" value="this device only" tone="idle" title="Same-device BroadcastChannel – not a radio" />}
    </div>)
}
