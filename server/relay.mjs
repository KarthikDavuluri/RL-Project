// Request handling for the RescueLink Wi-Fi relay. It serves the built app, passes message frames between PAIRED devices,
// hands out the local root certificate and offline map packs. It does not read, store or change messages.
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { randomInt, timingSafeEqual, createHash } from 'node:crypto'
import path from 'node:path'
import { isPrivateIPv4 } from './certs.mjs'
import { createSatSim } from './satsim.mjs'

export const MAX_BODY = 96 * 1024, MAX_CLIENTS = 64
const MAX_BAD_TOKENS = 20, BAD_WINDOW_MS = 60_000
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I: the code may be typed by hand
export const newPairingToken = (len = 12) => Array.from({ length: len }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')

const digest = (s) => createHash('sha256').update(String(s)).digest()
const sameToken = (a, b) => timingSafeEqual(digest(a), digest(b))

/** Origins that can only exist on this machine or the local network. Public websites are refused. */
export function isLocalOrigin(origin) {
  let u
  try { u = new URL(origin) } catch { return false }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
  const h = u.hostname
  return h === 'localhost' || h === '[::1]' || h.endsWith('.local') || isPrivateIPv4(h)
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** Single byte range, as map readers request it. Returns null (whole file), 'bad', or {start,end}. */
export function parseRange(header, size) {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (!m[1] && !m[2])) return 'bad'
  let start, end
  if (!m[1]) { const n = Number(m[2]); if (!n) return 'bad'; start = Math.max(0, size - n); end = size - 1 }
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1 }
  return start > end || start >= size ? 'bad' : { start, end }
}

export function setupPage({ local, token, pairingUrl, qrSvg, caFingerprint, urls }) {
  const pair = local
    ? `<section><h2>2. Pair the phone</h2><p>Scan this with the phone's camera, then open the link.</p><div class="qr">${qrSvg ?? ''}</div>
<p>Or type this pairing code in RescueLink → Settings → Wi-Fi relay:</p><p class="code">${esc(token)}</p><p class="small">${esc(pairingUrl)}</p>
<p class="small">Only this computer shows the code. Anyone who has it can use the relay until the relay restarts.</p></section>`
    : `<section><h2>2. Pair the phone</h2><p>On the relay computer, open <b>https://localhost:${esc(urls.port)}/setup</b> and scan the QR code shown there. The pairing code is deliberately not shown to other devices.</p></section>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RescueLink phone setup</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:1.25rem;background:#0b0a0a;color:#f4f1ee}h1{font-size:1.4rem}h2{font-size:1.05rem;margin-top:1.75rem}
a.btn{display:inline-block;background:#ff5a2c;color:#0b0a0a;font-weight:700;padding:.65rem 1rem;border-radius:.6rem;text-decoration:none;margin:.25rem .5rem .25rem 0}
.qr{background:#fff;padding:.75rem;border-radius:.75rem;width:16rem;max-width:100%}.qr svg{display:block;width:100%;height:auto}.code{font:700 1.5rem ui-monospace,monospace;letter-spacing:.12em}.small{font-size:.8rem;color:#b8afa8;overflow-wrap:anywhere}li{margin:.3rem 0}</style></head><body>
<h1>RescueLink phone setup</h1><p>Needed once per phone. No internet is used.</p>
<section><h2>1. Trust this computer's certificate</h2>
<p>The browser warns the first time; continue to this page, then install the certificate.</p>
<p><a class="btn" href="/rootca.cer" download="RescueLink-Root-CA.cer">iPhone / Android certificate</a><a class="btn" href="/rootca.pem" download="RescueLink-Root-CA.pem">PEM file</a></p>
<p class="small">SHA-256 fingerprint (compare it with the one printed in the relay terminal):<br>${esc(caFingerprint)}</p>
<h3>iPhone / iPad</h3><ol><li>Open this page in Safari and tap the certificate button, then Allow.</li><li>Settings → General → VPN &amp; Device Management → install the profile.</li><li>Settings → General → About → Certificate Trust Settings → switch on RescueLink Local Root CA.</li></ol>
<h3>Android</h3><ol><li>Download the certificate.</li><li>Settings → Security → Encryption &amp; credentials → Install a certificate → CA certificate (names vary by phone).</li><li>Choose the downloaded file, then fully close and reopen the browser.</li></ol></section>
${pair}
<section><h2>3. Install the app</h2><ol><li>Open the app, then Share → Add to Home Screen (iPhone) or menu → Install app (Android).</li><li>Open it once while still on this Wi-Fi so it is saved for offline use.</li><li>The installed app has its own storage: if it shows "pairing needed", type the pairing code in Settings.</li></ol>
<p><a href="/" style="color:#ff8a66">Open RescueLink</a></p></section></body></html>`
}

