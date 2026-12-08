import { Link, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ChevronsRight, Users, LifeBuoy, RadioTower, WifiOff, Database, Map as MapIcon, ShieldCheck, Bluetooth, Radio, Network, Menu, X } from 'lucide-react'
import { useState } from 'react'
import { TelemetryPanel } from '@/components/communication/TelemetryPanel'
import { Logo } from '@/components/ui/Logo'
import { CloudBackdrop } from '@/components/ui/CloudBackdrop'
import { useApp } from '@/app/AppProvider'
import { LOGIN_ENABLED } from '@/config'
import { homeFor } from '@/security/permissions'

const NAV = [['Platform', '#platform'], ['Portals', '#portals'], ['How it works', '#how'], ['Offline-first', '#offline']] as const
const ACCOUNT: readonly (readonly [string, string])[] = LOGIN_ENABLED ? [['Login', '/login']] : [['Citizen', '/citizen'], ['Rescue', '/rescue'], ['Command', '/command']]
const fade = { initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-60px' }, transition: { duration: 0.6 } }

export function Landing() {
  const { user, logout } = useApp(); const nav = useNavigate(); const [open, setOpen] = useState(false)
  const go = () => nav(user ? homeFor(user.role) : LOGIN_ENABLED ? '/login' : '/citizen')
  return (
    <div className="min-h-full bg-bg text-fg"><a href="#platform" className="skip-link">Skip to content</a>
      <section className="relative isolate flex min-h-[135svh] flex-col overflow-hidden">
        <CloudBackdrop />
        <header className="relative z-10 flex justify-center px-4 pt-5">
          <nav aria-label="Primary" className="glass flex items-center gap-1 rounded-2xl px-3 py-2 text-sm">
            <Link to="/" aria-label="RescueLink home" className="mr-2 flex items-center gap-2 pr-1"><Logo size={26} /></Link>
            <div className="hidden items-center gap-1 sm:flex">{NAV.map(([l, h]) => <a key={l} href={h} className="rounded-lg px-3 py-1.5 text-muted transition hover:text-fg">{l}</a>)}
              {ACCOUNT.map(([l, h]) => <Link key={h} to={h} className="rounded-lg px-3 py-1.5 text-muted transition hover:text-fg">{l}</Link>)}
              {user && <button onClick={() => void logout()} className="rounded-lg px-3 py-1.5 text-accent transition hover:text-fg">Log out</button>}</div>
            <button className="p-1.5 sm:hidden" aria-label="Toggle menu" onClick={() => setOpen((o) => !o)}>{open ? <X size={20} /> : <Menu size={20} />}</button>
          </nav>
          {open && <div className="glass absolute top-20 flex flex-col rounded-2xl p-2 sm:hidden">{[...NAV, ...ACCOUNT].map(([l, h]) => <a key={l} href={h} onClick={() => setOpen(false)} className="rounded-lg px-4 py-2 text-muted">{l}</a>)}{user && <button onClick={() => { setOpen(false); void logout() }} className="rounded-lg px-4 py-2 text-left text-accent">Log out</button>}</div>}
        </header>
        <div className="relative z-10 flex flex-1 flex-col items-center justify-start px-5 pt-[14svh] pb-20 text-center sm:pt-[18svh]">
          <motion.span initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="glass inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-medium text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden="true" />Offline disaster response network
          </motion.span>
          <motion.h1 initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7 }} className="mt-6 max-w-4xl text-5xl leading-[1.08] font-normal tracking-tight sm:text-7xl">
            When Networks Fail, <span className="text-accent">Rescue Still</span> <span className="text-accent">Connects</span>
          </motion.h1>
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25, duration: 0.7 }} className="mt-7 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
            Offline SOS alerts, a local Wi-Fi relay, air-gapped QR hand-over and a live command picture — built to keep working with no internet at all.
            Citizens send an SOS that is saved on their device first, rescue teams receive and act on assignments, and command centers see every incident, every team and every link on one map.
          </motion.p>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.45 }} className="mt-10 flex flex-wrap justify-center gap-3">
            <button onClick={go} className="inline-flex items-center gap-2 rounded-xl bg-accent px-7 py-3.5 text-sm font-semibold text-black transition hover:bg-accent-soft">Get Started <ChevronsRight size={16} /></button>
            <a href="#how" className="glass inline-flex items-center rounded-xl px-7 py-3.5 text-sm font-medium transition hover:bg-white/10">See how it works</a>
          </motion.div>
          <motion.dl initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.65, duration: 0.6 }} className="mt-20 grid w-full max-w-3xl grid-cols-1 gap-3 sm:grid-cols-3">
            {[['100%', 'Offline-First Core (Optional Online Map Tiles)'], ['3', 'portals: citizen, rescue, command'], ['5', 'relay hops across the mesh']].map(([n, l]) => (
              <div key={l} className="glass rounded-2xl px-5 py-5"><dt className="text-4xl font-light text-accent">{n}</dt><dd className="mt-1 text-sm text-muted">{l}</dd></div>))}
          </motion.dl>
          <motion.a href="#platform" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1 }} className="mt-16 flex flex-col items-center gap-2 text-xs text-muted transition hover:text-fg" aria-label="Scroll to the platform overview">
            Scroll to explore<span className="h-10 w-px bg-gradient-to-b from-accent to-transparent" aria-hidden="true" />
          </motion.a>
        </div>
      </section>

      <section id="platform" className="mx-auto max-w-6xl px-5 py-20">
        <motion.div {...fade} className="max-w-2xl"><h2 className="text-3xl font-normal sm:text-4xl">One platform for the <span className="text-accent">whole response chain</span></h2>
          <p className="mt-4 text-muted">RescueLink connects citizens, rescue teams and command centers when mobile networks, cloud services and power are down. SOS alerts are saved on the device first, then relayed hop-by-hop over the local Wi-Fi relay or QR codes until a command node confirms receipt. Bluetooth and LoRa are protocol adapters that have not been validated with radio hardware.</p></motion.div>
      </section>

      <section id="portals" className="mx-auto max-w-6xl px-5 pb-20">
        <div className="grid gap-4 md:grid-cols-3">
          {[[Users, 'Citizen Portal', 'One large SOS button, GPS capture, delivery status that never lies, nearby shelters and an offline survival guide.'],
            [LifeBuoy, 'Rescue Team Portal', 'Incoming assignments, accept or reject with reason, offline navigation and step-by-step mission updates.'],
            [RadioTower, 'Command Center', 'Live incident map, deterministic prioritisation with override, team assignment, network health and a separate disaster simulator.']].map(([I, t, d], i) => {
            const Icon = I as typeof Users
            const to = ['/citizen', '/rescue', '/command'][i]
            return <motion.div key={t as string} {...fade} transition={{ duration: 0.6, delay: i * 0.1 }} className="lift relative rounded-3xl border border-line bg-panel/70 p-6"><Icon className="mb-4 text-accent" size={26} /><h3 className="text-lg font-medium">{t as string}</h3><p className="mt-2 text-sm text-muted">{d as string}</p>{!LOGIN_ENABLED && <Link to={to} className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-accent after:absolute after:inset-0">Open {t as string} <ChevronsRight size={14} /></Link>}</motion.div>
          })}
        </div>
      </section>

      <section id="how" className="border-y border-line bg-surface/60">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-3xl font-normal sm:text-4xl">How the <span className="text-accent">communication network</span> works</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-4">
            {[[Bluetooth, '1 · Save locally', 'The SOS is written to IndexedDB and queued the instant it is created.'],
              [Radio, '2 · Transmit', 'Signed frames go over the LAN HTTPS Relay or are shown as QR codes. BLE / LoRa adapters are protocol only.'],
              [Network, '3 · Relay (TTL 5)', 'Nodes forward each unseen message once, decrement TTL, keep a route history and store it if no neighbour is reachable.'],
              [ShieldCheck, '4 · Acknowledge', 'The command center signs an ACK that travels back. Only then does the app show Received.']].map(([I, t, d]) => { const Icon = I as typeof Users; return (
              <div key={t as string} className="lift rounded-3xl border border-line bg-panel/70 p-5"><Icon className="mb-3 text-accent" size={22} /><div className="font-medium">{t as string}</div><p className="mt-1.5 text-sm text-muted">{d as string}</p></div>) })}
          </div>
          <p className="mt-6 max-w-3xl text-sm text-muted">A multi-hop network requires compatible physical nodes. This app implements the packet protocol, the adapters and the routing logic; it never reports a simulated transmission as a physical one.</p>
        </div>
      </section>

      <section id="offline" className="mx-auto max-w-6xl px-5 py-20">
        <h2 className="text-3xl font-normal sm:text-4xl">Offline-first, <span className="text-accent">by construction</span></h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[[WifiOff, 'Installable PWA', 'Service worker caches the whole app shell. Works in airplane mode.'], [Database, 'Local database', 'IndexedDB with migrations, backup and restore. No cloud.'], [MapIcon, 'Offline maps', 'Leaflet with tiles and GeoJSON imported to the device. No tile servers.'], [ShieldCheck, 'Local security', 'PBKDF2 passwords, roles, HMAC-signed and AES-GCM encrypted messages, replay protection.']].map(([I, t, d]) => { const Icon = I as typeof Users; return (
            <div key={t as string} className="lift rounded-3xl border border-line p-5"><Icon className="mb-3 text-accent" size={22} /><div className="font-medium">{t as string}</div><p className="mt-1.5 text-sm text-muted">{d as string}</p></div>) })}
        </div>
        <div className="mt-12 flex flex-wrap gap-3"><button onClick={go} className="rounded-xl bg-accent px-6 py-3 text-sm font-medium text-black hover:bg-accent-soft">Launch application</button>{LOGIN_ENABLED && <Link to="/login" className="rounded-xl border border-line px-6 py-3 text-sm hover:bg-white/5">Login</Link>}</div>
      </section>
      <footer className="border-t border-line px-5 py-8 text-center text-xs text-muted">RescueLink — offline disaster response. Offline-First Core (Optional Online Map Tiles). No cloud, no AI.</footer>
      <TelemetryPanel className="sticky bottom-0 z-30" />
    </div>)
}
