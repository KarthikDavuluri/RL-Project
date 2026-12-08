import { createPortal } from 'react-dom'
import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, useEffect, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { X } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { cn } from '@/utils/cn'
import type { Severity, EmergencyStatus, AssignmentStatus, Availability } from '@/types'
import { STATUS_LABEL, ASSIGNMENT_LABEL } from '@/types'

const button = cva('inline-flex items-center justify-center gap-2 rounded-xl font-medium transition duration-200 ease-[cubic-bezier(.22,1,.36,1)] hover:-translate-y-px active:translate-y-0 active:scale-[.96] disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap', {
  variants: {
    variant: { primary: 'bg-accent text-black hover:bg-accent-soft', secondary: 'bg-raised text-fg hover:bg-[#2c2723] border border-line', ghost: 'text-muted hover:text-fg hover:bg-white/5', danger: 'bg-sev-critical text-white hover:bg-red-500', outline: 'border border-accent/50 text-accent hover:bg-accent/10' },
    size: { sm: 'h-8 px-3 text-sm', md: 'h-10 px-4 text-sm', lg: 'h-12 px-6 text-base' },
  }, defaultVariants: { variant: 'primary', size: 'md' },
})
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>>(({ className, variant, size, ...p }, r) => <button ref={r} className={cn(button({ variant, size }), className)} {...p} />)
Button.displayName = 'Button'

export const Card = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn('rise rounded-3xl border border-line bg-panel/90 p-4 shadow-[0_1px_0_0_rgba(255,255,255,0.04)_inset]', className)} {...p} />
export const CardTitle = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold tracking-wide text-muted uppercase">{children}</h3>{right}</div>)

const field = 'w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-fg placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-inset focus:ring-accent/40'
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, r) => <input ref={r} className={cn(field, className)} {...p} />)
Input.displayName = 'Input'
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, r) => <textarea ref={r} className={cn(field, 'min-h-20', className)} {...p} />)
Textarea.displayName = 'Textarea'
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, r) => <select ref={r} className={cn(field, className)} {...p} />)
Select.displayName = 'Select'
export function Field({ label, hint, children, error }: { label: string; hint?: string; children: ReactNode; error?: string }) {
  return <label className="block space-y-1.5"><span className="text-xs font-medium text-muted">{label}</span>{children}{hint && <span className="block text-xs text-muted/70">{hint}</span>}{error && <span role="alert" className="block text-xs text-sev-critical">{error}</span>}</label>
}

export const SEV_STYLE: Record<Severity, string> = {
  CRITICAL: 'bg-sev-critical/15 text-red-300 border-sev-critical/40', HIGH: 'bg-sev-high/15 text-orange-300 border-sev-high/40',
  MEDIUM: 'bg-sev-medium/15 text-yellow-300 border-sev-medium/40', LOW: 'bg-sev-low/15 text-blue-300 border-sev-low/40',
}
export const SEV_COLOR: Record<Severity, string> = { CRITICAL: '#ef4444', HIGH: '#f97316', MEDIUM: '#eab308', LOW: '#3b82f6' }
export const Badge = ({ className, ...p }: HTMLAttributes<HTMLSpanElement>) => <span className={cn('inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs font-medium', className)} {...p} />
export const SeverityBadge = ({ severity, overridden }: { severity: Severity; overridden?: boolean }) => <Badge className={SEV_STYLE[severity]}>{severity}{overridden ? ' ·override' : ''}</Badge>
export const StatusBadge = ({ status }: { status: EmergencyStatus }) => (
  <Badge className={status === 'RESOLVED' ? 'bg-ok/15 text-green-300 border-ok/40' : status === 'CREATED' || status === 'QUEUED' ? 'bg-white/5 text-muted' : 'bg-accent/15 text-orange-200 border-accent/40'}>{STATUS_LABEL[status]}</Badge>)
export const AssignmentBadge = ({ status }: { status: AssignmentStatus }) => <Badge className={status === 'REJECTED' ? 'bg-sev-critical/15 text-red-300' : status === 'COMPLETED' ? 'bg-ok/15 text-green-300' : 'bg-accent/15 text-orange-200'}>{ASSIGNMENT_LABEL[status]}</Badge>
export const AvailBadge = ({ a }: { a: Availability }) => <Badge className={{ AVAILABLE: 'bg-ok/15 text-green-300', BUSY: 'bg-sev-high/15 text-orange-300', RETURNING: 'bg-sev-low/15 text-blue-300', UNAVAILABLE: 'bg-white/5 text-muted' }[a]}>{a.charAt(0) + a.slice(1).toLowerCase()}</Badge>

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [open, onClose])
  // rendered on <body>: a blurred header or card would otherwise trap the "fixed" dialog inside itself
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="modal" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}
          className="fixed inset-0 z-[2000] flex items-end justify-center bg-black/60 p-0 backdrop-blur-md sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.div role="dialog" aria-modal="true" aria-label={title} initial={{ opacity: 0, y: 40, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.9 }}
            className={cn('max-h-[92vh] w-full overflow-y-auto rounded-t-[2rem] border border-line bg-panel p-5 shadow-2xl shadow-black/60 sm:rounded-[2rem]', wide ? 'sm:max-w-3xl' : 'sm:max-w-xl')}>
            <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2><button aria-label="Close" onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-white/10 hover:text-fg active:scale-90"><X size={20} /></button></div>
            {children}
          </motion.div>
        </motion.div>)}
    </AnimatePresence>, document.body)
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>
export const Notice = ({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode }) => (
  <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-xl border px-3 py-2 text-sm', { info: 'border-line bg-white/5 text-muted', warn: 'border-sev-medium/40 bg-sev-medium/10 text-yellow-200', danger: 'border-sev-critical/50 bg-sev-critical/10 text-red-200', ok: 'border-ok/40 bg-ok/10 text-green-200' }[tone])}>{children}</div>)
export const Stat = ({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) => (
  <div className="rounded-xl border border-line bg-surface px-3 py-2"><div className="text-[11px] uppercase tracking-wide text-muted">{label}</div><div className={cn('text-2xl font-semibold tabular-nums', tone)}>{value}</div></div>)
