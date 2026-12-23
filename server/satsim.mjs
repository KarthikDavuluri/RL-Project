/**
 * SATELLITE SIMULATOR — stands in for the Iridium satellite network and its gateway so the whole satellite path can be
 * run and demonstrated with no modem, no credits and no internet. Nothing here goes to space: messages pass through
 * this computer. Every modem that connects here is reported to the app as SIMULATED, never as real hardware.
 *
 * It follows Iridium Short Burst Data (SBD) rules:
 *  - a modem sends one message per session (mobile-originated, max 340 bytes)
 *  - messages for a modem wait at the "gateway" until that modem starts a session (mobile-terminated, max 270 bytes)
 *  - a modem with ring alerts on is told when something is waiting ("SBDRING")
 * Delivery group: every message is delivered to every OTHER registered modem (like an Iridium delivery group).
 */
export const SAT_MO_MAX = 340, SAT_MT_MAX = 270, SAT_MAILBOX_MAX = 50, SAT_MODEMS_MAX = 64
const IMEI = /^\d{15}$/

export function createSatSim() {
  const mailboxes = new Map() // imei -> Buffer[]
  const rings = new Map() // imei -> SSE response
  const stats = { sessions: 0, mo: 0, mt: 0, dropped: 0 }
  const register = (imei) => { if (!mailboxes.has(imei)) { if (mailboxes.size >= SAT_MODEMS_MAX) return false; mailboxes.set(imei, []) } return true }
  const ring = (imei) => rings.get(imei)?.write('event: ring\ndata: 1\n\n')

  /** One SBD session: deliver this modem's outgoing message (if any) and hand it the oldest waiting message (if any). */
  function session(imei, mo) {
    if (!IMEI.test(imei) || !register(imei)) return { error: 'unknown modem' }
    if (mo && mo.length > SAT_MO_MAX) return { error: 'message too large' }
    stats.sessions++
    if (mo && mo.length) {
      stats.mo++
      for (const [other, box] of mailboxes) {
        if (other === imei) continue
        if (box.length >= SAT_MAILBOX_MAX) { box.shift(); stats.dropped++ }
        box.push(Buffer.from(mo.subarray(0, SAT_MT_MAX)))
        ring(other)
      }
    }
    const box = mailboxes.get(imei)
    const mt = box.shift()
    if (mt) stats.mt++
    return { mo: 0, mt: mt ? mt.toString('base64') : null, queued: box.length }
  }
  return {
    stats, session, register,
    openRing(imei, res) {
      if (!IMEI.test(imei) || !register(imei)) return false
      rings.get(imei)?.end(); rings.set(imei, res)
      if (mailboxes.get(imei).length) ring(imei)
      res.on?.('close', () => { if (rings.get(imei) === res) rings.delete(imei) })
      return true
    },
    modems: () => mailboxes.size,
  }
}
