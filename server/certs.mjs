// Local certificate authority for the Wi-Fi relay. Everything is generated on this machine with openssl; nothing is downloaded.
//   RescueLink-Root-CA.pem  - install this once on each phone (public)
//   RescueLink-Root-CA.key  - signs server certificates. Private: never served, never shared.
//   cert.pem / key.pem      - the relay's server certificate, with SANs for localhost, <host>.local and the LAN IPs
// The CA is name-constrained to local names and private addresses, so even a stolen CA key cannot impersonate a public website.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { X509Certificate } from 'node:crypto'
import { networkInterfaces, hostname } from 'node:os'
import path from 'node:path'

export const CA_FILE = 'RescueLink-Root-CA.pem'
const CA_KEY = 'RescueLink-Root-CA.key'
const PRIVATE_NETS = [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['100.64.0.0', 10]]
const toInt = (ip) => ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0
const maskOf = (bits) => (bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0)
const dotted = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.')
export const isPrivateIPv4 = (ip) => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && PRIVATE_NETS.some(([net, bits]) => ((toInt(ip) & maskOf(bits)) >>> 0) === ((toInt(net) & maskOf(bits)) >>> 0))
export const lanAddresses = () => Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)
export const localName = (h = hostname()) => (h.replace(/\.local$/i, '').replace(/[^A-Za-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'rescuelink') + '.local'

const ssl = (args) => execFileSync('openssl', args, { stdio: ['ignore', 'ignore', 'pipe'] })
const expiresWithin = (file, days) => { try { return Date.parse(new X509Certificate(readFileSync(file)).validTo) - Date.now() < days * 86400_000 } catch { return true } }

/** Creates (once) the root CA and (whenever the addresses change or it nears expiry) the server certificate. */
export function ensureCerts(dir, { ips = lanAddresses(), name = localName() } = {}) {
  mkdirSync(dir, { recursive: true })
  const at = (f) => path.join(dir, f)
  const ca = at(CA_FILE), caKey = at(CA_KEY), key = at('key.pem'), cert = at('cert.pem'), namesFile = at('names.txt')
  const usable = ips.filter(isPrivateIPv4), skipped = ips.filter((i) => !isPrivateIPv4(i))
  const names = ['DNS:localhost', `DNS:${name}`, 'IP:127.0.0.1', ...usable.map((i) => 'IP:' + i)].join(',')
  let newCa = false
  if (!existsSync(ca) || !existsSync(caKey) || expiresWithin(ca, 30)) {
    const conf = at('ca.cnf')
    const nets = PRIVATE_NETS.map(([n, bits]) => `permitted;IP:${n}/${dotted(maskOf(bits))}`)
    writeFileSync(conf, [
      '[req]', 'distinguished_name=dn', 'x509_extensions=v3', 'prompt=no', '[dn]', `CN=RescueLink Local Root CA (${name})`, 'O=RescueLink (this computer only)',
      '[v3]', 'basicConstraints=critical,CA:TRUE,pathlen:0', 'keyUsage=critical,keyCertSign,cRLSign', 'subjectKeyIdentifier=hash',
      `nameConstraints=critical,${['permitted;DNS:localhost', 'permitted;DNS:local', ...nets].join(',')}`, '',
    ].join('\n'))
    ssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650', '-keyout', caKey, '-out', ca, '-config', conf])
    chmodSync(caKey, 0o600); unlinkSync(conf); newCa = true
  }
  if (newCa || !existsSync(cert) || !existsSync(key) || !existsSync(namesFile) || readFileSync(namesFile, 'utf8') !== names || expiresWithin(cert, 14)) {
    const conf = at('server.cnf'), csr = at('server.csr')
    writeFileSync(conf, [
      '[req]', 'distinguished_name=dn', 'prompt=no', '[dn]', 'CN=RescueLink relay',
      '[v3]', 'basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature,keyEncipherment', 'extendedKeyUsage=serverAuth',
      'subjectKeyIdentifier=hash', 'authorityKeyIdentifier=keyid', `subjectAltName=${names}`, '',
    ].join('\n'))
    ssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-keyout', key, '-out', csr, '-config', conf])
    // 397 days: within every mobile browser's limit for locally trusted certificates
    ssl(['x509', '-req', '-sha256', '-days', '397', '-in', csr, '-CA', ca, '-CAkey', caKey, '-set_serial', '0x' + Date.now().toString(16), '-extfile', conf, '-extensions', 'v3', '-out', cert])
    chmodSync(key, 0o600); writeFileSync(namesFile, names); unlinkSync(conf); unlinkSync(csr)
  }
  const caPem = readFileSync(ca)
  const x = new X509Certificate(caPem)
  return { key: readFileSync(key), cert: readFileSync(cert), caPem, caDer: x.raw, caFingerprint: x.fingerprint256, names, skipped, localName: name, ips: usable }
}
