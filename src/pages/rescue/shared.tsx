import { useEffect } from 'react'
import { getDb } from '@/database/db'
import { useLive } from '@/hooks/useLive'
import { useApp } from '@/app/AppProvider'
import { useGeolocation } from '@/hooks/useGeolocation'
import { nowIso } from '@/utils/id'
import type { Assignment, Emergency } from '@/types'
import { reportTeamPosition } from '@/services/assignment'
import { haversine } from '@/utils/geo'
import { useRef } from 'react'

export const POSITION_REPORT_MS = 30_000
export type Joined = Assignment & { emergency?: Emergency }
export function useMyAssignments(): Joined[] | undefined {
  const { user } = useApp()
  return useLive(async () => {
    const a = await getDb().assignments.where('teamId').equals(user?.linkedId ?? '').toArray()
    const out: Joined[] = []
    for (const x of a.sort((p, q) => q.createdAt.localeCompare(p.createdAt))) out.push({ ...x, emergency: await getDb().emergencies.get(x.emergencyId) })
    return out
  }, [user?.linkedId])
}
/** Keeps the team's own position current in the local DB (used for map + nearest-team logic). */
export function useTeamPosition() {
  const { user, comm } = useApp(); const gps = useGeolocation(); const gpsRef = useRef(gps.fix); gpsRef.current = gps.fix; const lastSent = useRef<{ lat: number; lng: number; at: number } | null>(null)
  useEffect(() => { if (gps.fix && user?.linkedId) void getDb().rescueTeams.update(user.linkedId, { lat: gps.fix.lat, lng: gps.fix.lng, locationAt: nowIso() }) }, [gps.fix?.lat, gps.fix?.lng, user?.linkedId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Share position with command when we moved >25 m or 60 s passed (only goes out if a transport is connected; otherwise it queues).
  useEffect(() => {
    const f = gps.fix; if (!f || !user?.linkedId || !comm) return
    const l = lastSent.current
    if (l && Date.now() - l.at < 60_000 && haversine(l, f) < 25) return
    lastSent.current = { lat: f.lat, lng: f.lng, at: Date.now() }
    void reportTeamPosition(user.linkedId, f.lat, f.lng, comm)
  }, [gps.fix?.lat, gps.fix?.lng, comm, user?.linkedId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Positions are fire-and-forget (superseded by the next one), so a static team re-announces itself periodically; a briefly-offline command center never sees a stale or missing position for long.
  useEffect(() => {
    const id = setInterval(() => { const f = gpsRef.current; if (f && user?.linkedId && comm) void reportTeamPosition(user.linkedId, f.lat, f.lng, comm) }, POSITION_REPORT_MS)
    return () => clearInterval(id)
  }, [comm, user?.linkedId])
  return gps
}
