/**
 * Local authentication. Accounts live in this device's IndexedDB; sessions are random tokens with idle + absolute expiry.
 * There is no server, so this protects against casual access to the UI only (see docs/SECURITY.md).
 */
import { getDb } from '@/database/db'
import { audit } from '@/database/audit'
import { uid, nowIso } from '@/utils/id'
import { hashPassword, verifyPassword, passwordProblem } from '@/security/password'
import { b64 } from '@/communication/MessageEncryption'
import type { Role, User, Citizen, RescueTeam } from '@/types'
import { z } from 'zod'

export const IDLE_TIMEOUT_MS = 30 * 60_000
export const ABSOLUTE_TIMEOUT_MS = 12 * 3600_000
const SESSION_KEY = 'rl.session'
const MAX_FAILS = 5, LOCK_MS = 60_000

export interface Session { token: string; userId: string; role: Role; startedAt: number; lastActive: number }
const usernameSchema = z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9._-]+$/, 'Letters, numbers, . _ - only')
const nameSchema = z.string().trim().min(1).max(80)

export async function hasAdmin(): Promise<boolean> { return (await getDb().users.where('role').equals('COMMAND_CENTER').count()) > 0 }

async function createUser(username: string, displayName: string, password: string, role: Role, linkedId?: string): Promise<User> {
  const u = usernameSchema.parse(username).toLowerCase(); const n = nameSchema.parse(displayName)
  const pw = passwordProblem(password); if (pw) throw new Error(pw)
  if (await getDb().users.where('username').equals(u).count()) throw new Error('Username already exists')
  const h = await hashPassword(password)
  const now = nowIso()
  const user: User = { id: uid('usr'), username: u, displayName: n, role, passwordHash: h.hash, salt: h.salt, iterations: h.iterations, linkedId, createdAt: now, updatedAt: now }
  await getDb().users.add(user)
  return user
}
/** First-run setup: only allowed while no command-center administrator exists. */
export async function setupAdmin(username: string, displayName: string, password: string) {
  if (await hasAdmin()) throw new Error('An administrator already exists')
  const u = await createUser(username, displayName, password, 'COMMAND_CENTER')
  await audit('admin.setup', { actorId: u.id, actorRole: 'COMMAND_CENTER', target: u.id })
  return u
}
export async function registerCitizen(username: string, displayName: string, password: string, phone?: string) {
  const id = uid('cit'); const now = nowIso()
  const user = await createUser(username, displayName, password, 'CITIZEN', id)
  const c: Citizen = { id, userId: user.id, name: user.displayName, phone, createdAt: now, updatedAt: now }
  await getDb().citizens.add(c)
  await audit('citizen.register', { actorId: user.id, actorRole: 'CITIZEN', target: id })
  return { user, citizen: c }
}
/** Command-center only (caller enforces permission): provision a rescue-team account + team record. */
export async function provisionRescueTeam(actor: User, a: { username: string; password: string; teamName: string; leaderName: string; leaderPhone?: string }) {
  if (actor.role !== 'COMMAND_CENTER') throw new Error('Only the command center can provision rescue teams')
  const id = uid('team'); const now = nowIso()
  const user = await createUser(a.username, a.leaderName, a.password, 'RESCUE_TEAM', id)
  const team: RescueTeam = { id, userId: user.id, name: nameSchema.parse(a.teamName), leaderName: user.displayName, leaderPhone: a.leaderPhone, availability: 'AVAILABLE', resources: { vehicles: 0, medKits: 0, boats: 0, radios: 0, personnel: 0 }, createdAt: now, updatedAt: now }
  await getDb().rescueTeams.add(team)
  await audit('team.provision', { actorId: actor.id, actorRole: actor.role, target: id })
  return { user, team }
}
/**
 * A rescue-team DEVICE creates its own local account (accounts never leave a device). The account carries no network authority:
 * that comes only from the certificate the command center issues, and the device adopts the command center's team id on import (adoptTeam).
 */
export async function registerRescueDevice(username: string, displayName: string, password: string, teamName: string) {
  const id = uid('team'); const now = nowIso()
  const user = await createUser(username, displayName, password, 'RESCUE_TEAM', id)
  const team: RescueTeam = { id, userId: user.id, name: nameSchema.parse(teamName), leaderName: user.displayName, availability: 'AVAILABLE', resources: { vehicles: 0, medKits: 0, boats: 0, radios: 0, personnel: 0 }, createdAt: now, updatedAt: now }
  await getDb().rescueTeams.add(team); await audit('rescue.device.register', { actorId: user.id, actorRole: 'RESCUE_TEAM', target: id })
  return { user, team }
}
/** Re-key this device's local team record to the command center's team id (so ASSIGNMENTs addressed to `team:<id>` reach it). */
export async function adoptTeam(team: { id: string; name: string; leaderName: string }) {
  const s = readSession(); if (!s) return false
  const db = getDb(); const u = await db.users.get(s.userId); if (!u || u.role !== 'RESCUE_TEAM') return false
  await db.transaction('rw', db.users, db.rescueTeams, async () => {
    const old = u.linkedId ? await db.rescueTeams.get(u.linkedId) : undefined
    if (old && old.id !== team.id) await db.rescueTeams.delete(old.id)
    await db.rescueTeams.put({ ...(old ?? { resources: { vehicles: 0, medKits: 0, boats: 0, radios: 0, personnel: 0 }, createdAt: nowIso() }), id: team.id, userId: u.id, name: team.name, leaderName: team.leaderName, availability: old?.availability ?? 'AVAILABLE', updatedAt: nowIso() } as RescueTeam)
    await db.users.update(u.id, { linkedId: team.id })
  })
  await audit('team.adopt', { actorId: u.id, actorRole: u.role, target: team.id }); return true
}
export async function provisionCommandOperator(actor: User, username: string, displayName: string, password: string) {
  if (actor.role !== 'COMMAND_CENTER') throw new Error('Only the command center can create operators')
  const u = await createUser(username, displayName, password, 'COMMAND_CENTER')
  await audit('operator.provision', { actorId: actor.id, actorRole: actor.role, target: u.id })
  return u
}

