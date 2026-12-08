/** Short voice clip on an SOS: recorded and compressed by the browser, stored locally, sent in small signed pieces. */
import { getDb } from '@/database/db'
import { getSetting, setSetting } from '@/database/settings'
import { uid } from '@/utils/id'
import { b64, unb64 } from '@/utils/b64'
import { audit } from '@/database/audit'
import { AUDIO_CHUNK, MAX_AUDIO_CHUNKS, COMMAND_CENTER_ID, sosAudioPayload } from '@/communication/schema'
import type { CommunicationManager } from '@/communication/CommunicationManager'
import type { z } from 'zod'

export const MAX_CLIP_MS = 10_000
export type AudioChunk = z.infer<typeof sosAudioPayload>
export interface StoredClip { mime: string; durationMs: number; data: string; from: string }
interface Partial_ { mime: string; durationMs: number; total: number; from: string; parts: Record<number, string> }

const clipKey = (emergencyId: string) => `audio:${emergencyId}`
const partKey = (emergencyId: string, audioId: string) => `audiopart:${emergencyId}:${audioId}`
export const getClip = (emergencyId: string) => getSetting<StoredClip | null>(clipKey(emergencyId), null)
export const clipBlob = (c: StoredClip) => new Blob([unb64(c.data) as unknown as BlobPart], { type: c.mime })

export const pickMimeType = (supported: (t: string) => boolean) => ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(supported) ?? null
const cleanMime = (m: string) => m.toLowerCase().replace(/\s/g, '')

export interface Recording { stop(): void; cancel(): void; done: Promise<{ blob: Blob; durationMs: number } | null> }
export async function startRecording(maxMs = MAX_CLIP_MS): Promise<Recording> {
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw new Error('Voice recording is not supported in this browser')
  const mimeType = pickMimeType((t) => MediaRecorder.isTypeSupported(t))
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true } })
  const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 12_000 })
  const chunks: Blob[] = []; const started = Date.now(); let keep = true
  const stop = () => { if (rec.state !== 'inactive') rec.stop() }
  const timer = setTimeout(stop, maxMs)
  const done = new Promise<{ blob: Blob; durationMs: number } | null>((resolve) => {
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    rec.onstop = () => { clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); resolve(keep && chunks.length ? { blob: new Blob(chunks, { type: rec.mimeType || mimeType || 'audio/webm' }), durationMs: Math.min(maxMs, Date.now() - started) } : null) }
  })
  rec.start()
  return { stop, cancel: () => { keep = false; stop() }, done }
}

/** Splits the clip into packets for the command center. */
export function toChunks(data: string, mime: string, durationMs: number, audioId = uid('aud')): AudioChunk[] {
  const total = Math.ceil(data.length / AUDIO_CHUNK)
  if (!total || total > MAX_AUDIO_CHUNKS) throw new Error('The recording is too large to send. Record a shorter clip.')
  return Array.from({ length: total }, (_, index) => sosAudioPayload.parse({ audioId, mime: cleanMime(mime), durationMs: Math.round(durationMs), index, total, data: data.slice(index * AUDIO_CHUNK, (index + 1) * AUDIO_CHUNK) }))
}

export async function attachClip(emergencyId: string, blob: Blob, durationMs: number, comm: CommunicationManager) {
  const e = await getDb().emergencies.get(emergencyId); if (!e) throw new Error('Unknown emergency')
  const data = b64(new Uint8Array(await blob.arrayBuffer()))
  const chunks = toChunks(data, blob.type, durationMs)
  await setSetting(clipKey(emergencyId), { mime: chunks[0].mime, durationMs: chunks[0].durationMs, data, from: comm.nodeId } satisfies StoredClip)
  for (const payload of chunks) await comm.send(comm.create({ messageType: 'SOS_AUDIO', emergencyId, destinationNodeId: COMMAND_CENTER_ID, severity: e.computedSeverity, latitude: e.lat, longitude: e.lng, payload }))
  await audit('sos.audio.attach', { target: emergencyId, detail: `${chunks.length} part(s)` })
}

/** Command center: collect the pieces. A clip is only accepted from the device that sent the SOS. */
export async function receiveChunk(emergencyId: string, from: string, c: AudioChunk): Promise<boolean> {
  const e = await getDb().emergencies.get(emergencyId)
  if (e && e.originNodeId !== from) { await audit('sos.audio.rejected', { target: emergencyId, detail: `from ${from}, SOS is from ${e.originNodeId}` }); return false }
  const done = await getClip(emergencyId); if (done?.from === from) return true
  const key = partKey(emergencyId, c.audioId)
  const p = await getSetting<Partial_ | null>(key, null) ?? { mime: c.mime, durationMs: c.durationMs, total: c.total, from, parts: {} }
  if (p.from !== from || p.total !== c.total || c.index >= p.total) return false
  p.parts[c.index] = c.data
  if (Object.keys(p.parts).length < p.total) { await setSetting(key, p); return false }
  const data = Array.from({ length: p.total }, (_, i) => p.parts[i]).join('')
  await setSetting(clipKey(emergencyId), { mime: p.mime, durationMs: p.durationMs, data, from } satisfies StoredClip)
  await getDb().applicationSettings.delete(key)
  return true
}
