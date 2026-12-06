import { getDb } from '@/database/db'
import { useLive } from './useLive'
import { useApp } from '@/app/AppProvider'
import { haversine, type LatLng } from '@/utils/geo'

export const useMyEmergencies = () => {
  const { user } = useApp()
  return useLive(async () => (await getDb().emergencies.where('citizenId').equals(user?.linkedId ?? '').reverse().sortBy('createdAt')), [user?.linkedId])
}
export const useAllEmergencies = () => useLive(async () => (await getDb().emergencies.toArray()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [])
export const useTeams = () => useLive(() => getDb().rescueTeams.toArray(), [])
export const useShelters = () => useLive(() => getDb().shelters.toArray(), [])
export const useHospitals = () => useLive(() => getDb().hospitals.toArray(), [])
export const useNodes = () => useLive(() => getDb().communicationNodes.toArray(), [])
export const useMyTeam = () => {
  const { user } = useApp()
  return useLive(() => (user?.linkedId ? getDb().rescueTeams.get(user.linkedId) : undefined), [user?.linkedId])
}
export function nearest<T extends { lat: number; lng: number }>(items: T[] | undefined, p: LatLng | null | undefined, n = 3) {
  if (!items || !p) return []
  return items.map((i) => ({ item: i, d: haversine(p, i) })).sort((a, b) => a.d - b.d).slice(0, n)
}
