export interface GpsFix { lat: number; lng: number; accuracy: number; timestamp: number }
export type GpsStatus = 'IDLE' | 'ACQUIRING' | 'AVAILABLE' | 'DENIED' | 'UNAVAILABLE' | 'TIMEOUT' | 'UNSUPPORTED'
export function fixFromPosition(p: GeolocationPosition): GpsFix {
  return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, timestamp: p.timestamp }
}
export function statusFromError(e: GeolocationPositionError): GpsStatus {
  return e.code === 1 ? 'DENIED' : e.code === 2 ? 'UNAVAILABLE' : 'TIMEOUT'
}
/** Battery Status API where supported (Chromium); undefined elsewhere. */
export async function readBattery(): Promise<number | undefined> {
  try {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> }
    return nav.getBattery ? Math.round((await nav.getBattery()).level * 100) : undefined
  } catch { return undefined }
}
