import type { IncomingMessage, ServerResponse } from 'node:http'
export const MAX_BODY: number
export const MAX_CLIENTS: number
export function newPairingToken(len?: number): string
export function isLocalOrigin(origin: string): boolean
export function parseRange(header: string | undefined, size: number): null | 'bad' | { start: number; end: number }
export function listPacks(dir: string | undefined): { name: string; size: number }[]
export interface RelayOptions {
  distDir: string; mapsDir?: string; token: string; caPem?: string | Uint8Array; caDer?: Uint8Array; caFingerprint?: string
  pairingUrl?: string; qrSvg?: string; port?: number; standby?: string[]; selfAddresses?: string[]
}
export interface RelayHandler { (req: IncomingMessage, res: ServerResponse): void; clientCount(): number; close(): void }
export function createRelay(o: RelayOptions): RelayHandler
export function setupPage(o: { local: boolean; token: string; pairingUrl?: string; qrSvg?: string; caFingerprint?: string; urls: { port?: number } }): string
