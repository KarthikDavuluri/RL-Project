import { useEffect, useState, useSyncExternalStore } from 'react'
import { Activity, ChevronDown } from 'lucide-react'
import { useApp } from '@/app/AppProvider'
import { connectSensor, disconnectSensor, getSensor, subscribeSensor } from '@/services/telemetry/bleSensor'
import { cn } from '@/utils/cn'
import { TransportModes } from './TransportModes'

interface Battery extends EventTarget { level: number; charging: boolean }
const NA = 'Not available'
const kb = (n = 0) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)
const ago = (t?: number) => (t ? `${Math.max(0, Math.round((Date.now() - t) / 1000))} s ago` : 'never')

/** Live telemetry from this device and its links. Every value is measured; anything the browser cannot read says so. */
export function TelemetryPanel({ className }: { className?: string }) {
  const { snapshot, transports } = useApp()
  const [open, setOpen] = useState(false)
  const [, tick] = useState(0)
  const [battery, setBattery] = useState<{ level: number; charging: boolean } | null>(null)
  const [gps, setGps] = useState<GeolocationCoordinates | null>(null), [gpsNote, setGpsNote] = useState('Waiting…')
  const [err, setErr] = useState('')
  const sensor = useSyncExternalStore(subscribeSensor, getSensor)

  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t) }, [])
  useEffect(() => {
    const get = (navigator as Navigator & { getBattery?: () => Promise<Battery> }).getBattery
    if (!get) return
    let b: Battery | null = null
    const read = () => b && setBattery({ level: Math.round(b.level * 100), charging: b.charging })
    void get.call(navigator).then((x) => { b = x; read(); x.addEventListener('levelchange', read); x.addEventListener('chargingchange', read) }).catch(() => undefined)
    return () => { b?.removeEventListener('levelchange', read); b?.removeEventListener('chargingchange', read) }
  }, [])
  // location is only requested once the panel is opened
  useEffect(() => {
    if (!open) return
    if (!navigator.geolocation) { setGpsNote(NA); return }
    const w = navigator.geolocation.watchPosition((p) => setGps(p.coords), (e) => { setGps(null); setGpsNote(e.code === 1 ? 'Permission denied' : 'No fix') }, { enableHighAccuracy: true })
    return () => navigator.geolocation.clearWatch(w)
  }, [open])

  // read status directly from the adapters so telemetry also works before anyone has opened a portal
  const bt = transports.bluetooth.getStatus()
  const up = bt.state === 'CONNECTED'
  const bat = battery ? `${battery.level}%${battery.charging ? ' charging' : ''}` : NA
  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn() } catch (e) { if ((e as Error).name !== 'NotFoundError') setErr((e as Error).message) } tick((n) => n + 1) }
  const group = (title: string, rows: [string, string][]) => (
    <div className="rounded-xl border border-line bg-panel/70 p-3"><div className="mb-1.5 text-xs font-semibold text-accent">{title}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="truncate text-right font-mono" title={v}>{v}</dd></div>)}</dl></div>)
  const btn = 'rounded-full border border-line px-3 py-1 text-xs font-medium hover:bg-white/10'

  return (
    <section aria-label="Telemetry" className={cn('shrink-0 border-t border-line bg-surface text-fg', className)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 overflow-hidden px-3 py-2 text-xs whitespace-nowrap sm:px-5">
        <Activity size={14} className="shrink-0 text-accent" /><span className="font-semibold">Telemetry</span>
        <span className="text-muted">Battery {bat}</span><span className="text-muted">Bluetooth {up ? 'connected' : 'not connected'}</span>
        {sensor?.connected && <span className="text-muted">{sensor.name}{sensor.battery !== undefined ? ` ${sensor.battery}%` : ''}</span>}
        <ChevronDown size={14} className={cn('ml-auto shrink-0 transition', !open && 'rotate-180')} />
      </button>
      {open && <div className="max-h-[45vh] overflow-y-auto px-3 pb-3 sm:px-5">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {group('This device', [['Battery', bat], ['Internet', navigator.onLine ? 'online' : 'offline'], ['Latitude', gps ? gps.latitude.toFixed(5) : gpsNote], ['Longitude', gps ? gps.longitude.toFixed(5) : gpsNote], ['Accuracy', gps ? `±${Math.round(gps.accuracy)} m` : gpsNote], ['Speed', gps?.speed != null ? `${(gps.speed * 3.6).toFixed(1)} km/h` : NA]])}
          {group('BLE adapter (protocol only)', [['State', bt.state.toLowerCase()], ['Device', up ? bt.deviceName ?? 'unnamed' : 'none'], ['Device battery', up && bt.deviceBattery !== undefined ? `${bt.deviceBattery}%` : NA], ['Sent', `${bt.txFrames ?? 0} · ${kb(bt.txBytes)}`], ['Received', `${bt.rxFrames ?? 0} · ${kb(bt.rxBytes)}`], ['Last activity', ago(bt.lastActivity)]])}
          {group('Bluetooth sensor', [['Device', sensor?.name ?? 'none'], ['State', sensor ? (sensor.connected ? 'connected' : 'disconnected') : 'not connected'], ['Battery', sensor?.battery !== undefined ? `${sensor.battery}%` : NA], ['Heart rate', sensor?.heartRate !== undefined ? `${sensor.heartRate} bpm` : NA], ['Updated', ago(sensor?.updatedAt)]])}
          {group('LAN HTTPS Relay (Live)', [['Wi-Fi link', transports.wifi.getStatus().state === 'CONNECTED' ? transports.wifi.getStatus().detail : 'not connected'], ['Nodes heard', String(snapshot?.peers ?? 0)], ['Messages waiting', String(snapshot?.pending ?? 0)], ['Messages failed', String(snapshot?.failed ?? 0)], ['Invalid dropped', String(snapshot?.droppedInvalid ?? 0)], ['Last sync', ago(snapshot?.lastSync ?? undefined)]])}
        </div>
        <div className="mt-2 rounded-xl border border-line bg-panel/70 p-3"><div className="mb-1.5 text-xs font-semibold text-accent">Offline-First Core (Optional Online Map Tiles)</div><TransportModes /></div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className={btn} onClick={() => void act(() => (up ? transports.bluetooth.disconnect() : transports.bluetooth.connect()))}>{up ? 'Disconnect bridge' : 'Connect bridge'}</button>
          <button type="button" className={btn} onClick={() => void act(async () => (sensor?.connected ? disconnectSensor() : connectSensor()))}>{sensor?.connected ? 'Disconnect sensor' : 'Connect sensor'}</button>
          {(err || sensor?.note) && <span role="status" className="text-xs text-yellow-200">{err || sensor?.note}</span>}
        </div>
      </div>}
    </section>)
}
