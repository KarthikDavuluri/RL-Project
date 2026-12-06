/**
 * Service-layer authorisation. UI hiding is not security: every privileged service re-checks the signed-in role.
 * - Session present  → the role is taken from the USER RECORD in the database (a tampered session blob cannot raise privileges)
 *                      and must hold the permission; denials are audited.
 * - No session       → allowed (headless/system context: message handlers, recovery, tests). There is no remote caller to defend against;
 *   the threat model is another local user of the unlocked page, see docs/SECURITY.md.
 */
import { readSession } from '@/services/auth'
import { can, type Permission } from './permissions'
import { audit } from '@/database/audit'
import { getDb } from '@/database/db'

export class PermissionError extends Error { constructor(public permission: Permission, public role: string) { super(`Not permitted: ${role} may not perform "${permission}"`); this.name = 'PermissionError' } }
export async function assertCan(permission: Permission): Promise<void> {
  const s = readSession(); if (!s) return
  const u = await getDb().users.get(s.userId)
  const role = u && !u.disabled && u.role === s.role ? u.role : undefined // session role must match the stored account
  if (!role || !can(role, permission)) { await audit('authz.denied', { actorId: s.userId, actorRole: s.role, detail: `${permission}${role ? '' : ' (session does not match account)'}` }); throw new PermissionError(permission, role ?? `${s.role} (unverified)`) }
}
