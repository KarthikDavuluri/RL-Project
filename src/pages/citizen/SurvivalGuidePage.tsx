import { useSearchParams } from 'react-router-dom'
import { Card } from '@/components/ui'
import { GUIDE } from '@/survival-guide/content'
import { cn } from '@/utils/cn'

export default function SurvivalGuidePage() {
  const [sp, setSp] = useSearchParams(); const sel = GUIDE.find((g) => g.id === sp.get('s')) ?? GUIDE[0]
  const list = (title: string, items?: string[]) => items?.length ? <div><h3 className="mb-1.5 text-sm font-semibold text-accent">{title}</h3><ul className="list-disc space-y-1.5 pl-5 text-sm">{items.map((i) => <li key={i}>{i}</li>)}</ul></div> : null
  return (
    <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-[220px_1fr]">
      <nav aria-label="Guide sections" className="flex gap-1 overflow-x-auto md:flex-col">{GUIDE.map((g) => <button key={g.id} onClick={() => setSp({ s: g.id })} className={cn('rounded-xl px-3 py-2 text-left text-sm whitespace-nowrap', g.id === sel.id ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-white/5')}>{g.title}</button>)}</nav>
      <Card className="space-y-4"><div><h1 className="text-2xl font-semibold">{sel.title}</h1><p className="text-muted">{sel.summary}</p></div>
        {list('Before', sel.before)}{list(sel.before ? 'During' : 'What to do', sel.during)}{list('After', sel.after)}
        {sel.warnings && <div className="rounded-xl border border-sev-medium/40 bg-sev-medium/10 p-3 text-sm text-yellow-200">{sel.warnings.map((w) => <div key={w}>⚠ {w}</div>)}</div>}
        <p className="text-xs text-muted">Stored on this device. General guidance only — follow instructions from emergency services when you can reach them.</p></Card>
    </div>)
}
