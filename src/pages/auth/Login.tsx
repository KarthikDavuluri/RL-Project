import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ChevronDown, Eye, EyeOff, LifeBuoy, Lock, RadioTower, ShieldCheck, Users, WifiOff } from 'lucide-react'
import { useApp } from '@/app/AppProvider'
import { Button, Field, Input, Notice } from '@/components/ui'
import { Logo } from '@/components/ui/Logo'
import { CloudBackdrop } from '@/components/ui/CloudBackdrop'
import * as auth from '@/services/auth'
import { homeFor } from '@/security/permissions'
import { checkAccessCode, roleNeedsCode } from '@/security/accessCodes'
import { cn } from '@/utils/cn'
import type { Role } from '@/types'

const ROLES: { value: Role; label: string; blurb: string; icon: typeof Users }[] = [
  { value: 'CITIZEN', label: 'Citizen', blurb: 'Send SOS alerts, see shelters and the offline survival guide.', icon: Users },
  { value: 'RESCUE_TEAM', label: 'Rescue Team', blurb: 'Receive assignments, navigate and report mission progress.', icon: LifeBuoy },
  { value: 'COMMAND_CENTER', label: 'Command Center', blurb: 'Coordinate incidents, teams and the communication network.', icon: RadioTower },
]
type Mode = 'signin' | 'create'

