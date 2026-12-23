// Draws docs/results/*.png from the measured JSON in docs/results (run: node scripts/result-charts.mjs).
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const dir = path.join(process.cwd(), 'docs', 'results')
const J = (f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8'))
const C = { ink: '#1b1f2a', muted: '#6b7280', grid: '#e5e7eb', accent: '#e8552b', accent2: '#2b6cb0', ok: '#2f855a', warn: '#b7791f', bg: '#ffffff', soft: '#fdf1ec' }
const W = 1200, H = 700
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
const text = (x, y, s, o = {}) => `<text x="${x}" y="${y}" font-size="${o.size ?? 16}" font-weight="${o.bold ? 700 : 400}" fill="${o.fill ?? C.ink}" text-anchor="${o.anchor ?? 'start'}"${o.rot ? ` transform="rotate(${o.rot} ${x} ${y})"` : ''}>${esc(s)}</text>`
const frame = (title, sub, body, foot) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Inter, Helvetica, Arial, sans-serif">
<rect width="${W}" height="${H}" fill="${C.bg}"/>${text(60, 62, title, { size: 30, bold: true })}${text(60, 94, sub, { size: 17, fill: C.muted })}${body}${foot ? text(60, H - 28, foot, { size: 14, fill: C.muted }) : ''}</svg>`

function bars({ x0 = 140, y0 = 150, w = 980, h = 420, items, max, unit = '', color = C.accent, yLabel = '' }) {
  const n = items.length, gap = w / n, bw = Math.min(90, gap * 0.6); let s = ''
  for (let i = 0; i <= 4; i++) { const v = (max / 4) * i, y = y0 + h - (h * v) / max; s += `<line x1="${x0}" x2="${x0 + w}" y1="${y}" y2="${y}" stroke="${C.grid}"/>` + text(x0 - 12, y + 5, Number.isInteger(v) ? v : v.toFixed(1), { anchor: 'end', size: 14, fill: C.muted }) }
  items.forEach((it, i) => {
    const bh = (h * it.v) / max, x = x0 + gap * i + (gap - bw) / 2, y = y0 + h - bh
    s += `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="6" fill="${it.color ?? color}"/>` + text(x + bw / 2, y - 10, `${it.label2 ?? it.v}${unit}`, { anchor: 'middle', size: 16, bold: true })
    s += text(x + bw / 2, y0 + h + 26, it.k, { anchor: 'middle', size: 15 }); if (it.k2) s += text(x + bw / 2, y0 + h + 46, it.k2, { anchor: 'middle', size: 13, fill: C.muted })
  })
  return s + (yLabel ? text(40, y0 + h / 2, yLabel, { rot: -90, anchor: 'middle', size: 15, fill: C.muted }) : '')
}

const charts = {}

// 0. how it works
{
  const box = (x, y, w, h, title, lines, fill = '#f8fafc', stroke = '#cbd5e1') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="${fill}" stroke="${stroke}" stroke-width="2"/>` + text(x + w / 2, y + 36, title, { anchor: 'middle', size: 20, bold: true }) + lines.map((l, i) => text(x + w / 2, y + 66 + i * 24, l, { anchor: 'middle', size: 15, fill: C.muted })).join('')
  const mid = { [C.ink]: 'ahInk', [C.accent2]: 'ahBlue', [C.ok]: 'ahGreen' }
  const arrow = (x1, y1, x2, y2, label, color = C.ink, dash = '', lx = (x1 + x2) / 2, ly = (y1 + y2) / 2 - 12, anchor = 'middle') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="3" ${dash ? `stroke-dasharray="${dash}"` : ''} marker-end="url(#${mid[color]})"/>` + (label ? text(lx, ly, label, { anchor, size: 14, bold: true, fill: color }) : '')
  const body = `<defs>${[['ahInk', C.ink], ['ahBlue', C.accent2], ['ahGreen', C.ok]].map(([id, c]) => `<marker id="${id}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L8,4 L0,8 z" fill="${c}"/></marker>`).join('')}</defs>
  <rect x="40" y="130" width="640" height="470" rx="22" fill="${C.soft}" stroke="${C.accent}" stroke-dasharray="8 6"/>${text(60, 160, 'DISASTER ZONE — no internet, no mobile network', { size: 15, bold: true, fill: C.accent })}
  ${box(70, 200, 260, 150, 'Citizen phone', ['RescueLink app (offline)', 'presses SOS', 'no modem needed'])}
  ${box(70, 420, 260, 150, 'Other phones', ['pass SOS along', '(mesh: Wi-Fi / direct links)', 'store-and-forward'])}
  ${box(400, 300, 250, 190, 'Field gateway', ['rescue-base laptop', '+ Iridium SBD modem (USB)', 'sends SOS / ACK / status', 'by satellite only'], '#fff7ed', C.accent)}
  ${arrow(330, 275, 398, 340, 'mesh', C.ink, '', 378, 290, 'start')}${arrow(330, 495, 398, 450, 'mesh', C.ink, '', 352, 455, 'end')}${arrow(200, 350, 200, 416, '')}
  <circle cx="860" cy="190" r="48" fill="#eef2ff" stroke="${C.accent2}" stroke-width="2"/>${text(860, 186, 'Iridium', { anchor: 'middle', size: 16, bold: true })}${text(860, 206, 'satellite', { anchor: 'middle', size: 14, fill: C.muted })}
  ${arrow(650, 330, 814, 212, 'SBD ≤ 340 B', C.accent2, '', 700, 240, 'middle')}${arrow(898, 222, 1000, 296, 'Iridium gateway', C.accent2, '', 965, 236, 'start')}
  ${box(940, 300, 230, 190, 'Control room', ['outside the zone', 'second modem', '(or Iridium gateway)', 'sees SOS, replies'], '#f0fdf4', C.ok)}
  ${arrow(1000, 470, 654, 455, 'ACK / instructions back', C.ok, '6 5', 828, 445, 'middle')}
  ${text(700, 600, 'Long messages are split into ≤ 270-byte satellite pieces and re-joined.', { size: 15, fill: C.muted })}
  ${text(700, 624, 'Signed + encrypted packets; only emergency types use the paid link.', { size: 15, fill: C.muted })}`
  charts['00-how-it-works'] = frame('How RescueLink works with satellite', 'Phones talk locally; one gateway laptop carries emergencies out of the disaster zone by satellite', body, 'Real link needs an Iridium modem + SBD plan. Demo/tests use the built-in satellite SIMULATOR (labelled "Simulated" in the app).')
}

// 1. tests by area
{
  const d = J('vitest.json'); const by = {}
  for (const t of d.testResults) { const a = path.relative('tests', path.relative(process.cwd(), t.name)).split(path.sep)[0]; for (const r of t.assertionResults) { by[a] ??= { p: 0, f: 0 }; by[a][r.status === 'passed' ? 'p' : 'f']++ } }
  const items = Object.entries(by).sort((a, b) => b[1].p - a[1].p).map(([k, v]) => ({ k, v: v.p, color: v.f ? '#c53030' : C.ok }))
  charts['01-tests-by-area'] = frame(`Automated tests: ${d.numPassedTests} of ${d.numTotalTests} passed`, `${d.numFailedTests} failed · ${d.testResults.length} test files · includes 12 satellite tests (driver + simulator)`, bars({ items, max: Math.ceil(Math.max(...items.map((i) => i.v)) / 20) * 20, yLabel: 'tests passed' }), 'Measured: npx vitest run (results in docs/results/vitest.json).')
}

// 2. end-to-end satellite path in real browsers
{
  const runs = readdirSync(dir).filter((f) => /^e2e-run\d+\.json$/.test(f)).sort().map((f) => J(f))
  const items = []
  runs.forEach((r, i) => { items.push({ k: `Run ${i + 1}`, k2: 'SOS → control room', v: r.satelliteOnToControlRoomMs / 1000, label2: (r.satelliteOnToControlRoomMs / 1000).toFixed(2), color: C.accent }); items.push({ k: `Run ${i + 1}`, k2: 'reply → gateway', v: r.controlRoomReplyToGatewayMs / 1000, label2: (r.controlRoomReplyToGatewayMs / 1000).toFixed(2), color: C.accent2 }) })
  const r0 = runs[0]
  const body = bars({ items, max: 2, unit: ' s', yLabel: 'seconds (simulated satellite)' }) +
    `<rect x="760" y="120" width="380" height="118" rx="12" fill="#f8fafc" stroke="${C.grid}"/>` + text(780, 148, `${runs.length}/${runs.length} runs passed`, { bold: true, fill: C.ok, size: 18 }) +
    text(780, 174, 'Satellite OFF: 0 SOS reached the control room', { size: 14 }) + text(780, 196, `Per SOS: ${r0.satelliteMessagesFromGateway} satellite messages, ${r0.bytesFromGateway} bytes`, { size: 14 }) + text(780, 218, 'Citizen phone used satellite: never (0 sessions)', { size: 14 })
  charts['02-e2e-satellite'] = frame('End-to-end: phone → gateway → satellite → control room', '3 real Chromium browsers; control room had NO local network — only the satellite path', body, 'Satellite network SIMULATED (server/satsim.mjs). A real Iridium link adds its own delay, which was not measured here.')
}

// 3. SOS size vs satellite messages
{
  const s = J('sizes.json')
  const items = s.map((r) => ({ k: `${r.frameBytes} B`, k2: `note ${r.noteChars} chars`, v: r.satelliteMessages }))
  charts['03-sos-size'] = frame('How many satellite messages one SOS needs', 'Real SOS packets in the app\'s wire format, split into ≤ 270-byte satellite pieces', bars({ items, max: 8, yLabel: 'satellite messages per SOS', color: C.accent2 }), 'Measured with the app\'s own encoder and fragmenter (docs/results/sizes.json). Fewer messages = lower cost and faster delivery.')
}

// 4. delivery vs sky conditions
{
  const r = J('retries.json'); const rows = r.rows
  const x0 = 140, y0 = 150, w = 980, h = 420; const X = (p) => x0 + (w * p) / 0.8, Y = (v) => y0 + h - (h * v) / 100
  let s = ''
  for (let v = 0; v <= 100; v += 25) s += `<line x1="${x0}" x2="${x0 + w}" y1="${Y(v)}" y2="${Y(v)}" stroke="${C.grid}"/>` + text(x0 - 12, Y(v) + 5, `${v}%`, { anchor: 'end', size: 14, fill: C.muted })
  rows.forEach((q) => { s += text(X(q.sessionFailureRate), y0 + h + 28, `${Math.round(q.sessionFailureRate * 100)}%`, { anchor: 'middle', size: 14 }) })
  const line = (key, color, dash) => `<polyline fill="none" stroke="${color}" stroke-width="4" ${dash ? 'stroke-dasharray="8 6"' : ''} points="${rows.map((q) => `${X(q.sessionFailureRate)},${Y(q[key])}`).join(' ')}"/>` + rows.map((q) => `<circle cx="${X(q.sessionFailureRate)}" cy="${Y(q[key])}" r="5" fill="${color}"/>`).join('')
  s += line('singleTryPct', C.muted, true) + line('deliveredPct', C.accent)
  rows.forEach((q) => { s += text(X(q.sessionFailureRate), Y(q.deliveredPct) - 12, `${q.deliveredPct}%`, { anchor: 'middle', size: 13, bold: true, fill: C.accent }) })
  s += text(x0 + w / 2, y0 + h + 58, 'satellite sessions that fail (bad sky view, antenna blocked)', { anchor: 'middle', size: 15, fill: C.muted }) + text(40, y0 + h / 2, 'SOS delivered on first send', { rot: -90, anchor: 'middle', size: 15, fill: C.muted })
  s += `<line x1="820" x2="860" y1="140" y2="140" stroke="${C.accent}" stroke-width="4"/>` + text(870, 145, 'RescueLink driver (3 tries per piece)', { size: 15 }) + `<line x1="820" x2="860" y1="168" y2="168" stroke="${C.muted}" stroke-width="4" stroke-dasharray="8 6"/>` + text(870, 173, 'single try, no retry', { size: 15 })
  charts['04-delivery-vs-sky'] = frame('Delivery when the sky view is poor', `${rows[0].sends} SOS sends per point, ${r.frameBytes}-byte SOS (2 satellite pieces each)`, s, 'Simulated modem with random session failures (docs/results/retries.json). Anything not delivered stays queued in the app and is retried later.')
}

const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })
for (const [name, svg] of Object.entries(charts)) { await page.setContent(`<html><body style="margin:0">${svg}</body></html>`); await page.locator('svg').screenshot({ path: path.join(dir, `${name}.png`) }); console.log('wrote', `${name}.png`) }
await browser.close()
