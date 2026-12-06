import { useState } from 'react'
import { Button, Card, CardTitle, Badge, Field, Input, Notice, Select, Textarea, Empty } from '@/components/ui'
import { useApp } from '@/app/AppProvider'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { fmtTime } from '@/utils/format'
import { listKeyRecords, installKey } from '@/security/keyring'
import { getTrust, initAuthority, getAuthority, clearTrust } from '@/security/identity'
import { createEnrolmentRequest, importProvisioningBundle, issueProvisioningBundle, parseEnrolmentRequest, deviceFingerprint, rotateKey, revokeDevice, isSelfRevoked, resetDeviceIdentity, exportKeyringEncrypted, importKeyringEncrypted } from '@/security/provisioning'
import { parseProvisioningCode } from '@/communication/MessageEncryption'
import { clearKeyring } from '@/security/keyring'
import type { CertRole } from '@/security/identity'

const Code = ({ text }: { text: string }) => (
  <div className="space-y-1"><Textarea readOnly value={text} rows={3} className="font-mono text-xs break-all" aria-label="Generated code" onFocus={(e) => e.currentTarget.select()} />
    <Button size="sm" variant="ghost" onClick={() => navigator.clipboard?.writeText(text)}>Copy</Button></div>)

export function SecurityPanel() {
  const { user, comm, refreshAuth } = useApp()
  const trust = useLive(() => getTrust(), []); const authority = useLive(async () => !!(await getAuthority()), [])
  const teams = (useLive(() => getDb().rescueTeams.toArray(), []) ?? []).filter((t) => t.userId); const selfRevoked = useLive(() => isSelfRevoked(), []); const keys = useLive(() => listKeyRecords(), []) ?? []; const devices = useLive(() => getDb().devices.toArray(), []) ?? []
  const [msg, setMsg] = useState<{ t: 'ok' | 'danger' | 'info'; s: string } | null>(null)
  const [f, setF] = useState({ name: '', enrol: '', bundle: '', fp: '', req: '', role: 'CITIZEN' as CertRole, out: '', outFp: '', devFp: '', pass: '', exp: '', grace: '24', legacy: '', team: '', replace: '' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }))
  const run = (fn: () => Promise<void>) => async () => { setMsg(null); try { await fn() } catch (e) { setMsg({ t: 'danger', s: (e as Error).message }) } }
  const isCommand = user?.role === 'COMMAND_CENTER'
  const onReq = (v: string) => {
    setF((x) => ({ ...x, req: v, devFp: '' }))
    try { const r = parseEnrolmentRequest(v); void deviceFingerprint(r).then((fp) => setF((x) => (x.req === v ? { ...x, devFp: `${r.name} · device key ${fp}` } : x))) } catch { /* not a valid request yet */ }
  }
  return (
    <Card id="security" className="space-y-4"><CardTitle>Network security & device provisioning</CardTitle>
      <p className="text-sm text-muted">Messages are sealed with a versioned network key (stored only vault-wrapped). Each device holds a non-extractable identity key and an authority-signed certificate, so receivers can tell <i>who</i> sent command messages. Keys travel only inside bundles encrypted to the receiving device.</p>
      {msg && <Notice tone={msg.t}>{msg.s}</Notice>}
      <div className="flex flex-wrap gap-2 text-xs"><Badge>{trust ? `Authority ${trust.fingerprint}` : 'No authority pinned (legacy/unprovisioned)'}</Badge>{trust && <Badge>Role {trust.cert[2]} · cert expires {fmtTime(trust.cert[6] * 1000)}</Badge>}{trust && <Badge>CRL v{trust.crl.v}</Badge>}{authority && <Badge className="text-violet">This device is the authority</Badge>}</div>
      {keys.length > 0 ? <ul className="text-sm">{keys.sort((a, b) => b.version - a.version).map((k) => <li key={k.version} className="flex justify-between border-t border-line py-1"><span>Key v{k.version} <span className="font-mono text-xs text-muted">{k.fingerprint}</span></span><span className={k.status === 'ACTIVE' ? 'text-green-300' : k.status === 'PREVIOUS' ? 'text-yellow-300' : 'text-muted'}>{k.status}{k.retireAt && k.status === 'PREVIOUS' ? ` until ${fmtTime(k.retireAt)}` : ''}</span></li>)}</ul> : <Empty>No network key installed — SOS packets go out unsigned and are shown as Unverified.</Empty>}

      {!trust && isCommand && <div className="space-y-2 rounded-xl border border-line p-3"><div className="font-medium">Start a new secure network (this device becomes the authority)</div>
        <div className="flex flex-wrap items-end gap-2"><Field label="Command center name"><Input value={f.name} onChange={set('name')} /></Field><Button onClick={run(async () => { const t = await initAuthority({ name: f.name || user!.displayName }); await installKey(crypto.getRandomValues(new Uint8Array(32)), 1); setMsg({ t: 'ok', s: `Authority created. Read this fingerprint to every device owner: ${t.fingerprint}` }) })}>Initialize authority</Button></div></div>}

      {selfRevoked && <Notice tone="danger">This device was REVOKED by the authority and can never regain trust. Create a new identity, then ask the command center for a new bundle. Your local emergency data is kept. <Button size="sm" variant="danger" className="ml-2" onClick={run(async () => { if (!confirm('Create a new identity for this device? The current identity stays revoked.')) return; await resetDeviceIdentity(); setMsg({ t: 'ok', s: 'New identity created. Reload, then enrol again.' }) })}>Re-enrol this device as new</Button></Notice>}
      {!authority && <div className="space-y-3 rounded-xl border border-line p-3"><div className="font-medium">{trust ? 'Refresh keys / join a different authority' : 'Join an existing secure network'}</div>{trust && <p className="text-xs text-muted">Use this when this device missed key rotations for longer than the grace period, was offline for days, or the command-center device was replaced. Keys never silently downgrade: only a bundle you explicitly import changes them.</p>}
        <div className="flex flex-wrap items-end gap-2"><Field label="This device's name"><Input value={f.enrol} onChange={set('enrol')} placeholder={user?.displayName} /></Field><Button variant="secondary" onClick={run(async () => { const c = await createEnrolmentRequest(f.enrol || user!.displayName); setF((x) => ({ ...x, out: c })) })}>Create enrolment request</Button></div>
        {f.out.startsWith('RLE1-') && <><p className="text-xs text-muted">Give this request to the command center (it contains public keys only).</p><Code text={f.out} /></>}
        <Field label="Provisioning bundle from the command center (RLP1-…)"><Textarea value={f.bundle} onChange={set('bundle')} rows={3} className="font-mono text-xs" /></Field>
        <Field label="Authority fingerprint as read out by the command center" hint="Must match exactly — this is what stops a fake authority."><Input value={f.fp} onChange={set('fp')} placeholder="xxxx-xxxx-xxxx-xxxx" /></Field>
        {trust && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.replace === '1'} onChange={(e) => setF((x) => ({ ...x, replace: e.target.checked ? '1' : '' }))} />The command-center device was replaced (accept a DIFFERENT authority; clears current keys)</label>}
        <Button onClick={run(async () => { const r = await importProvisioningBundle(f.bundle, f.fp, { replaceTrust: f.replace === '1' }); setMsg({ t: 'ok', s: `Provisioned as ${r.role}, key v${r.keyVersion}.` }); await refreshAuth(); setF((x) => ({ ...x, bundle: '', fp: '', out: '' })) })}>Import bundle</Button>
        <details className="text-xs text-muted"><summary className="cursor-pointer">Legacy single-key code (RLK1, no node authentication)</summary><div className="mt-2 flex gap-2"><Input value={f.legacy} onChange={set('legacy')} placeholder="RLK1-…" /><Button size="sm" variant="secondary" onClick={run(async () => { await clearKeyring(); await installKey(await parseProvisioningCode(f.legacy), 1); setF((x) => ({ ...x, legacy: '' })); setMsg({ t: 'info', s: 'Legacy key installed as v1 (vault-wrapped). Consider joining a secure network instead.' }) })}>Install</Button></div></details></div>}

      {authority && <div className="space-y-3 rounded-xl border border-line p-3"><div className="font-medium">Provision a device</div>
        <Field label="Enrolment request from the device (RLE1-…)"><Textarea value={f.req} onChange={(e) => onReq(e.target.value)} rows={3} className="font-mono text-xs" /></Field>
        {f.devFp && <p className="text-xs text-muted">Requesting device: {f.devFp}</p>}
        <div className="flex flex-wrap items-end gap-2"><Field label="Role"><Select value={f.role} onChange={set('role')}><option value="CITIZEN">Citizen</option><option value="RESCUE_TEAM">Rescue team</option><option value="RELAY">Relay</option><option value="COMMAND_CENTER">Command center</option></Select></Field>
          {f.role === 'RESCUE_TEAM' && <Field label="Team"><Select value={f.team} onChange={set('team')}><option value="">Select team…</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>}
          <Button onClick={run(async () => { const r = await issueProvisioningBundle(f.req, f.role, { teamId: f.role === 'RESCUE_TEAM' ? f.team || undefined : undefined }); setF((x) => ({ ...x, out: r.code, outFp: r.authorityFingerprint, req: '', devFp: '' })) })}>Issue bundle</Button></div>
        {f.out.startsWith('RLP1-') && <><Notice tone="warn">Read this authority fingerprint aloud to the device owner: <b className="font-mono text-base">{f.outFp}</b></Notice><Code text={f.out} /></>}</div>}

      {authority && <div className="space-y-3 rounded-xl border border-line p-3"><div className="font-medium">Provisioned devices</div>
        {devices.length ? <ul className="text-sm">{devices.map((d) => <li key={d.nodeId} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-1.5"><span>{d.name} <span className="text-xs text-muted">· {d.role} · key v{d.lastKeyVersion ?? '?'} · <span className="font-mono">{d.nodeId.slice(0, 14)}</span></span></span>{d.revoked ? <Badge className="text-red-300">revoked</Badge> : d.nodeId !== trust?.cert[1] && <Button size="sm" variant="danger" onClick={run(async () => { if (!confirm(`Revoke ${d.name}? The key will be rotated without it.`)) return; const r = await revokeDevice(d.nodeId, comm); setMsg({ t: 'ok', s: `Revoked. CRL v${r.crl.v}; key rotated to v${r.rotatedTo}.` }) })}>Revoke</Button>}</li>)}</ul> : <Empty>No devices provisioned yet.</Empty>}
        <div className="flex flex-wrap items-end gap-2"><Field label="Grace period for old key (hours)"><Input type="number" min={1} value={f.grace} onChange={set('grace')} className="w-28" /></Field><Button variant="secondary" onClick={run(async () => { const r = await rotateKey(comm, { graceMs: Math.max(1, +f.grace || 24) * 3600_000 }); setMsg({ t: 'ok', s: `Rotated to key v${r.version}; ${r.sent} wrapped update(s) queued. Devices out of range receive theirs when they next appear.` }) })}>Rotate network key</Button></div>
        <div className="flex flex-wrap items-end gap-2"><Field label="Key-export passphrase (10+ chars)"><Input type="password" value={f.pass} onChange={set('pass')} autoComplete="off" /></Field><Button size="sm" variant="ghost" onClick={run(async () => { const c = await exportKeyringEncrypted(f.pass); setF((x) => ({ ...x, exp: c })) })}>Export encrypted keyring</Button></div>
        {f.exp && <Code text={f.exp} />}</div>}
      {trust && !authority && <div className="flex flex-wrap items-end gap-2"><Field label="Key-export code (RLK2-…) and passphrase"><Input value={f.legacy} onChange={set('legacy')} placeholder="RLK2-…" /></Field><Input type="password" value={f.pass} onChange={set('pass')} className="w-48" aria-label="passphrase" /><Button size="sm" variant="secondary" onClick={run(async () => { const n = await importKeyringEncrypted(f.legacy, f.pass); setMsg({ t: 'ok', s: `Imported ${n} key version(s).` }) })}>Import</Button></div>}
      {trust && <Button size="sm" variant="ghost" onClick={run(async () => { if (!confirm('Remove trust and keys from this device? You will have to re-provision it.')) return; await clearTrust(); await clearKeyring(); setMsg({ t: 'info', s: 'Trust removed.' }) })}>Remove trust & keys from this device</Button>}
    </Card>)
}
