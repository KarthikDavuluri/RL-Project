import { useState } from 'react'
import { useApp } from '@/app/AppProvider'
import { Button, Card, Notice, Input } from '@/components/ui'
import { salvage, resetDatabase } from '@/database/maintenance'
import { download } from '@/utils/format'

/** Shown instead of the app when the local database cannot be opened. Never silently wipes data. */
export function DbRecovery() {
  const { dbError, retryDb } = useApp(); const [msg, setMsg] = useState(''), [confirm, setConfirm] = useState('')
  if (!dbError) return null
  return (
    <div className="grid min-h-full place-items-center bg-bg p-4"><Card className="max-w-lg space-y-4 p-6">
      <h1 className="text-xl font-semibold">Local database problem</h1>
      <Notice tone="danger">{dbError.kind === 'VERSION' ? 'This data was created by a newer version of RescueLink.' : dbError.kind === 'BLOCKED' ? 'Another RescueLink window is blocking the database — close other tabs.' : dbError.kind === 'CORRUPT' ? 'The browser reports the database is damaged.' : 'The database could not be opened.'} ({dbError.error})</Notice>
      <p className="text-sm text-muted">Nothing has been deleted. Try again first; if it keeps failing, save whatever is still readable, then reset.</p>
      <div className="flex flex-wrap gap-2"><Button onClick={() => void retryDb()}>Try again</Button>
        <Button variant="secondary" onClick={async () => { try { const s = await salvage(); download(`rescuelink-salvage-${Date.now()}.json`, JSON.stringify(s)); setMsg(`Saved ${Object.keys(s.readable).length} readable table(s); unreadable: ${s.unreadable.join(', ') || 'none'}`) } catch (e) { setMsg(String(e)) } }}>Save readable data</Button></div>
      {msg && <Notice tone="info">{msg}</Notice>}
      <div className="space-y-2 rounded-xl border border-sev-critical/40 p-3"><div className="text-sm font-medium text-red-300">Reset this device's database (irreversible)</div>
        <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder='Type RESET to confirm' aria-label="Type RESET" />
        <Button variant="danger" disabled={confirm !== 'RESET'} onClick={async () => { await resetDatabase(); await retryDb(); setConfirm('') }}>Delete and start fresh</Button></div>
    </Card></div>)
}
