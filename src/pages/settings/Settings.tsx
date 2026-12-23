import { useRef, useState } from 'react'
import { Button, Card, CardTitle, Field, Input, Notice, Empty, Badge } from '@/components/ui'
import { useApp } from '@/app/AppProvider'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { exportEncrypted, restoreAll, isEncryptedBackup, decryptBackup } from '@/database/backup'
import { download, fmtTime } from '@/utils/format'
import { SecurityPanel } from '@/components/security/SecurityPanel'
import { importTiles, deletePackage } from '@/services/maps/tiles'
import { importGeoJson } from '@/services/maps/geojsonImport'
import { importPmtiles, listRelayPacks, downloadRelayPack, type RelayPack } from '@/services/maps/pmtilesPacks'
import { RelayPanel } from '@/components/communication/RelayPanel'
import { SatellitePanel } from '@/components/communication/SatellitePanel'
import { SmsSettings } from '@/components/emergency/SmsSos'
import { DevicePrefs } from '@/components/ui/DevicePrefs'
import { LOGIN_ENABLED } from '@/config'
import { provisionCommandOperator, changePassword, verifyCurrentPassword } from '@/services/auth'
import { renamePackage, coverageAt } from '@/services/maps/coverage'
import { lastKnownFix } from '@/hooks/useGeolocation'
import { setSetting, getSetting } from '@/database/settings'
import { can } from '@/security/permissions'
import { getViolations } from '@/app/networkGuard'

