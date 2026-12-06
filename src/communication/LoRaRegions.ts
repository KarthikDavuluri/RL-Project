/**
 * Software guard-rails for LoRa transmissions. These are CONSERVATIVE DEFAULTS, not legal advice: radio rules differ by
 * country, sub-band, antenna and licence class. You are responsible for operating within your local regulations.
 */
export interface LoRaRegion { id: string; label: string; bandsHz: [number, number][]; maxPowerDbm: number; dutyCycle: number; note: string }
export const REGIONS: Record<string, LoRaRegion> = {
  EU868: { id: 'EU868', label: 'Europe 863–870 MHz', bandsHz: [[863_000_000, 870_000_000]], maxPowerDbm: 14, dutyCycle: 0.01, note: 'Default 1 % duty cycle (some sub-bands allow 0.1 %–10 %; check ETSI EN 300 220 / your regulator).' },
  IN865: { id: 'IN865', label: 'India 865–867 MHz', bandsHz: [[865_000_000, 867_000_000]], maxPowerDbm: 14, dutyCycle: 1, note: 'No duty-cycle limit modelled; verify current WPC rules and EIRP limits.' },
  US915: { id: 'US915', label: 'North America 902–928 MHz', bandsHz: [[902_000_000, 928_000_000]], maxPowerDbm: 20, dutyCycle: 1, note: 'FCC Part 15: dwell-time/hopping rules are NOT modelled here; verify before use.' },
  AS923: { id: 'AS923', label: 'Asia 920–923 MHz', bandsHz: [[920_000_000, 923_000_000]], maxPowerDbm: 14, dutyCycle: 0.1, note: 'Country specific; verify.' },
}
export const DEFAULT_REGION = 'EU868'

export interface LoRaRadioParams { frequencyHz: number; spreadingFactor: number; bandwidthHz: number; codingRate: number; txPowerDbm: number }
export function validateRadio(c: LoRaRadioParams, region: LoRaRegion): string[] {
  const p: string[] = []
  if (!region.bandsHz.some(([lo, hi]) => c.frequencyHz >= lo && c.frequencyHz <= hi)) p.push(`Frequency ${(c.frequencyHz / 1e6).toFixed(3)} MHz is outside ${region.label}`)
  if (c.txPowerDbm > region.maxPowerDbm) p.push(`TX power ${c.txPowerDbm} dBm exceeds the ${region.maxPowerDbm} dBm guard-rail for ${region.id}`)
  if (!Number.isInteger(c.spreadingFactor) || c.spreadingFactor < 6 || c.spreadingFactor > 12) p.push('Spreading factor must be 6–12')
  if (![125_000, 250_000, 500_000].includes(c.bandwidthHz)) p.push('Bandwidth must be 125, 250 or 500 kHz')
  if (!Number.isInteger(c.codingRate) || c.codingRate < 5 || c.codingRate > 8) p.push('Coding rate must be 5–8 (4/5…4/8)')
  return p
}
/** Semtech SX127x time-on-air (explicit header, CRC on, 8-symbol preamble). */
export function loraAirtimeMs(payloadBytes: number, c: Pick<LoRaRadioParams, 'spreadingFactor' | 'bandwidthHz' | 'codingRate'>): number {
  const sf = c.spreadingFactor, tsym = 2 ** sf / c.bandwidthHz * 1000
  const de = tsym > 16 ? 1 : 0
  const num = 8 * payloadBytes - 4 * sf + 28 + 16
  const symbols = 8 + Math.max(Math.ceil(num / (4 * (sf - 2 * de))) * c.codingRate, 0)
  return (8 + 4.25) * tsym + symbols * tsym
}
/** Sliding-window duty-cycle accountant. */
export class DutyCycleLimiter {
  private log: { at: number; ms: number }[] = []
  constructor(public fraction: number, private windowMs = 3_600_000) {}
  private prune(now: number) { this.log = this.log.filter((l) => now - l.at < this.windowMs) }
  budgetMs() { return this.fraction * this.windowMs }
  usedMs(now = Date.now()) { this.prune(now); return this.log.reduce((n, l) => n + l.ms, 0) }
  /** 0 when allowed, otherwise ms to wait until enough budget frees up. */
  waitMs(airtimeMs: number, now = Date.now()): number {
    if (this.fraction >= 1) return 0
    this.prune(now)
    let used = this.usedMs(now); if (used + airtimeMs <= this.budgetMs()) return 0
    for (const l of this.log) { used -= l.ms; if (used + airtimeMs <= this.budgetMs()) return Math.max(0, l.at + this.windowMs - now) }
    return this.windowMs
  }
  record(airtimeMs: number, now = Date.now()) { this.log.push({ at: now, ms: airtimeMs }) }
}
