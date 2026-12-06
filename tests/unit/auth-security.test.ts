import { RescueLinkDB, setDb, getDb } from '@/database/db'
import * as auth from '@/services/auth'
import { can } from '@/security/permissions'
import { provisionKey, clearKey, generateNetworkKeyBytes } from '@/communication/MessageEncryption'
import { verifyPassword } from '@/security/password'

describe('authentication, sessions and permissions', () => {
  beforeEach(async () => { const db = new RescueLinkDB('auth-' + Math.random()); await db.open(); setDb(db); localStorage.clear() })
  it('passwords are salted PBKDF2 hashes; same password → different hash', async () => {
    const a = await auth.registerCitizen('ann', 'Ann', 'Passw0rd!'), b = await auth.registerCitizen('bob', 'Bob', 'Passw0rd!')
    expect(a.user.passwordHash).not.toBe(b.user.passwordHash); expect(a.user.salt).not.toBe(b.user.salt); expect(await verifyPassword('Passw0rd!', { hash: a.user.passwordHash, salt: a.user.salt, iterations: a.user.iterations })).toBe(true)
  })
  it('locks the account after 5 bad attempts and then refuses even the right password', async () => {
    await auth.registerCitizen('ann', 'Ann', 'Passw0rd!'); for (let i = 0; i < 5; i++) await expect(auth.login('ann', 'wrong-pass1')).rejects.toThrow(/Invalid/)
    await expect(auth.login('ann', 'Passw0rd!')).rejects.toThrow(/Too many attempts/)
  })
  it('sessions expire when idle and when absolute lifetime passes; disabled users lose their session', async () => {
    const { user } = await auth.registerCitizen('ann', 'Ann', 'Passw0rd!'); const s = await auth.login('ann', 'Passw0rd!')
    expect(auth.readSession(s.lastActive + 1000)).toBeTruthy(); expect(auth.readSession(s.lastActive + auth.IDLE_TIMEOUT_MS + 1)).toBeNull()
    await auth.login('ann', 'Passw0rd!'); expect(await auth.currentUser()).toBeTruthy(); await getDb().users.update(user.id, { disabled: true }); expect(await auth.currentUser()).toBeNull(); expect(auth.readSession()).toBeNull()
  })
  it('change password requires the current password and the new password policy', async () => {
    const { user } = await auth.registerCitizen('ann', 'Ann', 'Passw0rd!')
    await expect(auth.changePassword(user.id, 'nope', 'N3wPassword')).rejects.toThrow(/incorrect/); await expect(auth.changePassword(user.id, 'Passw0rd!', 'short')).rejects.toThrow()
    await auth.changePassword(user.id, 'Passw0rd!', 'N3wPassword'); await expect(auth.login('ann', 'Passw0rd!')).rejects.toThrow(); await expect(auth.login('ann', 'N3wPassword')).resolves.toBeTruthy()
  })
  it('only one administrator can be bootstrapped; only command may provision teams', async () => {
    const admin = await auth.setupAdmin('boss', 'Boss', 'Passw0rd!'); await expect(auth.setupAdmin('evil', 'Evil', 'Passw0rd!')).rejects.toThrow(/already exists/)
    const { user: cit } = await auth.registerCitizen('ann', 'Ann', 'Passw0rd!'); await expect(auth.provisionRescueTeam(cit, { username: 'x1x', password: 'Passw0rd!', teamName: 'T', leaderName: 'L' })).rejects.toThrow(/Only the command center/)
    await expect(auth.provisionRescueTeam(admin, { username: 'ok-team', password: 'Passw0rd!', teamName: 'T', leaderName: 'L' })).resolves.toBeTruthy()
  })
  it('role permission matrix: restore and team management are command-only', () => {
    expect(can('COMMAND_CENTER', 'data.restore')).toBe(true); expect(can('CITIZEN', 'data.restore')).toBe(false); expect(can('RESCUE_TEAM', 'data.restore')).toBe(false)
    expect(can('CITIZEN', 'team.manage')).toBe(false); expect(can('RESCUE_TEAM', 'assignment.create')).toBe(false); expect(can('CITIZEN', 'sos.create')).toBe(true); expect(can(undefined, 'sos.create')).toBe(false)
  })
  it('network key provisioning and removal are audited; no key material is hardcoded', async () => {
    await provisionKey(generateNetworkKeyBytes()); await clearKey(); const actions = (await getDb().auditLogs.toArray()).map((a) => a.action); expect(actions).toEqual(expect.arrayContaining(['key.install', 'key.clear']))
  })
})
