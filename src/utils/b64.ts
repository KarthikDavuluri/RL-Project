export const b64 = (u: Uint8Array) => { let s = ''; u.forEach((b) => (s += String.fromCharCode(b))); return btoa(s) }
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export const b64url = (u: Uint8Array) => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const unb64url = (s: string) => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
export const te = new TextEncoder(), td = new TextDecoder()
export const bs = (u: Uint8Array) => u as unknown as BufferSource
