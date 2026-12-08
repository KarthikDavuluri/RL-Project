import { Navigate, Route, Routes } from 'react-router-dom'
import { Suspense, lazy as reactLazy, useEffect, type ComponentType } from 'react'
import { ProtectedRoute } from './ProtectedRoute'
import { Landing } from '@/pages/landing/Landing'
import { Login } from '@/pages/auth/Login'
import { CitizenLayout } from '@/pages/citizen/CitizenLayout'
import { RescueLayout } from '@/pages/rescue/RescueLayout'
import { CommandLayout } from '@/pages/command/CommandLayout'
import { useApp } from './AppProvider'
import { DbRecovery } from '@/components/ui/DbRecovery'
import { LOGIN_ENABLED } from '@/config'
import { homeFor } from '@/security/permissions'
// Pages are loaded on first visit. Once the local relay is joined they are all fetched in advance, so a screen that was
// never opened still works if the relay computer's server stops while devices stay linked directly.
const loaders: (() => Promise<unknown>)[] = []
function lazy<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) { loaders.push(load); return reactLazy(load) }

const CitizenDashboard = lazy(() => import('@/pages/citizen/Dashboard'))
const SOSPage = lazy(() => import('@/pages/citizen/SOSPage'))
const MyAlerts = lazy(() => import('@/pages/citizen/MyAlerts'))
const CitizenMap = lazy(() => import('@/pages/citizen/CitizenMap'))
const MeshPage = lazy(() => import('@/pages/citizen/MeshPage'))
const Shelters = lazy(() => import('@/pages/citizen/Shelters'))
const SurvivalGuide = lazy(() => import('@/pages/citizen/SurvivalGuidePage'))
const RescueDashboard = lazy(() => import('@/pages/rescue/Dashboard'))
const Requests = lazy(() => import('@/pages/rescue/Requests'))
const Assignments = lazy(() => import('@/pages/rescue/Assignments'))
const RescueMap = lazy(() => import('@/pages/rescue/RescueMap'))
const TeamPage = lazy(() => import('@/pages/rescue/TeamPage'))
const ShelterTracker = lazy(() => import('@/components/shelters/ShelterTracker'))
const CommandDashboard = lazy(() => import('@/pages/command/Dashboard'))
const Incidents = lazy(() => import('@/pages/command/Incidents'))
const Teams = lazy(() => import('@/pages/command/Teams'))
const CommandMap = lazy(() => import('@/pages/command/CommandMap'))
const Network = lazy(() => import('@/pages/command/Network'))
const Reports = lazy(() => import('@/pages/command/Reports'))
const SimulationPage = lazy(() => import('@/pages/command/SimulationPage'))

const Fallback = <div className="p-6 text-sm text-muted">Loading…</div>
function Home() { const { user } = useApp(); return user && LOGIN_ENABLED ? <Navigate to={homeFor(user.role)} replace /> : <Landing /> }

export function App() {
  const { dbError, snapshot } = useApp()
  const onRelay = snapshot?.transports.wifi?.state === 'CONNECTED'
  useEffect(() => { if (onRelay) for (const load of loaders) void load().catch(() => undefined) }, [onRelay])
  if (dbError) return <DbRecovery />
  return (
    <Suspense fallback={Fallback}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={LOGIN_ENABLED ? <Login /> : <Navigate to="/" replace />} />
        <Route path="/citizen" element={<ProtectedRoute role="CITIZEN"><CitizenLayout /></ProtectedRoute>}>
          <Route index element={<CitizenDashboard />} /><Route path="sos" element={<SOSPage />} /><Route path="my-alerts" element={<MyAlerts />} />
          <Route path="map" element={<CitizenMap />} /><Route path="mesh" element={<MeshPage />} /><Route path="shelters" element={<Shelters />} /><Route path="survival-guide" element={<SurvivalGuide />} />
        </Route>
        <Route path="/rescue" element={<ProtectedRoute role="RESCUE_TEAM"><RescueLayout /></ProtectedRoute>}>
          <Route index element={<RescueDashboard />} /><Route path="requests" element={<Requests />} /><Route path="assignments" element={<Assignments />} />
          <Route path="map" element={<RescueMap />} /><Route path="team" element={<TeamPage />} /><Route path="shelters" element={<ShelterTracker />} />
        </Route>
        <Route path="/command" element={<ProtectedRoute role="COMMAND_CENTER"><CommandLayout /></ProtectedRoute>}>
          <Route index element={<CommandDashboard />} /><Route path="incidents" element={<Incidents />} /><Route path="teams" element={<Teams />} />
          <Route path="map" element={<CommandMap />} /><Route path="network" element={<Network />} /><Route path="reports" element={<Reports />} /><Route path="simulation" element={<SimulationPage />} /><Route path="shelters" element={<ShelterTracker />} />
        </Route>
        <Route path="/settings" element={<ProtectedRoute><SettingsShell /></ProtectedRoute>} />
        <Route path="*" element={<Home />} />
      </Routes>
    </Suspense>)
}
function SettingsShell() {
  const { user } = useApp()
  const L = user?.role === 'CITIZEN' ? <CitizenLayout settings /> : user?.role === 'RESCUE_TEAM' ? <RescueLayout settings /> : <CommandLayout settings />
  return L
}
