import { describe, it, expect } from 'vitest'
import { openPortal, currentUser, logout } from '@/services/auth'
import { getDb } from '@/database/db'

describe('login-free portal access', () => {
  it('opens each portal with one reusable local profile and ends the session on log out', async () => {
    for (const role of ['CITIZEN', 'RESCUE_TEAM', 'COMMAND_CENTER'] as const) {
      const [a, b] = await Promise.all([openPortal(role), openPortal(role)])
      expect(a.id).toBe(b.id); expect((await currentUser())?.role).toBe(role)
      expect((await openPortal(role)).id).toBe(a.id)
    }
    expect(await getDb().users.count()).toBe(3)
    await logout(); expect(await currentUser()).toBeNull()
  })
})
