import { getDb } from './db'
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const r = await getDb().applicationSettings.get(key)
  return (r ? (r.value as T) : fallback)
}
export async function setSetting(key: string, value: unknown) {
  await getDb().applicationSettings.put({ key, value, updatedAt: new Date().toISOString() })
}
