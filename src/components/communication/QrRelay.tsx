/** Air-gapped relay screen: show a held packet as QR codes, or scan another device's screen. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { QrCode } from 'lucide-react'
import { Button, Empty, Field, Modal, Notice, Select, Textarea } from '@/components/ui'
import { useApp } from '@/app/AppProvider'
import { useT } from '@/i18n'
import { QrCollector, shareablePackets, toQrParts, type Shareable } from '@/communication/qrRelay'
import { decodeMessage } from '@/communication/MessageSerializer'
import { cn } from '@/utils/cn'

export function QrRelayButton() {
  const [open, setOpen] = useState(false); const t = useT()
  return (<>
    <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-full border border-line bg-white/5 px-3 py-1.5 text-sm font-medium hover:bg-white/10" title="Air-Gapped QR Relay (Live)"><QrCode size={16} />{t('QR relay')}</button>
    <Modal open={open} onClose={() => setOpen(false)} title="Air-Gapped QR Relay (Live)">{open && <QrRelayPanel />}</Modal>
  </>)
}

function QrRelayPanel() {
  const [tab, setTab] = useState<'share' | 'scan'>('share'); const t = useT()
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Hand a signed packet to another device with no Wi-Fi and no relay. The receiver checks the signature before accepting it.</p>
      <div className="flex gap-2">{(['share', 'scan'] as const).map((k) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={cn('rounded-full border px-4 py-1.5 text-sm', tab === k ? 'border-accent bg-accent/15' : 'border-line text-muted')}>{t(k === 'share' ? 'Share via QR' : 'Scan QR')}</button>)}</div>
      {tab === 'share' ? <Share /> : <Scan />}
    </div>)
}

function Share() {
  const { comm } = useApp()
  const [list, setList] = useState<Shareable[] | null>(null), [pick, setPick] = useState('')
  const [parts, setParts] = useState<string[]>([]), [i, setI] = useState(0), [img, setImg] = useState(''), [err, setErr] = useState('')
  useEffect(() => { void shareablePackets().then((l) => { setList(l); setPick(l[0]?.messageId ?? '') }) }, [])
  useEffect(() => {
    let alive = true; setParts([]); setI(0); setErr('')
    const item = list?.find((x) => x.messageId === pick); if (!item || !comm) return
    void comm.forHandover(item.envelope).then((env) => { if (!alive) return; if (!env.sig) setErr('This device is not provisioned, so this packet is unsigned and other devices will refuse it.'); setParts(toQrParts(env)) }).catch((e) => alive && setErr((e as Error).message))
    return () => { alive = false }
  }, [pick, list, comm])
  useEffect(() => {
    let alive = true; const text = parts[i]; if (!text) { setImg(''); return }
    void import('qrcode').then((q) => q.default.toDataURL(text, { errorCorrectionLevel: 'L', margin: 2, width: 360 })).then((u) => { if (alive) setImg(u) })
    return () => { alive = false }
  }, [parts, i])
  useEffect(() => { if (parts.length < 2) return; const h = setInterval(() => setI((n) => (n + 1) % parts.length), 1200); return () => clearInterval(h) }, [parts])
  if (list && !list.length) return <Empty>Nothing to share yet. SOS alerts, mission updates and receipts appear here.</Empty>
  return (
    <div className="space-y-3">
      <Field label="Packet"><Select value={pick} onChange={(e) => setPick(e.target.value)}>{list?.map((x) => <option key={x.messageId} value={x.messageId}>{x.label}</option>)}</Select></Field>
      {err && <Notice tone="warn">{err}</Notice>}
      {img && <figure className="mx-auto w-full max-w-xs"><img src={img} alt={`QR code ${i + 1} of ${parts.length}`} className="w-full rounded-xl bg-white" />
        <figcaption className="mt-2 text-center text-xs text-muted">{parts.length > 1 ? `Code ${i + 1} of ${parts.length}: keep the other camera pointed here, they change automatically.` : 'Show this to the other device.'}</figcaption></figure>}
      {!!parts.length && <details className="text-xs text-muted"><summary>No camera? Copy the text instead</summary><Textarea readOnly rows={4} className="mt-2 font-mono text-xs break-all" aria-label="QR text" value={parts.join('\n')} onFocus={(e) => e.currentTarget.select()} /></details>}
    </div>)
}

function Scan() {
  const { comm } = useApp()
  const video = useRef<HTMLVideoElement>(null)
  const collector = useRef(new QrCollector()), last = useRef('')
  const [note, setNote] = useState<{ t: 'ok' | 'danger' | 'info' | 'warn'; s: string } | null>(null)
  const [camera, setCamera] = useState(false), [paste, setPaste] = useState('')

  const take = useCallback(async (text: string) => {
    const r = collector.current.add(text)
    if ('error' in r) return setNote({ t: 'danger', s: r.error })
    if (!r.done) return setNote({ t: 'info', s: `Read ${r.have} of ${r.total} codes…` })
    if (!comm) return setNote({ t: 'danger', s: 'Communication node not ready' })
    let type = 'Packet'; try { type = decodeMessage(r.bytes).messageType.replace(/_/g, ' ') } catch { /* the pipeline reports it */ }
    const out = await comm.onFrame('qr', r.bytes)
    setNote(out.result === 'rejected' ? { t: 'danger', s: `${type} REJECTED: ${out.reason}.` }
      : out.result === 'duplicate' ? { t: 'warn', s: `${type}: this device already has it.` }
      : out.result === 'relayed' ? { t: 'ok', s: `${type} verified and stored. This device will pass it on.` }
      : { t: 'ok', s: `${type} verified and accepted. If it asked for a receipt, show it back under “Share via QR”.` })
  }, [comm])

  useEffect(() => {
    if (!camera) return
    let alive = true, stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined
    const canvas = document.createElement('canvas')
    void (async () => {
      try {
        const [{ default: jsQR }, s] = await Promise.all([import('jsqr'), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })])
        stream = s
        if (!alive || !video.current) { s.getTracks().forEach((x) => x.stop()); return }
        video.current.srcObject = s; await video.current.play()
        const frame = () => {
          const v = video.current; if (!alive || !v) return
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          if (ctx && v.videoWidth) {
            canvas.width = v.videoWidth; canvas.height = v.videoHeight; ctx.drawImage(v, 0, 0)
            const d = ctx.getImageData(0, 0, canvas.width, canvas.height)
            const hit = jsQR(d.data, d.width, d.height)
            if (hit?.data && hit.data !== last.current) { last.current = hit.data; void take(hit.data) }
          }
          timer = setTimeout(frame, 200)
        }
        frame()
      } catch (e) { if (alive) { setCamera(false); setNote({ t: 'danger', s: `Camera unavailable (${(e as Error).message}). Use a photo or paste the text.` }) } }
    })()
    return () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach((x) => x.stop()) }
  }, [camera, take])

  async function fromPhoto(f: File) {
    const [{ default: jsQR }, bmp] = await Promise.all([import('jsqr'), createImageBitmap(f)])
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height
    const ctx = c.getContext('2d')!; ctx.drawImage(bmp, 0, 0); bmp.close()
    const d = ctx.getImageData(0, 0, c.width, c.height)
    const hit = jsQR(d.data, d.width, d.height)
    if (hit?.data) await take(hit.data); else setNote({ t: 'warn', s: 'No QR code found in that picture.' })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => { last.current = ''; setCamera((c) => !c) }}>{camera ? 'Stop camera' : 'Start camera'}</Button>
        <label className="inline-flex cursor-pointer items-center rounded-full border border-line px-3 py-1.5 text-sm">Use a photo<input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void fromPhoto(f).catch(() => setNote({ t: 'danger', s: 'That picture could not be read.' })) }} /></label></div>
      {camera && <video ref={video} muted playsInline className="w-full rounded-xl bg-black" aria-label="Camera view" />}
      {note && <Notice tone={note.t}>{note.s}</Notice>}
      <details className="text-sm text-muted"><summary>Paste text instead</summary>
        <Textarea rows={4} className="mt-2 font-mono text-xs" aria-label="Pasted QR text" value={paste} onChange={(e) => setPaste(e.target.value)} />
        <Button size="sm" variant="secondary" className="mt-2" disabled={!paste.trim()} onClick={async () => { for (const line of paste.split('\n').filter((l) => l.trim())) await take(line); setPaste('') }}>Import</Button></details>
    </div>)
}
