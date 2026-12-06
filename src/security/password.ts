/** Local password hashing: PBKDF2-HMAC-SHA256 (Web Crypto, per-user random salt, 210k iterations, constant-time compare). */
import { b64, unb64 } from '@/communication/MessageEncryption'
export const PBKDF2_ITERATIONS = 210_000
const subtle = () => globalThis.crypto.subtle
async function pbkdf2(password: string, salt: Uint8Array, iterations: number) {
  const key = await subtle().importKey('raw', new TextEncoder().encode(password) as BufferSource, 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256))
}
export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  return { hash: b64(await pbkdf2(password, salt, iterations)), salt: b64(salt), iterations }
}
export async function verifyPassword(password: string, rec: { hash: string; salt: string; iterations: number }): Promise<boolean> {
  const a = await pbkdf2(password, unb64(rec.salt), rec.iterations)
  const b = unb64(rec.hash)
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ (b[i] ?? 0)
  return diff === 0
}
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters'
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers'
  return null
}
