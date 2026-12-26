/**
 * Outbound network guard for remote media.
 *
 * Two modes:
 *  - guard    (default, plain local development): every fetch and every subprocess goes
 *             through an in-process proxy that resolves DNS itself, refuses private,
 *             loopback, link-local and metadata addresses, and connects to the exact
 *             address it checked (so DNS rebinding and redirects cannot get past it).
 *  - platform (Cloudflare Containers): the container has no direct internet. Every
 *             HTTP/HTTPS connection is intercepted by the Worker's EgressGuard, which
 *             applies the same rules. Names resolve to placeholder addresses inside the
 *             container, so address checks here would be meaningless.
 */
const http = require('http');
const https = require('https');
const net = require('net');
const dns = require('dns');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');

const MODE = process.env.EGRESS_MODE === 'platform' ? 'platform' : 'guard';
const PLATFORM_CA = '/etc/cloudflare/certs/cloudflare-containers-ca.crt';
const ALLOWED_PORTS = new Set([80, 443]);

class BlockedError extends Error {
  constructor(message = 'That address is not allowed.') { super(message); this.status = 400; this.code = 'EBLOCKED'; }
}

/* host:port pairs that tests may reach on loopback. Ignored in production. */
const testHosts = () => new Set(
  process.env.NODE_ENV === 'production' ? [] : String(process.env.EGRESS_TEST_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean),
);

const blocked = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv4'));
// Only global unicast (2000::/3) is reachable; these are carve-outs inside it.
[['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]].forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv6'));
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

function isPublicAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) return globalV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
  return false;
}

const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa|in-addr\.arpa|ip6\.arpa)$/i;

/** Validate a user-supplied link before anything touches the network. */
function parsePublicUrl(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { throw new BlockedError('Paste a valid video link.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedError('Only http and https links are supported.');
  if (url.username || url.password) throw new BlockedError('Links with embedded credentials are not supported.');
  if (url.href.length > 4096) throw new BlockedError('That link is too long.');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  if (testHosts().has(`${host}:${port}`)) return url;
  if (!ALLOWED_PORTS.has(port)) throw new BlockedError('Links with custom ports are not supported.');
  if (net.isIP(host) ? !isPublicAddress(host) : (BLOCKED_NAMES.test(host) || !host.includes('.'))) throw new BlockedError();
  return url;
}

/** Resolve once, check every answer, and return the address to connect to. */
async function resolvePublic(host, port) {
  const name = host.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (testHosts().has(`${name}:${port}`)) return net.isIP(name) ? name : '127.0.0.1';
  if (!ALLOWED_PORTS.has(port)) throw new BlockedError();
  if (net.isIP(name)) { if (!isPublicAddress(name)) throw new BlockedError(); return name; }
  if (BLOCKED_NAMES.test(name)) throw new BlockedError();
  const answers = await dns.promises.lookup(name, { all: true });
  if (!answers.length || answers.some((a) => !isPublicAddress(a.address))) throw new BlockedError();
  return answers[0].address;
}

/* ---- in-process proxy used by yt-dlp (guard mode) ---- */
let proxyPromise = null;
function startProxy() {
  if (proxyPromise) return proxyPromise;
  proxyPromise = new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      let target;
      try {
        target = new URL(req.url);
        if (target.protocol !== 'http:') throw new BlockedError();
        const port = Number(target.port) || 80;
        const address = await resolvePublic(target.hostname, port);
        const headers = { ...req.headers, host: target.host };
        delete headers['proxy-connection'];
        const up = http.request({ host: address, port, method: req.method, path: target.pathname + target.search, headers }, (r) => {
          res.writeHead(r.statusCode, r.headers); r.pipe(res);
        });
        up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
        res.on('close', () => up.destroy());
        req.pipe(up);
      } catch (e) {
        res.writeHead(e instanceof BlockedError ? 403 : 502); res.end();
      }
    });
    server.on('connect', async (req, client, head) => {
      client.on('error', () => {});
      try {
        const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url || '');
        if (!m) throw new BlockedError();
        const address = await resolvePublic(m[1], Number(m[2]));
        const up = net.connect(Number(m[2]), address, () => {
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length) up.write(head);
          up.pipe(client); client.pipe(up);
        });
        up.on('error', () => client.destroy());
        client.on('close', () => up.destroy());
      } catch (e) {
        client.end(`HTTP/1.1 ${e instanceof BlockedError ? '403 Forbidden' : '502 Bad Gateway'}\r\n\r\n`);
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { server.unref(); resolve(`http://127.0.0.1:${server.address().port}`); });
  });
  return proxyPromise;
}

/* ---- trust store for the platform's intercepting certificate ---- */
let caFile;
function platformCaFile() {
  if (caFile !== undefined) return caFile;
  caFile = null;
  try {
    const extra = fs.readFileSync(PLATFORM_CA, 'utf8');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-')), 'bundle.pem');
    fs.writeFileSync(file, `${tls.rootCertificates.join('\n')}\n${extra}\n`);
    caFile = file;
  } catch { /* not running behind the intercept */ }
  return caFile;
}

/** Extra yt-dlp arguments and environment that force its traffic through the guard. */
async function ytdlpNetwork() {
  if (MODE === 'platform') {
    const ca = platformCaFile();
    return { args: ['--compat-options', 'no-certifi', '--proxy', ''], env: ca ? { SSL_CERT_FILE: ca } : {} };
  }
  const proxy = await startProxy();
  return { args: ['--proxy', proxy], env: { http_proxy: proxy, https_proxy: proxy, HTTP_PROXY: proxy, HTTPS_PROXY: proxy } };
}

/** GET with redirects followed by hand, so every hop is checked again. */
async function guardedGet(rawUrl, headers, { signal, hops = 5, timeoutMs = 30000 } = {}) {
  const url = parsePublicUrl(rawUrl);
  const secure = url.protocol === 'https:';
  const port = Number(url.port) || (secure ? 443 : 80);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const address = MODE === 'platform' ? host : await resolvePublic(host, port);
  const ca = MODE === 'platform' && secure && platformCaFile() ? fs.readFileSync(platformCaFile()) : undefined;
  const response = await new Promise((resolve, reject) => {
    const req = (secure ? https : http).request({
      host: address, port, path: url.pathname + url.search, method: 'GET', signal, ca,
      timeout: timeoutMs, // set here, not later: Node's own pool gives up on connecting after 5 seconds
      servername: secure && !net.isIP(host) ? host : undefined,
      headers: { ...headers, host: url.host },
    }, resolve);
    req.on('timeout', () => req.destroy(new Error('The video source timed out.')));
    req.on('error', reject);
    req.end();
  });
  if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
    response.resume();
    if (hops <= 0) throw new Error('Too many redirects.');
    return guardedGet(new URL(response.headers.location, url).href, headers, { signal, hops: hops - 1, timeoutMs });
  }
  return response;
}

module.exports = { MODE, BlockedError, isPublicAddress, parsePublicUrl, resolvePublic, startProxy, ytdlpNetwork, guardedGet };