export function Login() {
  const { ready, needsSetup, user, login, logout, refreshAuth } = useApp()
  const nav = useNavigate()
  const [role, setRole] = useState<Role>('CITIZEN')
  const [mode, setMode] = useState<Mode>('signin')
  const [f, setF] = useState({ name: '', team: '', username: '', password: '', phone: '', code: '' })
  const [showCode, setShowCode] = useState(false), [showPw, setShowPw] = useState(false)
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  // A fresh device has no accounts yet: open on "Create account" instead of a sign-in form nobody can use.
  useEffect(() => { if (ready && needsSetup) setMode((m) => (m === 'signin' ? 'create' : m)) }, [ready, needsSetup])
  if (user) return <Navigate to={homeFor(user.role)} replace />

  const meta = ROLES.find((r) => r.value === role)!
  const needsCode = roleNeedsCode(role)
  const commandAlreadySetUp = role === 'COMMAND_CENTER' && mode === 'create' && !needsSetup
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const pickRole = (r: Role) => { setRole(r); setErr('') }
  const submitLabel = mode === 'signin' ? 'Sign in' : role === 'COMMAND_CENTER' ? 'Set up command center' : 'Create account'

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      if (needsCode) {
        if (!f.code.trim()) throw new Error('Enter the secret code for this role.')
        if (!(await checkAccessCode(role, f.code))) throw new Error('Invalid secret code.')
      }
      if (mode === 'create') {
        if (role === 'CITIZEN') await auth.registerCitizen(f.username, f.name || f.username, f.password, f.phone || undefined)
        else if (role === 'RESCUE_TEAM') await auth.registerRescueDevice(f.username, f.name || f.username, f.password, f.team || f.name || f.username)
        else { await auth.setupAdmin(f.username, f.name || f.username, f.password); await refreshAuth() }
      }
      const u = await login(f.username, f.password)
      if (u.role !== role) { // the credentials are right but the chosen role is not: never open another portal silently
        await logout(); throw new Error(`That account is a ${ROLES.find((r) => r.value === u.role)!.label} account. Choose “${ROLES.find((r) => r.value === u.role)!.label}” in the role box.`)
      }
      nav(homeFor(u.role))
    } catch (x) { setErr(x instanceof Error ? (x as { issues?: { message: string }[] }).issues?.[0]?.message ?? x.message : String(x)) } finally { setBusy(false) }
  }
  return (
    <div className="grid min-h-full bg-bg text-fg lg:grid-cols-[1.05fr_1fr]">
      {/* ---------- brand panel (desktop) ---------- */}
      <aside className="relative isolate hidden flex-col justify-between overflow-hidden border-r border-line p-12 lg:flex">
        <CloudBackdrop />
        <Link to="/" className="relative z-10 flex items-center gap-2.5 text-lg font-semibold"><Logo size={30} />RescueLink</Link>
        <div className="relative z-10 max-w-md">
          <h2 className="text-4xl leading-tight font-normal">Rescue still <span className="text-accent">connects</span> when the network doesn’t.</h2>
          <ul className="mt-8 space-y-5">
            {ROLES.map((r) => (
              <li key={r.value} className="flex gap-3.5">
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-white/5 text-accent"><r.icon size={18} /></span>
                <span><span className="block font-medium">{r.label}</span><span className="block text-sm text-muted">{r.blurb}</span></span>
              </li>))}
          </ul>
        </div>
        <p className="relative z-10 flex items-center gap-2 text-sm text-muted"><WifiOff size={15} className="text-ok" />Works with no internet · accounts stay on this device</p>
      </aside>

      {/* ---------- sign-in card ---------- */}
      <main className="flex items-center justify-center px-4 py-8 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center justify-between lg:hidden">
            <Link to="/" className="flex items-center gap-2 font-semibold"><Logo size={26} />RescueLink</Link>
          </div>
          <Link to="/" className="mb-5 hidden items-center gap-1.5 text-sm text-muted transition hover:text-fg lg:inline-flex"><ArrowLeft size={15} />Back to home</Link>

          <motion.div initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }} className="rounded-[2rem] border border-line bg-panel/80 p-6 shadow-2xl shadow-black/40 backdrop-blur-2xl sm:p-8">
            <h1 className="text-2xl font-semibold tracking-tight">{mode === 'signin' ? 'Welcome back' : role === 'COMMAND_CENTER' ? 'Set up your command center' : 'Create your account'}</h1>
            <p className="mt-1.5 text-sm text-muted">{mode === 'signin' ? 'Choose your role and sign in. Everything is stored on this device.' : 'Takes a minute. No internet or email needed.'}</p>

            {/* role selector */}
            <div className="mt-6">
              <label htmlFor="role" className="mb-1.5 block text-xs font-medium text-muted">Select role</label>
              <div className="relative">
                <meta.icon size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-accent" aria-hidden="true" />
                <select id="role" value={role} onChange={(e) => pickRole(e.target.value as Role)}
                  className="h-12 w-full appearance-none rounded-xl border border-line bg-surface pr-10 pl-11 text-base font-medium text-fg transition focus:border-accent focus:outline-none">
                  {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
                <ChevronDown size={18} className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xs text-muted">{meta.blurb}</p>
            </div>

            {/* sign in / create account */}
            <div role="tablist" aria-label="Account action" className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-surface p-1 text-sm">
              {([['signin', 'Sign in'], ['create', 'Create account']] as const).map(([m, label]) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setErr('') }}
                  className={cn('rounded-lg px-3 py-2 font-medium transition', mode === m ? 'bg-accent text-black shadow' : 'text-muted hover:bg-white/5 hover:text-fg')}>{label}</button>))}
            </div>

            <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
              <AnimatePresence initial={false}>
                {mode === 'create' && (
                  <motion.div key="create-fields" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="space-y-4 overflow-hidden">
                    {role === 'RESCUE_TEAM' && <Field label="Team name" hint="The command center’s team record replaces this when you import your provisioning bundle."><Input value={f.team} onChange={set('team')} autoComplete="organization" /></Field>}
                    <Field label="Full name"><Input value={f.name} onChange={set('name')} autoComplete="name" /></Field>
                    {role !== 'COMMAND_CENTER' && <Field label="Phone (optional)"><Input value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" /></Field>}
                  </motion.div>)}
              </AnimatePresence>

              <Field label="Username"><Input value={f.username} onChange={set('username')} autoComplete="username" autoCapitalize="none" spellCheck={false} /></Field>
              <Field label="Password" hint={mode === 'create' ? 'At least 8 characters with letters and numbers.' : undefined}>
                <div className="relative"><Input aria-label="Password" type={showPw ? 'text' : 'password'} value={f.password} onChange={set('password')} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} className="pr-11" />
                  <button type="button" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? 'Hide password' : 'Show password'} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-muted hover:text-fg">{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
              </Field>

              <AnimatePresence initial={false}>
                {needsCode && (
                  <motion.div key="code" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    <div className="rounded-xl border border-accent/30 bg-accent/5 p-3.5">
                      <Field label="Secret code" hint={role === 'COMMAND_CENTER' ? 'Required for command-center access.' : 'Required for rescue-team access. Ask your command center.'}>
                        <div className="relative"><Lock size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-accent" aria-hidden="true" />
                          <Input aria-label="Secret code" type={showCode ? 'text' : 'password'} value={f.code} onChange={set('code')} autoComplete="off" spellCheck={false} className="pr-11 pl-10" />
                          <button type="button" onClick={() => setShowCode((s) => !s)} aria-label={showCode ? 'Hide secret code' : 'Show secret code'} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-muted hover:text-fg">{showCode ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
                      </Field>
                    </div>
                  </motion.div>)}
              </AnimatePresence>

              {commandAlreadySetUp && <Notice tone="warn">A command center is already set up on this device. Sign in instead, or ask an existing operator to add you (Settings → Command operators).</Notice>}
              {!ready && <Notice>Opening local database…</Notice>}
              {err && <Notice tone="danger">{err}</Notice>}
              <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={busy || !ready || commandAlreadySetUp}>{busy ? 'Please wait…' : submitLabel}</Button>
            </form>

            <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-muted"><ShieldCheck size={14} className="text-ok" />Passwords are hashed on this device and never leave it.</p>
          </motion.div>

        </div>
      </main>
    </div>)
}
