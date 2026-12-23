import { useEffect, useState } from 'react'
import { MessageSquareText, Copy } from 'lucide-react'
import { Button, Card, CardTitle, Field, Input, Notice } from '@/components/ui'
import { getSetting, setSetting } from '@/database/settings'
import { encodeSmsSos, smsLink, importSmsSos, type SmsSosFields } from '@/services/smsSos'

const KEY = 'sms.commandNumber'
const useCommandNumber = () => {
  const [n, setN] = useState<string | null>(null)
  useEffect(() => { void getSetting<string>(KEY, '').then(setN) }, [])
  return [n, async (v: string) => { await setSetting(KEY, v); setN(v) }] as const
}

/** Citizen: send this SOS as one text message. The phone decides whether it goes by tower or by satellite. */
export function SmsSosSend({ e }: { e: SmsSosFields }) {
  const [num] = useCommandNumber(), [copied, setCopied] = useState(false)
  const text = encodeSmsSos(e)
  return (
    <div className="space-y-2 rounded-xl border border-line p-3" onClick={(x) => x.stopPropagation()}>
      <div className="flex items-center gap-2 text-sm font-medium"><MessageSquareText size={16} className="text-accent" />No network? Send this SOS as a text message</div>
      <p className="text-xs text-muted">Uses your phone's own SMS. If a tower works it goes normally. On phones and networks with satellite texting it can go by satellite. RescueLink cannot tell which: check your phone after sending.</p>
      <code className="block rounded-lg bg-black/30 p-2 text-xs break-all" aria-label="SOS text">{text}</code>
      <div className="flex flex-wrap gap-2">
        <a className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-sm font-medium text-white" href={smsLink(num ?? '', text)}>
          <MessageSquareText size={14} />Send by SMS / satellite SMS</a>
        <Button size="sm" variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(text); setCopied(true) } catch { setCopied(false) } }}><Copy size={14} />{copied ? 'Copied' : 'Copy text'}</Button>
      </div>
      {num === '' && <p className="text-xs text-yellow-300">No command center number saved: you will type it in your SMS app. Save it in Settings → SMS / satellite texting.</p>}
    </div>)
}

/** Settings (every role): the number SOS texts go to. */
export function SmsSettings() {
  const [num, save] = useCommandNumber(), [v, setV] = useState(''), [ok, setOk] = useState(false)
  useEffect(() => { if (num !== null) setV(num) }, [num])
  return (
    <Card id="sms"><CardTitle>SMS / satellite texting</CardTitle>
      <p className="mb-3 text-sm text-muted">When there is no other way out, an SOS can be sent as one text message from your phone's SMS app — through any working tower, or by satellite on phones and networks that support satellite texting.</p>
      {ok && <div className="mb-3"><Notice tone="ok">Number saved.</Notice></div>}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Command center SMS number" hint="Include the country code, e.g. +91…"><Input value={v} inputMode="tel" onChange={(x) => { setV(x.target.value); setOk(false) }} placeholder="+91 98765 43210" /></Field>
        <Button size="sm" disabled={!/^\+?[\d\s-]{6,20}$/.test(v.trim()) && v.trim() !== ''} onClick={async () => { await save(v.trim()); setOk(true) }}>Save</Button>
      </div>
    </Card>)
}

/** Command center: paste received SOS texts to turn them into incidents. */
export function SmsImport() {
  const [text, setText] = useState(''), [from, setFrom] = useState(''), [res, setRes] = useState<{ added: string[]; errors: string[] } | null>(null), [err, setErr] = useState('')
  return (
    <Card id="sms-import" className="space-y-3"><CardTitle>Import SOS text messages</CardTitle>
      <p className="text-sm text-muted">Paste SOS texts received on the command center phone (one per line). Each becomes an incident, marked UNVERIFIED because a text cannot be checked like a signed radio packet.</p>
      <textarea aria-label="SOS text messages" className="min-h-24 w-full rounded-xl border border-line bg-surface p-2 font-mono text-xs" value={text} onChange={(x) => setText(x.target.value)} placeholder="SOS RL1|EMG-…" />
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Sender number (optional)"><Input value={from} onChange={(x) => setFrom(x.target.value)} placeholder="+91…" /></Field>
        <Button size="sm" disabled={!text.trim()} onClick={async () => { setErr(''); setRes(null); try { const r = await importSmsSos(text, from); setRes(r); if (r.added.length) setText('') } catch (x) { setErr((x as Error).message) } }}>Import</Button>
      </div>
      {err && <Notice tone="danger">{err}</Notice>}
      {res && !!res.added.length && <Notice tone="ok">Imported {res.added.length} SOS: {res.added.join(', ')}</Notice>}
      {res && res.errors.map((e, i) => <Notice key={i} tone="danger">{e}</Notice>)}
    </Card>)
}
