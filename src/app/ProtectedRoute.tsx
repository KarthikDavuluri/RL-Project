import { Navigate, useLocation } from 'react-router-dom'
import { useEffect, type ReactNode } from 'react'
import { LOGIN_ENABLED } from '@/config'
import { openPortal } from '@/services/auth'
import { useApp } from './AppProvider'
import type { Role } from '@/types'
import { homeFor } from '@/security/permissions'

export function ProtectedRoute({ role, children }: { role?: Role; children: ReactNode }) {
  const { ready, user, refreshAuth } = useApp(); const loc = useLocation()
  // Login pages off: opening a portal switches to its local profile instead of asking for credentials.
  const want = !LOGIN_ENABLED && ready && (!user || (role && user.role !== role)) ? (role ?? 'CITIZEN') : null
  useEffect(() => { if (want) void openPortal(want).then(refreshAuth) }, [want, refreshAuth])
  if (want) return <div className="grid h-full place-items-center text-muted">Opening portal…</div>
  if (!ready) return <div className="grid h-full place-items-center text-muted">Opening local database…</div>
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />
  if (role && user.role !== role) return <Navigate to={homeFor(user.role)} replace />
  return <>{children}</>
}
