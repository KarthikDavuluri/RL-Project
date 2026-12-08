/** On-device alerts that need no server: vibration and, if the user allowed it, a system notification. */
export type AlertKind = 'sos' | 'assignment' | 'hazard' | 'overdue'
export const VIBRATION: Record<AlertKind, number[]> = {
  sos: [400, 150, 400, 150, 400],
  assignment: [200, 100, 200],
  hazard: [600],
  overdue: [150, 80, 150, 80, 600],
}
export const notificationState = (): NotificationPermission | 'unsupported' => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
/** Must be called from a button press. */
export async function requestAlertPermission() {
  return typeof Notification === 'undefined' ? 'unsupported' as const : Notification.requestPermission()
}
export async function raiseAlert(kind: AlertKind, title: string, body: string): Promise<void> {
  // browsers refuse (and log an error) until the page has been tapped once
  try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(VIBRATION[kind]) } catch { /* vibration unavailable */ }
  if (notificationState() !== 'granted') return
  const options = { body, tag: `rl-${kind}-${title}`, icon: '/icons/icon-192.png' }
  try {
    // phones only allow notifications through the service worker
    const reg = await navigator.serviceWorker?.getRegistration()
    if (reg?.showNotification) await reg.showNotification(title, options); else new Notification(title, options)
  } catch { /* the in-app toast is still shown */ }
}
