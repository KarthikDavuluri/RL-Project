/** Loads the Google Maps JavaScript API on demand. This is the ONLY place the app reaches an outside service. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export const preferGoogle = (key: string, online: boolean, failed: boolean) => !!key && online && !failed

let loading: Promise<any> | null = null
const failListeners = new Set<() => void>()
let refused = false
export const googleRefused = () => refused
export function onGoogleFailure(fn: () => void) { failListeners.add(fn); return () => { failListeners.delete(fn) } }

export function loadGoogleMaps(key: string, timeoutMs = 10_000): Promise<any> {
  const w = window as any
  // Checked inline so a build without a key drops the loader (and the Google address) from the bundle altogether.
  if (!import.meta.env.VITE_GOOGLE_MAPS_API_KEY) return Promise.reject(new Error('No Google Maps key configured'))
  if (w.google?.maps?.Map) return Promise.resolve(w.google.maps)
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    // a failed load is forgotten so that the next reconnect can try again
    const fail = (why: string) => { clearTimeout(timer); script.remove(); loading = null; reject(new Error(why)) }
    const timer = setTimeout(() => fail('Google Maps timed out'), timeoutMs)
    w.__rlGoogleReady = () => { clearTimeout(timer); resolve(w.google.maps) }
    // Google calls this for a bad key, missing billing or a blocked referrer
    w.gm_authFailure = () => { refused = true; failListeners.forEach((f) => f()) }
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=__rlGoogleReady`
    script.async = true; script.onerror = () => fail('Google Maps could not be loaded')
    document.head.append(script)
  })
  return loading
}
