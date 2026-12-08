import { useEffect, useState } from 'react'
import { Button, Card, CardTitle, Field, Input, Notice } from '@/components/ui'
import { useApp } from '@/app/AppProvider'
import { getRelayConfig, setRelayToken, setStandbyRelay } from '@/communication/pairing'

/** Pairing code for the relay that serves this page, and an optional standby relay. */
export function RelayPanel() {
  const { transports, snapshot } = useApp()
  const [code, setCode] = useState(''), [standby, setStandby] = useState('')
  const [saved, setSaved] = useState<{ token: boolean; standby: string }>({ token: false, standby: '' })
  const [msg, setMsg] = useState<{ t: 'ok' | 'danger'; s: string } | null>(null)
  const load = async () => { const c = await getRelayConfig(); setSaved({ token: !!c.token, standby: c.standby?.origin ?? '' }) }
  useEffect(() => { void load() }, [])
  const run = (fn: () => Promise<unknown>, ok: string) => async () => { try { await fn(); await load(); setMsg({ t: 'ok', s: ok }); void transports.wifi.connect() } catch (e) { setMsg({ t: 'danger', s: (e as Error).message }) } }
  const status = snapshot?.transports.wifi ?? transports.wifi.getStatus()
  return (
    <Card id="relay"><CardTitle>Wi-Fi relay · LAN HTTPS Relay (Live)</CardTitle>
      <p className="mb-3 text-sm text-muted">Status: <b className="text-fg">{status.detail}</b>{transports.wifi.activeRelay() === 'standby' ? ' (using the standby relay)' : ''}</p>
      {msg && <div className="mb-3"><Notice tone={msg.t}>{msg.s}</Notice></div>}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Pairing code or link" hint={saved.token ? 'A code is saved. It changes when the relay restarts.' : 'Shown on the relay computer, or scan its QR code.'}><Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" /></Field>
        <Button size="sm" disabled={!code.trim()} onClick={run(async () => { await setRelayToken(code); setCode('') }, 'Pairing code saved.')}>Pair</Button>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <Field label="Standby relay pairing link (optional)" hint={saved.standby ? `Standby: ${saved.standby}` : 'e.g. other-laptop.local:8443/#pair=CODE'}><Input value={standby} onChange={(e) => setStandby(e.target.value)} autoComplete="off" /></Field>
        <Button size="sm" variant="secondary" disabled={!standby.trim()} onClick={run(async () => { await setStandbyRelay(standby); setStandby('') }, 'Standby relay saved. Install its certificate on this device too.')}>Save standby</Button>
        {saved.standby && <Button size="sm" variant="ghost" onClick={run(() => setStandbyRelay(''), 'Standby relay removed.')}>Remove standby</Button>}
      </div>
    </Card>)
}
