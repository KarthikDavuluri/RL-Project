import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getDb, currentProfile } from '@/database/db'
import { getSetting, setSetting } from '@/database/settings'
import { uid } from '@/utils/id'
import { migrateLegacyKey } from '@/security/keyring'
import { getNodeId } from '@/security/identity'
import * as auth from '@/services/auth'
import type { User } from '@/types'
import { CommunicationManager, type CommSnapshot } from '@/communication/CommunicationManager'
import { BluetoothTransport } from '@/communication/BluetoothTransport'
import { LoRaTransport } from '@/communication/LoRaTransport'
import { WifiRelayTransport } from '@/communication/WifiRelayTransport'
import { LocalTabTransport } from '@/communication/LocalTabTransport'
import { MeshLinkTransport } from '@/communication/MeshLinkTransport'
import { SatelliteTransport } from '@/communication/SatelliteTransport'
import { installInboundHandlers } from '@/services/inbound'
import { recoverOrphanSOS } from '@/services/emergency'
import { tryOpen, requestPersistence, type OpenResult } from '@/database/maintenance'
import { installNetworkGuard } from './networkGuard'
import { seedDefaultPois } from '@/services/maps/defaultPois'
import { lastKnownFix } from '@/hooks/useGeolocation'
import { setRelayToken, takePairingFromUrl } from '@/communication/pairing'
import { getPrefs, loadPrefs, subscribePrefs } from './prefs'
import { raiseAlert, type AlertKind } from '@/services/alerts'
import { rebroadcastHazards } from '@/services/hazards'
import { rebroadcastShelters } from '@/services/shelters'

