import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { LogOut, Settings, Menu, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useApp } from '@/app/AppProvider'
import { TelemetryPanel } from '@/components/communication/TelemetryPanel'
import { OfflineStatusBar } from '@/components/communication/OfflineStatusBar'
import { Logo } from '@/components/ui/Logo'
import { cn } from '@/utils/cn'
import { LOGIN_ENABLED } from '@/config'
import { QrRelayButton } from '@/components/communication/QrRelay'
import { BlackoutToggle } from '@/components/ui/DevicePrefs'
import { useT } from '@/i18n'

const PORTALS = [['/citizen', 'Citizen', 'CITIZEN'], ['/rescue', 'Rescue', 'RESCUE_TEAM'], ['/command', 'Command', 'COMMAND_CENTER']] as const

export interface NavItem { to: string; label: string; icon: ReactNode; end?: boolean }
export function PortalLayout({ title, items, compact, children }: { title: string; items: NavItem[]; compact?: boolean; children?: ReactNode }) {
  const { user, logout, toasts, dismissToast } = useApp()
  const nav = useNavigate(); const loc = useLocation()
  const [open, setOpen] = useState(false)
  const t = useT()
  const translated = title !== 'Command center' // Telugu / Hindi cover the Citizen and Rescue screens
  const label = (s: string) => (translated ? t(s) : s)
  // Leave the portal first, then end the session (otherwise the login-free route would reopen it immediately).
  const signOut = () => { setOpen(false); nav('/'); void logout() }
  const logoutBtn = (extra: string) => <button onClick={signOut} className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted hover:bg-sev-critical/15 hover:text-red-200', extra)} title="Log out"><LogOut size={18} /><span className={compact ? 'lg:hidden' : ''}>Log out</span></button>
  const mkLinks = (grp: string) => (
    <nav className="flex flex-col gap-1 p-2" aria-label={`${title} navigation`}>
      {items.map((i) => (
        <NavLink key={i.to} to={i.to} end={i.end} onClick={() => setOpen(false)} title={label(i.label)}
          className={({ isActive }) => cn('relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm', compact ? 'lg:justify-center lg:px-0' : '', isActive ? 'text-accent' : 'text-muted hover:bg-white/5 hover:text-fg')}>
          {({ isActive }) => <>{isActive && <motion.span layoutId={`nav-pill-${grp}`} className="absolute inset-0 rounded-xl bg-accent/15" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}<span className="relative">{i.icon}</span><span className={cn('relative', compact && 'lg:hidden')}>{label(i.label)}</span></>}
        </NavLink>))}
    </nav>)
  return (
    <div className="flex h-full bg-bg"><a href="#main" className="skip-link">Skip to content</a>
      <aside className={cn('hidden shrink-0 flex-col border-r border-line bg-surface lg:flex', compact ? 'w-16' : 'w-60')}>
        <Link to="/" aria-label="Back to landing page" title="Back to landing page" className={cn('flex h-14 items-center gap-2 border-b border-line px-4 hover:bg-white/5 active:scale-[.98]', compact && 'justify-center px-0')}><Logo size={22} />{!compact && <span className="font-semibold text-accent">RescueLink</span>}</Link>
        <div className="flex-1 overflow-y-auto">{mkLinks('side')}</div>
        <div className="border-t border-line p-2">
          <NavLink to="/settings" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted hover:bg-white/5 hover:text-fg" title="Settings"><Settings size={18} /><span className={compact ? 'lg:hidden' : ''}>Settings</span></NavLink>
          {logoutBtn('w-full')}
        </div>
      </aside>
      <AnimatePresence>{open && <motion.div key="drawer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="fixed inset-0 z-[1500] bg-black/50 backdrop-blur-sm lg:hidden" onClick={() => setOpen(false)}>
        <motion.div initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'spring', stiffness: 380, damping: 36 }} className="h-full w-64 bg-surface shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex h-14 items-center justify-between border-b border-line px-4"><span className="font-semibold">RescueLink</span><button aria-label="Close menu" onClick={() => setOpen(false)}><X size={20} /></button></div>{mkLinks('drawer')}
          <NavLink to="/settings" onClick={() => setOpen(false)} className="mx-2 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted"><Settings size={18} />Settings</NavLink>{logoutBtn('mx-2 w-[calc(100%-1rem)]')}</motion.div></motion.div>}</AnimatePresence>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface/70 px-3 py-2 backdrop-blur-2xl backdrop-saturate-150 sm:px-5">
          <button className="rounded-lg p-1.5 text-muted hover:bg-white/5 lg:hidden" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={20} /></button>
          <Link to="/" aria-label="Back to landing page" className="flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1 text-sm font-semibold text-accent lg:hidden"><Logo size={16} />RescueLink</Link>
          <div className="min-w-0"><div className="truncate text-sm font-semibold">{title}</div><div className="truncate text-xs text-muted">{user?.displayName}</div></div>
          {!LOGIN_ENABLED && <nav aria-label="Switch portal" className="order-1 flex rounded-full border border-line bg-white/5 p-0.5 text-xs font-medium sm:order-none sm:ml-4">
            {PORTALS.map(([to, name, role]) => <Link key={to} to={to} aria-current={user?.role === role ? 'true' : undefined} className={cn('rounded-full px-3 py-1.5', user?.role === role ? 'bg-accent text-black' : 'text-muted hover:text-fg')}>{name}</Link>)}</nav>}
          <OfflineStatusBar className="order-last w-full" />
          <div className="ml-auto flex items-center gap-2">
            <QrRelayButton /><BlackoutToggle />
            <button onClick={signOut} className="inline-flex items-center gap-2 rounded-full border border-line bg-white/5 px-3.5 py-1.5 text-sm font-medium text-fg hover:border-sev-critical/60 hover:bg-sev-critical/15 hover:text-red-200 active:scale-95" aria-label="Log out" title="Log out" data-testid="header-logout"><LogOut size={16} />Log out</button>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-3 outline-none sm:p-5"><motion.div key={loc.pathname} initial={{ opacity: 0, y: 12, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ type: 'spring', stiffness: 300, damping: 30 }} className="h-full">{children ?? <Outlet />}</motion.div></main>
        <TelemetryPanel />
        {!open && <nav aria-label="Quick navigation" className="flex shrink-0 overflow-x-auto border-t border-line bg-surface lg:hidden">
          {items.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cn('flex min-w-[4.5rem] flex-1 flex-col items-center gap-1 px-2 py-2 text-[11px] whitespace-nowrap', isActive ? 'text-accent' : 'text-muted')}>{i.icon}{label(i.label)}</NavLink>)}
        </nav>}
      </div>
      <div role="status" aria-live="polite" className="pointer-events-none fixed right-3 bottom-28 z-[3000] lg:bottom-12 flex w-72 flex-col gap-2">
        <AnimatePresence>{toasts.map((t) => <motion.button layout key={t.id} initial={{ opacity: 0, x: 40, scale: 0.95 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 40, scale: 0.95 }} transition={{ type: 'spring', stiffness: 400, damping: 32 }} onClick={() => dismissToast(t.id)} className="glass pointer-events-auto rounded-2xl p-3 text-left text-sm shadow-xl"><div className="font-semibold text-accent">{t.title}</div><div className="text-muted">{t.body}</div></motion.button>)}</AnimatePresence>
      </div>
    </div>)
}
