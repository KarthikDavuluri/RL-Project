export const CA_FILE: string
export function isPrivateIPv4(ip: string): boolean
export function lanAddresses(): string[]
export function localName(h?: string): string
export function ensureCerts(dir: string, o?: { ips?: string[]; name?: string }): {
  key: Buffer; cert: Buffer; caPem: Buffer; caDer: Buffer; caFingerprint: string; names: string; skipped: string[]; localName: string; ips: string[]
}
