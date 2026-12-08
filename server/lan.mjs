// RescueLink local Wi-Fi relay: serves the built app over HTTPS and passes message frames between PAIRED devices on the same
// network. No internet needed. It does not read, store or change messages.
//   PORT=8443                  listening port
//   RESCUELINK_TOKEN=...       fixed pairing code (default: a new random one at every start)
//   RESCUELINK_STANDBY=https://other-host.local:8443   extra standby relay origins the app may connect to (comma separated)
import https from 'node:https'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import QRCode from 'qrcode'
import { ensureCerts, lanAddresses, CA_FILE } from './certs.mjs'
import { createRelay, newPairingToken, listPacks } from './relay.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'dist'), certDir = path.join(root, 'server', '.cert'), mapsDir = path.join(root, 'server', 'maps')
const PORT = Number(process.env.PORT ?? 8443)
if (!existsSync(path.join(distDir, 'index.html'))) { console.error('No build found. Run: npm run build'); process.exit(1) }

const token = process.env.RESCUELINK_TOKEN ?? newPairingToken()
if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) { console.error('RESCUELINK_TOKEN must be 8-64 letters, digits, - or _'); process.exit(1) }
const certs = ensureCerts(certDir)
const local = certs.localName
// The QR carries an IP address when there is one: not every phone can resolve .local names.
const host = certs.ips[0] ?? local
const pairingUrl = `https://${host}:${PORT}/#pair=${token}`
const qrSvg = await QRCode.toString(pairingUrl, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 })

const handler = createRelay({
  distDir, mapsDir, token, caPem: certs.caPem, caDer: certs.caDer, caFingerprint: certs.caFingerprint, pairingUrl, qrSvg, port: PORT,
  standby: (process.env.RESCUELINK_STANDBY ?? '').split(',').map((s) => s.trim()).filter(Boolean), selfAddresses: lanAddresses(),
})

https.createServer({ key: certs.key, cert: certs.cert }, handler).listen(PORT, '0.0.0.0', async () => {
  console.log(`\nRescueLink Wi-Fi relay is running.\n`)
  console.log(`Phone setup (certificate + pairing QR), open on THIS computer:\n   https://localhost:${PORT}/setup\n`)
  console.log(`Devices on the same Wi-Fi or hotspot open:`)
  for (const ip of certs.ips) console.log(`   https://${ip}:${PORT}`)
  console.log(`   https://${local}:${PORT}     (survives network changes, if the phone can resolve .local)`)
  console.log(`\nPAIRING CODE: ${token}`)
  console.log(`Pairing link: ${pairingUrl}\n`)
  console.log(await QRCode.toString(pairingUrl, { type: 'terminal', small: true }))
  console.log(`Root certificate: server/.cert/${CA_FILE}\nSHA-256: ${certs.caFingerprint}`)
  const packs = listPacks(mapsDir)
  console.log(packs.length ? `Offline map packs served: ${packs.map((p) => p.name).join(', ')}` : 'No map packs in server/maps/ (optional).')
  if (certs.skipped.length) console.log(`Not included in the certificate (not private network addresses): ${certs.skipped.join(', ')}`)
})
