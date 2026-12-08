/** Offline translation of the core Citizen and Rescue labels. The English text is the key, so nothing can be missing in English. */
import { usePrefs, type Lang } from '@/app/prefs'
import { STRINGS } from './strings'

export function translate(lang: Lang, text: string): string {
  return lang === 'en' ? text : STRINGS[text]?.[lang === 'te' ? 0 : 1] ?? text
}
export function useT() {
  const { lang } = usePrefs()
  return (text: string) => translate(lang, text)
}