export interface Toast { id: string; title: string; body: string }
interface Ctx {
  ready: boolean; needsSetup: boolean; user: User | null; comm: CommunicationManager | null; snapshot: CommSnapshot | null
  online: boolean; profile: string; dbError: Extract<OpenResult, { ok: false }> | null; retryDb: () => Promise<void>; toasts: Toast[]; dismissToast: (id: string) => void
  login: (u: string, p: string) => Promise<User>; logout: () => Promise<void>; refreshAuth: () => Promise<void>
  transports: { bluetooth: BluetoothTransport; lora: LoRaTransport; local: LocalTabTransport; wifi: WifiRelayTransport; mesh: MeshLinkTransport; satellite: SatelliteTransport }
}
const AppCtx = createContext<Ctx | null>(null)
export const useApp = () => { const c = useContext(AppCtx); if (!c) throw new Error('AppProvider missing'); return c }

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false), [needsSetup, setNeedsSetup] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [comm, setComm] = useState<CommunicationManager | null>(null)
  const [snapshot, setSnapshot] = useState<CommSnapshot | null>(null)
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? false : navigator.onLine)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [dbError, setDbError] = useState<Extract<OpenResult, { ok: false }> | null>(null)
  const retryDb = useCallback(async () => { const r = await tryOpen(); setDbError(r.ok ? null : r); if (r.ok) { setReady(true); await refreshAuthRef.current?.() } }, [])
  const refreshAuthRef = useRef<(() => Promise<void>) | null>(null)
  // Transports are device-level singletons: the physical link outlives user sessions.
  const transports = useMemo(() => {
    const wifi = new WifiRelayTransport()
    return { bluetooth: new BluetoothTransport(), lora: new LoRaTransport(), local: new LocalTabTransport(), wifi, mesh: new MeshLinkTransport({ signals: wifi }), satellite: new SatelliteTransport() }
  }, [])
  const mgrRef = useRef<CommunicationManager | null>(null)
  const offHandlers = useRef<(() => void) | null>(null)
  const toast = useCallback((title: string, body: string, alert?: AlertKind) => {
    setToasts((t) => [...t.slice(-3), { id: uid('t'), title, body }])
    if (alert) void raiseAlert(alert, title, body)
  }, [])

  const refreshAuth = useCallback(async () => {
    setNeedsSetup(!(await auth.hasAdmin()))
    setUser(await auth.currentUser())
  }, [])

  useEffect(() => {
    installNetworkGuard()
    const on = () => setOnline(true), off = () => setOnline(false)
    addEventListener('online', on); addEventListener('offline', off)
    void requestPersistence()
    refreshAuthRef.current = refreshAuth
    const pairing = takePairingFromUrl() // from the relay's setup QR code; read before any redirect can drop it
    tryOpen().then(async (r) => {
      if (!r.ok) return setDbError(r)
      if (pairing) await setRelayToken(pairing).catch(() => undefined)
      await loadPrefs().catch(() => undefined)
      await refreshAuth(); void seedDefaultPois().catch(() => undefined)
    }).finally(() => setReady(true))
    const idle = setInterval(() => { if (!auth.readSession()) setUser(null) }, 15_000)
    const touch = () => auth.touchSession()
    for (const ev of ['click', 'keydown']) addEventListener(ev, touch)
    return () => { removeEventListener('online', on); removeEventListener('offline', off); clearInterval(idle); for (const ev of ['click', 'keydown']) removeEventListener(ev, touch) }
  }, [refreshAuth])

  // (Re)build the communication node whenever the signed-in user changes.
  useEffect(() => {
    let cancelled = false
    offHandlers.current?.(); offHandlers.current = null; mgrRef.current?.stop(); mgrRef.current = null; setComm(null); setSnapshot(null)
    if (!user) return
    ;(async () => {
      await migrateLegacyKey().catch(() => false) // moves any pre-vault plaintext key into the vault and deletes it
      const nodeId = await getNodeId()
      const alias = user.role === 'RESCUE_TEAM' ? [`team:${user.linkedId}`] : user.role === 'CITIZEN' ? [`citizen:${user.linkedId}`] : []
      const m = new CommunicationManager({
        nodeId, nodeType: user.role === 'CITIZEN' ? 'CITIZEN' : user.role === 'RESCUE_TEAM' ? 'RESCUE_TEAM' : 'COMMAND_CENTER', name: user.displayName,
        transports: [transports.bluetooth, transports.lora, transports.local, transports.wifi, transports.mesh, transports.satellite], aliases: () => alias,
        position: () => { const f = lastKnownFix(); return f ? { lat: f.lat, lng: f.lng } : undefined },
        requireSignature: true, // unsigned, tampered or revoked packets never reach the database…
        allowUnverifiedSos: true, // …except a citizen SOS from a phone that was never set up, which is marked Unverified
      })
      await m.start()
      if (cancelled) { m.stop(); return }
      if (await getSetting('local.enabled', true)) await transports.local.connect().catch(() => undefined)
      void transports.wifi.connect() // joins only if this page is served by the local relay
      void transports.mesh.connect() // links devices directly once the relay has introduced them
      offHandlers.current = installInboundHandlers(m, toast)
      mgrRef.current = m; setComm(m)
      // no SOS may vanish silently: re-queue anything saved but not queued (crash, quota, expiry), now and every minute
      const rec = () => { void recoverOrphanSOS(m).catch(() => undefined) }; rec(); const rt = setInterval(rec, 60_000)
      // devices that joined late still learn the current hazards and shelter reports
      const share = () => {
        if (user.role === 'COMMAND_CENTER') void rebroadcastHazards(m).catch(() => undefined)
        if (user.role !== 'CITIZEN') void rebroadcastShelters(m).catch(() => undefined)
      }
      const st = setInterval(share, 5 * 60_000)
      const offResync = transports.wifi.onResync(() => { void m.expedite(0); share(); transports.mesh.announce() })
      const offJoined = transports.mesh.onPeerJoined(() => { void m.expedite(0); share() })
      const power = () => { const on = getPrefs().blackout; m.setPowerSave(on); transports.wifi.setPowerSave(on) }
      power(); const offPower = subscribePrefs(power)
      const stopOld = m.stop.bind(m); m.stop = () => { clearInterval(rt); clearInterval(st); offResync(); offJoined(); offPower(); stopOld() }
      m.subscribe(setSnapshot)
    })()
    return () => { cancelled = true }
  }, [user, transports, toast])

  const login = useCallback(async (u: string, p: string) => {
    await auth.login(u, p); const usr = await auth.currentUser(); setUser(usr); return usr!
  }, [])
  const logout = useCallback(async () => { await auth.logout(); setUser(null) }, [])

  const value: Ctx = { ready, needsSetup, user, comm, snapshot, online, profile: currentProfile(), dbError, retryDb, toasts, dismissToast: (id) => setToasts((t) => t.filter((x) => x.id !== id)), login, logout, refreshAuth, transports }
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>
}
