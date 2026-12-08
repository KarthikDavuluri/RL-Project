/** Record a short voice message for an SOS, and play one back. */
import { useEffect, useRef, useState } from 'react'
import { Mic, Square, Trash2 } from 'lucide-react'
import { Button, Notice } from '@/components/ui'
import { useLive } from '@/hooks/useLive'
import { useT } from '@/i18n'
import { clipBlob, getClip, startRecording, MAX_CLIP_MS, type Recording } from '@/services/audio'

export interface Take { blob: Blob; durationMs: number }
function Player({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('')
  useEffect(() => { const u = URL.createObjectURL(blob); setUrl(u); return () => URL.revokeObjectURL(u) }, [blob])
  return url ? <audio controls src={url} className="h-9 w-full max-w-xs" aria-label="Voice message" /> : null
}

export function VoiceRecorder({ value, onChange }: { value: Take | null; onChange: (t: Take | null) => void }) {
  const t = useT()
  const rec = useRef<Recording | null>(null)
  const [recording, setRecording] = useState(false), [err, setErr] = useState('')
  useEffect(() => () => rec.current?.cancel(), [])
  const start = async () => {
    setErr('')
    try {
      const r = await startRecording(); rec.current = r; setRecording(true); onChange(null)
      const take = await r.done; setRecording(false); rec.current = null; if (take) onChange(take)
    } catch (e) { setRecording(false); setErr((e as Error).name === 'NotAllowedError' ? 'Microphone permission was refused.' : (e as Error).message) }
  }
  return (
    <div><div className="mb-1 text-xs font-medium text-muted">{t('Voice message (optional, up to 10 seconds)')}</div>
      <div className="flex flex-wrap items-center gap-2">
        {recording ? <Button size="sm" variant="danger" onClick={() => rec.current?.stop()}><Square size={14} />{t('Stop')} (max {MAX_CLIP_MS / 1000}s)</Button> : <Button size="sm" variant="secondary" onClick={() => void start()}><Mic size={14} />{t('Record')}</Button>}
        {value && <><Player blob={value.blob} /><Button size="sm" variant="ghost" onClick={() => onChange(null)}><Trash2 size={14} />{t('Remove')}</Button></>}
      </div>
      {err && <div className="mt-2"><Notice tone="warn">{err}</Notice></div>}
    </div>)
}

/** The stored clip of an emergency, only if it came from the device that sent that SOS. */
export function VoiceClip({ emergencyId, originNodeId }: { emergencyId: string; originNodeId: string }) {
  const clip = useLive(() => getClip(emergencyId), [emergencyId])
  if (!clip || clip.from !== originNodeId) return null
  return <div><div className="mb-1 text-xs font-medium text-muted">Voice message ({Math.round(clip.durationMs / 1000)}s)</div><Player blob={clipBlob(clip)} /></div>
}
