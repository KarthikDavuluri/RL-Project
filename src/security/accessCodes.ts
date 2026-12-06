/**
 * Role access codes for the login page (Rescue Team and Command Center).
 *
 * Only SHA-256 digests are shipped, never the codes themselves, and the comparison is constant-time.
 * HONEST LIMIT: this is a client-side gate in an offline app. Anyone who can run code in the page can bypass it, and a short code can be
 * brute-forced offline from the digest. Real network authority comes from the device certificate issued by the command center
 * (see docs/SECURITY.md); this code only decides who may reach the rescue / command sign-in and registration screens.
 * To change a code: `node -e "console.log(require('crypto').createHash('sha256').update('NEWCODE').digest('hex'))"` and paste the digest.
 */
import type { Role } from '@/types'
import { te, bs } from '@/utils/b64'

const DIGESTS: Partial<Record<Role, string>> = {
  RESCUE_TEAM: 'ed27366387eee091bfee08a7072ad67270ce783a7326bf193cdf1b4c3b08044e',
  COMMAND_CENTER: '3706a25b4cf4abd4022241862f8f8ccc49862d2f622d3ca30ef707750c520609',
}
export const roleNeedsCode = (r: Role) => !!DIGESTS[r]

let wrong = 0, lockedUntil = 0
/** Returns true when `code` is correct for `role`. Roles without a code (citizen) always pass. 5 wrong tries lock the gate for 30 s. */
export async function checkAccessCode(role: Role, code: string): Promise<boolean> {
  const want = DIGESTS[role]; if (!want) return true
  if (Date.now() < lockedUntil) throw new Error(`Too many wrong codes. Try again in ${Math.ceil((lockedUntil - Date.now()) / 1000)} s.`)
  const got = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bs(te.encode(code.trim())))), (b) => b.toString(16).padStart(2, '0')).join('')
  let diff = got.length ^ want.length; for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i)
  if (diff === 0) { wrong = 0; return true }
  if (++wrong >= 5) { wrong = 0; lockedUntil = Date.now() + 30_000 }
  return false
}
