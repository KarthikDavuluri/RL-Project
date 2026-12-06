// RescueLink local Wi-Fi relay: serves the built app over HTTPS and passes message frames between devices on the same
// network. No internet needed, no dependencies. It does not read, store or change messages.
import https from 'node:https'
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { networkInterfaces, hostname } from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist'), certDir = path.join(root, 'server', '.cert')
const PORT = Number(process.env.PORT ?? 8443), MAX_BODY = 96 * 1024, MAX_CLIENTS = 64
if (!existsSync(path.join(dist, 'index.html'))) { console.error('No build found. Run: npm run build'); process.exit(1) }

const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)
const key = path.join(certDir, 'key.pem'), cert = path.join(certDir, 'cert.pem'), namesFile = path.join(certDir, 'names.txt')
const local = hostname().replace(/\.local$/, '') + '.local' // stays the same when the network (and IP) changes
const names = ['DNS:localhost', `DNS:${local}`, 'IP:127.0.0.1', ...ips.map((i) => 'IP:' + i)].join(',')
if (!existsSync(cert) || !existsSync(namesFile) || readFileSync(namesFile, 'utf8') !== names) { // self-signed, generated on this machine; browsers need HTTPS before they allow encryption and GPS
  mkdirSync(certDir, { recursive: true })
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-keyout', key, '-out', cert, '-subj', '/CN=RescueLink local', '-addext', `subjectAltName=${names}`], { stdio: 'ignore' })
  writeFileSync(namesFile, names)
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const clients = new Map() // id -> open event stream
const push = (res, event, data) => res.write(`event: ${event}\ndata: ${data}\n\n`)
const announce = () => { for (const res of clients.values()) push(res, 'peers', String(clients.size - 1)) }

https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const url = new URL(req.url, 'https://relay')
  const id = url.searchParams.get('id') ?? ''
  const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) }
  if (url.pathname === '/relay/info') return reply(200, { rescuelink: true, devices: clients.size })
  if (url.pathname === '/relay/events') {
    if (!/^[a-z0-9]{6,40}$/.test(id) || (clients.size >= MAX_CLIENTS && !clients.has(id))) return reply(400, { error: 'refused' })
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
    clients.get(id)?.end(); clients.set(id, res); announce()
    const beat = setInterval(() => res.write(': ping\n\n'), 15000)
    req.on('close', () => { clearInterval(beat); if (clients.get(id) === res) { clients.delete(id); announce() } })
    return
  }
  if (url.pathname === '/relay/send' && req.method === 'POST') {
    // only pages served by this relay may post
    if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return reply(403, { error: 'wrong origin' })
    let body = '', size = 0
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); else body += c })
    req.on('end', () => {
      if (!/^[A-Za-z0-9+/=]+$/.test(body)) return reply(400, { error: 'bad frame' })
      let delivered = 0
      for (const [other, stream] of clients) if (other !== id) { push(stream, 'frame', body); delivered++ }
      reply(200, { delivered })
    })
    return
  }
  let file = path.join(dist, path.normalize(decodeURIComponent(url.pathname)))
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(dist, 'index.html')
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }); res.end(readFileSync(file))
}).listen(PORT, '0.0.0.0', () => {
  console.log(`\nRescueLink Wi-Fi link is running. On devices connected to the same Wi-Fi or hotspot, open:\n`)
  console.log(`   https://${local}:${PORT}     (use this one: it survives network changes)`)
  for (const ip of ips) console.log(`   https://${ip}:${PORT}`)
  console.log(`\nOn this computer: https://localhost:${PORT}\nThe browser warns about the certificate the first time: choose Advanced, then Proceed.\n`)
})
