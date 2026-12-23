import { useState } from 'react'
import { SatelliteDish } from 'lucide-react'
import { Button, Card, CardTitle, Notice, Badge } from '@/components/ui'
import { useApp } from '@/app/AppProvider'

/**
 * Satellite gateway. A laptop with an Iridium modem (or the satellite SIMULATOR on the relay computer) carries emergency
 * traffic out of the disaster zone. Phones never need a modem: they reach this laptop over the local mesh.
 */
export function SatellitePanel() {
  const { transports, snapshot } = useApp()
  const sat = transports.satellite
  const s = snapshot?.transports.satellite ?? sat.getStatus()
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const up = s.state === 'CONNECTED'
  const go = (fn: () => Promise<unknown>) => async () => { setErr(''); setBusy(true); try { await fn() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  return (
    <Card id="satellite" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <CardTitle><span className="inline-flex items-center gap-2"><SatelliteDish size={18} className="text-accent" />Satellite gateway (Iridium SBD)</span></CardTitle>
        <Badge className={up ? 'text-green-300' : s.state === 'ERROR' ? 'text-red-300' : 'text-muted'}>{up ? (sat.simulated ? 'SIMULATED' : 'CONNECTED') : s.state}</Badge>
      </div>
      <p className="text-sm text-muted">When this laptop is connected, emergency messages (SOS, confirmations, status) that reach it over the local network are also sent by satellite to the control room outside the disaster zone, and replies come back the same way.</p>
      <p className="text-sm">Status: <b>{s.detail}</b></p>
      {up && sat.simulated && <Notice tone="warn">Satellite SIMULATOR: messages go through the relay computer, not to space. Use it to train and demonstrate. With a real Iridium modem the same code is used.</Notice>}
      {err && <Notice tone="danger">{err}</Notice>}
      {s.lastError && !up && <div className="text-xs text-red-300">Last error: {s.lastError}</div>}
      <div className="flex flex-wrap gap-2">
        {up ? <>
          <Button size="sm" variant="secondary" disabled={busy} onClick={go(() => sat.checkMailbox())}>Check for messages</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={go(() => sat.disconnect())}>Disconnect</Button>
        </> : <>
          <Button size="sm" disabled={busy || s.state === 'UNSUPPORTED' || s.state === 'CONNECTING'} onClick={go(() => sat.connect())}>Connect satellite modem (USB)</Button>
          <Button size="sm" variant="secondary" disabled={busy || s.state === 'CONNECTING'} onClick={go(() => sat.connectSimulated())}>Use satellite simulator</Button>
        </>}
      </div>
      <details className="text-xs text-muted"><summary className="cursor-pointer">What a real satellite link needs</summary><ul className="mt-1 list-disc pl-5">{sat.getCapabilities().requirements.map((r) => <li key={r}>{r}</li>)}</ul></details>
    </Card>)
}
