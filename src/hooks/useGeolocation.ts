import { useEffect, useRef, useState, useCallback } from 'react'
import { fixFromPosition, statusFromError, type GpsFix, type GpsStatus } from '@/services/location'

export function useGeolocation(enabled = true) {
  const [fix, setFix] = useState<GpsFix | null>(null)
  const [status, setStatus] = useState<GpsStatus>(typeof navigator !== 'undefined' && 'geolocation' in navigator ? 'IDLE' : 'UNSUPPORTED')
  const [error, setError] = useState<string>()
  const watch = useRef<number | null>(null)
  const start = useCallback(() => {
    if (!('geolocation' in navigator)) { setStatus('UNSUPPORTED'); return }
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current)
    setStatus('ACQUIRING')
    watch.current = navigator.geolocation.watchPosition(
      (p) => { setFix(fixFromPosition(p)); setStatus('AVAILABLE'); setError(undefined); try { localStorage.setItem('rl.lastFix', JSON.stringify(fixFromPosition(p))) } catch { /* */ } },
      (e) => { setStatus(statusFromError(e)); setError(e.message) },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    )
  }, [])
  useEffect(() => {
    if (!enabled) return
    start()
    return () => { if (watch.current !== null) navigator.geolocation?.clearWatch(watch.current) }
  }, [enabled, start])
  return { fix, status, error, retry: start }
}
export function lastKnownFix(): GpsFix | null { try { return JSON.parse(localStorage.getItem('rl.lastFix') ?? 'null') } catch { return null } }