/**
 * Builds the HTTP request handler.
 * @param o { distDir, mapsDir, token, caPem, caDer, caFingerprint, pairingUrl, qrSvg, port, standby, selfAddresses }
 */
export function createRelay(o) {
  const clients = new Map() // id -> open event stream
  const sat = createSatSim() // SIMULATED satellite network (see satsim.mjs)
  const bad = new Map() // ip -> recent wrong-token attempts
  const push = (res, event, data) => res.write(`event: ${event}\ndata: ${data}\n\n`)
  const announce = () => { for (const res of clients.values()) push(res, 'peers', String(clients.size - 1)) }
  const self = new Set(['127.0.0.1', '::1', ...(o.selfAddresses ?? [])])
  const isThisComputer = (req) => self.has(String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''))
  const standby = (o.standby ?? []).filter(isLocalOrigin).map((s) => new URL(s).origin)

  /** 'ok' | 'wrong' | 'limited' */
  function checkToken(req, given) {
    const ip = req.socket.remoteAddress ?? '', now = Date.now()
    const recent = (bad.get(ip) ?? []).filter((t) => now - t < BAD_WINDOW_MS)
    if (recent.length >= MAX_BAD_TOKENS) return 'limited'
    if (given && sameToken(given, o.token)) return 'ok'
    recent.push(now); bad.set(ip, recent); if (bad.size > 1000) bad.delete(bad.keys().next().value)
    return 'wrong'
  }

  function handle(req, res) {
    const url = new URL(req.url, 'https://relay')
    const id = url.searchParams.get('id') ?? ''
    const origin = req.headers.origin
    const cors = {}
    if (url.pathname.startsWith('/relay/') || url.pathname.startsWith('/maps/')) {
      if (origin) {
        if (!isLocalOrigin(origin)) return json(res, 403, { error: 'wrong origin' })
        cors['access-control-allow-origin'] = origin; cors.vary = 'origin'
      }
      if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, range', 'access-control-max-age': '600' }); return res.end() }
    }
    const reply = (code, body) => json(res, code, body, cors)

    if (url.pathname === '/relay/info') {
      const t = url.searchParams.get('token')
      const state = t ? checkToken(req, t) : null
      if (state === 'limited') return reply(429, { error: 'too many wrong pairing codes' })
      return reply(200, { rescuelink: true, devices: clients.size, pairingRequired: true, ...(t ? { paired: state === 'ok' } : {}) })
    }
    if (url.pathname === '/relay/events' || url.pathname === '/relay/send') {
      const state = checkToken(req, url.searchParams.get('token'))
      if (state === 'limited') return reply(429, { error: 'too many wrong pairing codes' })
      if (state !== 'ok') return reply(401, { error: 'pairing required' })
      if (!/^[a-z0-9]{6,40}$/.test(id)) return reply(400, { error: 'refused' })
    }
    if (url.pathname.startsWith('/relay/sat/')) { // satellite SIMULATOR: same pairing code as the relay
      const state = checkToken(req, url.searchParams.get('token'))
      if (state === 'limited') return reply(429, { error: 'too many wrong pairing codes' })
      if (state !== 'ok') return reply(401, { error: 'pairing required' })
      const imei = url.searchParams.get('imei') ?? ''
      if (!/^\d{15}$/.test(imei)) return reply(400, { error: 'bad modem id' })
      if (url.pathname === '/relay/sat/ring') {
        res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
        if (!sat.openRing(imei, res)) { res.end(); return }
        const beat = setInterval(() => res.write(': ping\n\n'), 15000); req.on('close', () => clearInterval(beat))
        return
      }
      if (url.pathname === '/relay/sat/session') {
        if (req.method !== 'POST') return reply(405, { error: 'POST only' })
        const chunks = []; let size = 0
        req.on('data', (c) => { size += c.length; if (size > 4096) req.destroy(); else chunks.push(c) })
        req.on('end', () => {
          const body = Buffer.concat(chunks).toString('latin1')
          if (body && !/^[A-Za-z0-9+/=]+$/.test(body)) return reply(400, { error: 'bad message' })
          const r = sat.session(imei, body ? Buffer.from(body, 'base64') : null)
          reply(r.error ? 400 : 200, r)
        })
        return
      }
      if (url.pathname === '/relay/sat/stats') return reply(200, { ...sat.stats, modems: sat.modems() })
      return reply(404, { error: 'not found' })
    }
    if (url.pathname === '/relay/events') {
      if (clients.size >= MAX_CLIENTS && !clients.has(id)) return reply(503, { error: 'relay full' })
      res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      clients.get(id)?.end(); clients.set(id, res); announce()
      const beat = setInterval(() => res.write(': ping\n\n'), 15000)
      req.on('close', () => { clearInterval(beat); if (clients.get(id) === res) { clients.delete(id); announce() } })
      return
    }
    if (url.pathname === '/relay/send') {
      if (req.method !== 'POST') return reply(405, { error: 'POST only' })
      if (!clients.has(id)) return reply(409, { error: 'join the relay before sending' })
      const chunks = []; let size = 0
      req.on('data', (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c) })
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('latin1')
        if (!/^[A-Za-z0-9+/=]+$/.test(body)) return reply(400, { error: 'bad frame' })
        let delivered = 0
        for (const [other, stream] of clients) if (other !== id) { push(stream, 'frame', body); delivered++ }
        reply(200, { delivered })
      })
      return
    }

    if (url.pathname === '/setup') {
      const html = setupPage({ local: isThisComputer(req), token: o.token, pairingUrl: o.pairingUrl, qrSvg: o.qrSvg, caFingerprint: o.caFingerprint, urls: { port: o.port } })
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'referrer-policy': 'no-referrer' })
      return res.end(html)
    }
    if (url.pathname === '/rootca.pem' || url.pathname === '/rootca.cer') { // the PUBLIC certificate only; no private key is reachable from any path
      const der = url.pathname.endsWith('.cer')
      res.writeHead(200, { 'content-type': 'application/x-x509-ca-cert', 'content-disposition': `attachment; filename="RescueLink-Root-CA.${der ? 'cer' : 'pem'}"`, 'cache-control': 'no-store' })
      return res.end(der ? o.caDer : o.caPem)
    }

    if (url.pathname === '/maps/index.json') return reply(200, { packs: listPacks(o.mapsDir) })
    if (url.pathname.startsWith('/maps/')) {
      const name = decodeURIComponent(url.pathname.slice('/maps/'.length))
      const file = o.mapsDir && /^[A-Za-z0-9][A-Za-z0-9._ -]*\.pmtiles$/.test(name) ? path.join(o.mapsDir, name) : null
      if (!file || !existsSync(file) || !statSync(file).isFile()) return reply(404, { error: 'no such map pack' })
      const { size } = statSync(file)
      const range = parseRange(req.headers.range, size)
      if (range === 'bad') { res.writeHead(416, { ...cors, 'content-range': `bytes */${size}` }); return res.end() }
      const head = { ...cors, 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': range ? range.end - range.start + 1 : size, ...(range ? { 'content-range': `bytes ${range.start}-${range.end}/${size}` } : {}) }
      res.writeHead(range ? 206 : 200, head)
      if (req.method === 'HEAD' || size === 0) return res.end()
      return createReadStream(file, range ?? undefined).on('error', () => res.destroy()).pipe(res)
    }

    // the built app
    let file = path.join(o.distDir, path.normalize(decodeURIComponent(url.pathname)))
    const rel = path.relative(o.distDir, file)
    if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(o.distDir, 'index.html')
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    if (path.basename(file) === 'index.html') {
      // The build allows same-origin connections only. Served by the relay, the page may also reach a standby relay on the local network.
      const extra = ['https://*.local:*', ...standby].join(' ')
      return res.end(readFileSync(file, 'utf8').replace("connect-src 'self'", `connect-src 'self' ${extra}`))
    }
    res.end(readFileSync(file))
  }

  const handler = (req, res) => {
    try { handle(req, res) } catch { // a malformed URL or header must never take the relay down for everyone else
      if (!res.headersSent) json(res, 400, { error: 'bad request' }); else res.destroy()
    }
  }
  handler.clientCount = () => clients.size
  handler.close = () => { for (const res of clients.values()) res.end(); clients.clear() }
  return handler
}

function json(res, code, body, extra = {}) {
  res.writeHead(code, { ...extra, 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

export function listPacks(dir) {
  if (!dir || !existsSync(dir)) return []
  return readdirSync(dir).filter((f) => f.endsWith('.pmtiles') && statSync(path.join(dir, f)).isFile()).sort().map((name) => ({ name, size: statSync(path.join(dir, name)).size }))
}