export async function login(username: string, password: string): Promise<Session> {
  const db = getDb()
  const user = await db.users.where('username').equals(username.trim().toLowerCase()).first()
  const fail = async (why: string): Promise<never> => { await audit('login.fail', { target: username, detail: why }); throw new Error('Invalid username or password') }
  if (!user || user.disabled) return fail('unknown/disabled')
  if (user.lockedUntil && user.lockedUntil > Date.now()) throw new Error(`Too many attempts. Try again in ${Math.ceil((user.lockedUntil - Date.now()) / 1000)}s`)
  if (!(await verifyPassword(password, { hash: user.passwordHash, salt: user.salt, iterations: user.iterations }))) {
    const f = (user.failedAttempts ?? 0) + 1
    await db.users.update(user.id, { failedAttempts: f >= MAX_FAILS ? 0 : f, lockedUntil: f >= MAX_FAILS ? Date.now() + LOCK_MS : undefined })
    return fail('bad password')
  }
  await db.users.update(user.id, { failedAttempts: 0, lockedUntil: undefined })
  const now = Date.now()
  const s: Session = { token: b64(globalThis.crypto.getRandomValues(new Uint8Array(24))), userId: user.id, role: user.role, startedAt: now, lastActive: now }
  writeSession(s)
  await audit('login.ok', { actorId: user.id, actorRole: user.role })
  return s
}
function writeSession(s: Session | null) {
  try { s ? localStorage.setItem(SESSION_KEY + '.' + profile(), JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY + '.' + profile()) } catch { /* storage blocked */ }
}
import { currentProfile } from '@/database/db'
const profile = currentProfile
export function readSession(now = Date.now()): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY + '.' + profile()); if (!raw) return null
    const s = JSON.parse(raw) as Session
    if (now - s.lastActive > IDLE_TIMEOUT_MS || now - s.startedAt > ABSOLUTE_TIMEOUT_MS) { writeSession(null); return null }
    return s
  } catch { return null }
}
export function touchSession() { const s = readSession(); if (s) writeSession({ ...s, lastActive: Date.now() }) }
export async function logout() { const s = readSession(); writeSession(null); if (s) await audit('logout', { actorId: s.userId, actorRole: s.role }) }
export async function currentUser(): Promise<User | null> {
  const s = readSession(); if (!s) return null
  const u = await getDb().users.get(s.userId)
  if (!u || u.disabled || u.role !== s.role) { writeSession(null); return null } // account removed/disabled/changed role since login
  return u
}
export async function changePassword(userId: string, oldPassword: string, newPassword: string) {
  const u = await getDb().users.get(userId); if (!u) throw new Error('Unknown user')
  if (!(await verifyPassword(oldPassword, { hash: u.passwordHash, salt: u.salt, iterations: u.iterations }))) throw new Error('Current password is incorrect')
  const pw = passwordProblem(newPassword); if (pw) throw new Error(pw)
  const h = await hashPassword(newPassword)
  await getDb().users.update(userId, { passwordHash: h.hash, salt: h.salt, iterations: h.iterations, updatedAt: nowIso() })
  await audit('password.change', { actorId: userId, actorRole: u.role })
}
export async function verifyCurrentPassword(userId: string, password: string) {
  const u = await getDb().users.get(userId); return !!u && verifyPassword(password, { hash: u.passwordHash, salt: u.salt, iterations: u.iterations })
}

const opening = new Map<Role, Promise<User>>()
/** Login-free mode only (see src/config.ts): start a session on this device's local profile for a portal, creating one if none exists. */
export function openPortal(role: Role): Promise<User> {
  let p = opening.get(role)
  if (!p) { p = openPortalOnce(role).finally(() => opening.delete(role)); opening.set(role, p) }
  return p.then((u) => { startSession(u); return u })
}
async function openPortalOnce(role: Role): Promise<User> {
  const existing = (await getDb().users.where('role').equals(role).toArray()).find((u) => !u.disabled)
  if (existing) return existing
  const secret = `Aa1!${b64(globalThis.crypto.getRandomValues(new Uint8Array(24)))}` // never shown or stored in clear: nobody signs in with it
  if (role === 'CITIZEN') return (await registerCitizen('local-citizen', 'Citizen', secret)).user
  if (role === 'RESCUE_TEAM') return (await registerRescueDevice('local-rescue', 'Rescue Operator', secret, 'Rescue Team 1')).user
  return setupAdmin('local-command', 'Command Operator', secret)
}
function startSession(u: User) {
  const now = Date.now()
  writeSession({ token: b64(globalThis.crypto.getRandomValues(new Uint8Array(24))), userId: u.id, role: u.role, startedAt: now, lastActive: now })
}