export function SettingsPage() {
  const { user, comm, transports, profile } = useApp()
  const [msg, setMsg] = useState<{ t: 'ok' | 'danger' | 'info'; s: string } | null>(null)
  const say = (t: 'ok' | 'danger' | 'info', s: string) => setMsg({ t, s })
  const pkgs = useLive(() => getDb().mapPackages.toArray(), [])
  const localOn = useLive(() => getSetting('local.enabled', true), [])
  const audit = useLive(() => getDb().auditLogs.orderBy('at').reverse().limit(15).toArray(), [])
  const [pass, setPass] = useState({ bk: '', re: '', old: '', nw: '' }), [rename, setRename] = useState<{ id: string; name: string } | null>(null)
  const [localOpt, setLocalOpt] = useState<boolean | null>(null)
  const [op, setOp] = useState({ u: '', n: '', p: '' }), [mapName, setMapName] = useState('')
  const packInput = useRef<HTMLInputElement>(null)
  const [relayPacks, setRelayPacks] = useState<RelayPack[] | null>(null)
  const tileInput = useRef<HTMLInputElement>(null), geoInput = useRef<HTMLInputElement>(null), restoreInput = useRef<HTMLInputElement>(null)
  const guard = (fn: () => Promise<void>) => async () => { try { await fn() } catch (e) { say('danger', (e as { issues?: { message: string }[] }).issues?.[0]?.message ?? (e as Error).message) } }
  return (
    <div className="mx-auto max-w-4xl space-y-4"><h1 className="text-2xl font-semibold">Settings</h1>
      {msg && <Notice tone={msg.t}>{msg.s}</Notice>}
      <Card><CardTitle>This device</CardTitle><dl className="grid grid-cols-2 gap-1 text-sm"><dt className="text-muted">Signed in as</dt><dd>{user?.displayName} ({user?.role})</dd><dt className="text-muted">Device profile</dt><dd className="font-mono">{profile}</dd><dt className="text-muted">Node ID</dt><dd className="truncate font-mono text-xs">{comm?.nodeId ?? '—'}</dd></dl>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={localOpt ?? !!localOn} onChange={async (e) => { setLocalOpt(e.target.checked); await setSetting('local.enabled', e.target.checked); e.target.checked ? await transports.local.connect() : await transports.local.disconnect() }} />Enable same-device "local tabs" channel (development; not a radio)</label>
        <p className="mt-1 text-xs text-muted">Open another window with <code>?node=name</code> to run a second node on this device.</p></Card>

      <SecurityPanel />

      <RelayPanel />
      <SatellitePanel />
      <SmsSettings />

      <DevicePrefs />

      <Card id="maps"><CardTitle>Offline maps</CardTitle>
        <p className="mb-3 text-sm text-muted">Import tile pyramids (<code>z/x/y.png</code> folder) and GeoJSON (shelters, hospitals, zones, roads) <b>before</b> an emergency. Tiles are stored in this device's database; imported packs are never uploaded anywhere. Online map layers are used only while the device is online.</p>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input ref={packInput} type="file" accept=".pmtiles" hidden aria-label="Map pack file" onChange={guard(async () => { const f = packInput.current?.files?.[0]; if (!f) return; say('info', `Importing ${f.name}…`); const p = await importPmtiles(mapName.trim() || f.name, f); say('ok', `Imported ${p.name}: ${p.description}.`); if (packInput.current) packInput.current.value = '' })} />
          <Button size="sm" onClick={() => packInput.current?.click()}>Import Offline Map Pack (.pmtiles)</Button>
          <Button size="sm" variant="ghost" onClick={guard(async () => { const list = await listRelayPacks(); setRelayPacks(list); if (!list.length) say('info', 'No map packs offered. Open the app from the relay and put .pmtiles files in server/maps/ on that computer.') })}>Check relay for map packs</Button>
        </div>
        {!!relayPacks?.length && <ul className="mb-3 space-y-1 text-sm">{relayPacks.map((r) => <li key={r.name} className="flex flex-wrap items-center justify-between gap-2"><span>{r.name} <span className="text-xs text-muted">{(r.size / 1048576).toFixed(1)} MB</span></span><Button size="sm" variant="secondary" onClick={guard(async () => { say('info', `Downloading ${r.name} from the relay…`); const p = await downloadRelayPack(r.name); say('ok', `${p.name} is stored on this device and works offline.`) })}>Save on this device</Button></li>)}</ul>}
        <div className="mb-3 flex flex-wrap items-end gap-2"><Field label="Package name"><Input value={mapName} onChange={(e) => setMapName(e.target.value)} placeholder="e.g. City centre z10-16" /></Field>
          <input ref={tileInput} type="file" multiple hidden {...({ webkitdirectory: '' } as object)} onChange={guard(async () => { const fs = Array.from(tileInput.current?.files ?? []); if (!fs.length) return; say('info', `Importing ${fs.length} files…`); const p = await importTiles(mapName.trim() || 'Tile package', fs.map((f) => ({ path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, blob: f }))); say('ok', `Imported ${p.tileCount} tiles (z${p.minZoom}–${p.maxZoom}).`); if (tileInput.current) tileInput.current.value = '' })} />
          <Button size="sm" onClick={() => tileInput.current?.click()}>Import tile folder…</Button>
          <input ref={geoInput} type="file" accept=".geojson,.json,application/json" hidden onChange={guard(async () => { const f = geoInput.current?.files?.[0]; if (!f) return; const r = await importGeoJson(mapName.trim() || f.name, JSON.parse(await f.text())); say('ok', `Imported ${r.shelters} shelters, ${r.hospitals} hospitals, ${r.zones} zones, ${r.roads} roads.`); if (geoInput.current) geoInput.current.value = '' })} />
          <Button size="sm" variant="secondary" onClick={() => geoInput.current?.click()}>Import GeoJSON…</Button>
          <Button size="sm" variant="ghost" onClick={guard(async () => { const j = await (await fetch('/map-data/sample-region.geojson')).json(); const r = await importGeoJson('SAMPLE region (bundled, not real)', j, { sample: true }); say('ok', `Loaded bundled SAMPLE dataset: ${r.shelters} shelters, ${r.hospitals} hospitals.`) })}>Load bundled SAMPLE data</Button></div>
        {pkgs?.length ? <ul className="divide-y divide-line">{pkgs.map((p) => { const fix = lastKnownFix(); const cov = fix && p.kind === 'TILES' ? coverageAt([p], fix.lat, fix.lng) : null; return (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span className="min-w-0">
            {rename?.id === p.id ? <span className="flex gap-2"><Input value={rename.name} onChange={(e) => setRename({ id: p.id, name: e.target.value })} aria-label="Package name" /><Button size="sm" onClick={guard(async () => { await renamePackage(p.id, rename.name); setRename(null) })}>Save</Button></span> : <>{p.name} {p.isSample && <Badge className="text-yellow-300">SAMPLE</Badge>}</>}
            <span className="block text-xs text-muted">{p.kind} · {p.tileCount ? `${p.tileCount} tiles, z${p.minZoom}–${p.maxZoom}` : p.description} · {fmtTime(p.importedAt)}</span>
            {p.bounds && <span className="block text-xs text-muted">Region: {p.bounds[0].toFixed(3)}…{p.bounds[2].toFixed(3)}°N, {p.bounds[1].toFixed(3)}…{p.bounds[3].toFixed(3)}°E{cov ? (cov.covered ? <b className="ml-1 text-green-300"> · covers your last known location</b> : <b className="ml-1 text-yellow-300"> · does not cover your last known location</b>) : ''}</span>}</span>
            <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setRename({ id: p.id, name: p.name })}>Rename</Button><Button size="sm" variant="ghost" onClick={guard(() => deletePackage(p.id))}>Delete</Button></span></li>) })}</ul> : <Empty>No map packages installed.</Empty>}</Card>

      {can(user?.role, 'account.provision') && <Card><CardTitle>Command operators</CardTitle><div className="grid gap-2 sm:grid-cols-3"><Field label="Username"><Input value={op.u} onChange={(e) => setOp({ ...op, u: e.target.value })} /></Field><Field label="Display name"><Input value={op.n} onChange={(e) => setOp({ ...op, n: e.target.value })} /></Field><Field label="Password"><Input type="password" value={op.p} onChange={(e) => setOp({ ...op, p: e.target.value })} /></Field></div>
        <Button className="mt-3" size="sm" variant="secondary" onClick={guard(async () => { await provisionCommandOperator(user!, op.u, op.n, op.p); setOp({ u: '', n: '', p: '' }); say('ok', 'Operator created') })}>Create operator account</Button><p className="mt-2 text-xs text-muted">Rescue-team accounts: Command → Teams → Register team.</p></Card>}

      {LOGIN_ENABLED && <Card><CardTitle>Change password</CardTitle><div className="grid gap-2 sm:grid-cols-3"><Field label="Current"><Input type="password" value={pass.old} onChange={(e) => setPass({ ...pass, old: e.target.value })} autoComplete="current-password" /></Field><Field label="New"><Input type="password" value={pass.nw} onChange={(e) => setPass({ ...pass, nw: e.target.value })} autoComplete="new-password" /></Field>
        <div className="flex items-end"><Button size="sm" variant="secondary" onClick={guard(async () => { await changePassword(user!.id, pass.old, pass.nw); setPass({ ...pass, old: '', nw: '' }); say('ok', 'Password changed') })}>Change</Button></div></div></Card>}

      <Card><CardTitle>Encrypted backup & restore</CardTitle>
        <p className="mb-3 text-sm text-muted">A backup contains password hashes, the network key and all emergency data, so it is always encrypted with a passphrase you choose (AES-256-GCM, PBKDF2 310k). Lose the passphrase and the backup is unrecoverable.</p>
        <div className="flex flex-wrap items-end gap-2"><Field label="Backup passphrase"><Input type="password" value={pass.bk} onChange={(e) => setPass({ ...pass, bk: e.target.value })} autoComplete="off" /></Field>
          <Button size="sm" variant="secondary" onClick={guard(async () => { download(`rescuelink-backup-${profile}-${Date.now()}.rlbackup.json`, JSON.stringify(await exportEncrypted(pass.bk))); say('ok', 'Encrypted backup downloaded.') })}>Export encrypted backup</Button></div>
        {can(user?.role, 'data.restore') ? <div className="mt-3 flex flex-wrap items-end gap-2">{LOGIN_ENABLED && <Field label="Your password (re-authentication)"><Input type="password" value={pass.re} onChange={(e) => setPass({ ...pass, re: e.target.value })} autoComplete="current-password" /></Field>}
          <input ref={restoreInput} type="file" accept="application/json,.json" hidden onChange={guard(async () => { const f = restoreInput.current?.files?.[0]; if (!f) return; if (LOGIN_ENABLED && !(await verifyCurrentPassword(user!.id, pass.re))) throw new Error('Re-authentication failed: wrong password'); if (!confirm('Restoring REPLACES all data on this device and signs everyone out. Continue?')) return
            const raw = JSON.parse(await f.text()); const n = await restoreAll(isEncryptedBackup(raw) ? await decryptBackup(raw, pass.bk) : raw); say('ok', `Restored ${n} records. Reload the app.`); if (restoreInput.current) restoreInput.current.value = '' })} />
          <Button size="sm" variant="outline" onClick={() => restoreInput.current?.click()}>Restore from file…</Button></div> : <p className="mt-3 text-xs text-muted">Restoring a backup replaces all accounts, so only command-center operators may do it.</p>}</Card>

      <Card><CardTitle>Offline guarantee</CardTitle><p className="text-sm text-muted">External requests blocked by the in-app guard this session: <b className={getViolations().length ? 'text-red-300' : 'text-green-300'}>{getViolations().length}</b></p>
        {getViolations().map((v, i) => <div key={i} className="font-mono text-xs text-red-300">{v.via} {v.url}</div>)}</Card>
      <Card><CardTitle>Recent audit log</CardTitle><ul className="space-y-1 text-xs">{audit?.map((a) => <li key={a.id} className="flex justify-between gap-2"><span>{a.action} {a.target ?? ''}</span><span className="text-muted">{fmtTime(a.at)}</span></li>)}</ul></Card>
    </div>)
}
