/** Device preferences (language, blackout mode), stored in the database and shared with React. */
import { useSyncExternalStore } from 'react'
import { getSetting, setSetting } from '@/database/settings'

export type Lang = 'en' | 'te' | 'hi'
export const LANGUAGES: { id: Lang; name: string }[] = [{ id: 'en', name: 'English' }, { id: 'te', name: 'తెలుగు' }, { id: 'hi', name: 'हिन्दी' }]
export interface Prefs { lang: Lang; blackout: boolean }

let current: Prefs = { lang: 'en', blackout: false }
const listeners = new Set<() => void>()
export const getPrefs = () => current
export function subscribePrefs(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } }
function apply(p: Prefs) {
  current = p
  if (typeof document !== 'undefined') { document.documentElement.lang = p.lang; document.documentElement.classList.toggle('rl-blackout', p.blackout) }
  for (const l of listeners) l()
}
export async function loadPrefs() {
  const p = await getSetting<Partial<Prefs>>('prefs', {})
  apply({ lang: LANGUAGES.some((l) => l.id === p.lang) ? p.lang! : 'en', blackout: !!p.blackout })
}
export async function setPrefs(patch: Partial<Prefs>) {
  apply({ ...current, ...patch })
  await setSetting('prefs', current)
}
export const usePrefs = () => useSyncExternalStore(subscribePrefs, getPrefs)
