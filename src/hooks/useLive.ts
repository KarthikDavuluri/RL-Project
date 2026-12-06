import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { getDb } from '@/database/db'
/** Reactive IndexedDB query: re-renders whenever the underlying tables change (also across tabs of the same profile). */
export function useLive<T>(query: () => Promise<T> | T, deps: unknown[] = [], initial?: T): T | undefined {
  const [v, setV] = useState<T | undefined>(initial)
  useEffect(() => {
    getDb()
    const sub = liveQuery(async () => query()).subscribe({ next: setV, error: (e) => console.error('liveQuery', e) })
    return () => sub.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return v
}
