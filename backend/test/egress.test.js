const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { isPublicAddress, parsePublicUrl, startProxy, guardedGet } = require('../lib/egress');

test('private, loopback, metadata and mapped addresses are not public', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('links to internal or odd destinations are refused before any request', () => {
  for (const url of ['file:///etc/passwd', 'ftp://example.com/a', 'http://localhost/a', 'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/',
    'http://[::1]/', 'http://[::ffff:169.254.169.254]/', 'http://metadata.google.internal/', 'http://intranet/', 'http://user:pw@example.com/',
    'https://example.com:8443/', '--exec=id', '', null]) {
    assert.throws(() => parsePublicUrl(url), { code: 'EBLOCKED' }, String(url));
  }
  assert.equal(parsePublicUrl(' https://example.com/v?x=1 ').href, 'https://example.com/v?x=1');
});

test('the proxy refuses private targets for both plain and tunnelled traffic', async () => {
  const proxy = new URL(await startProxy());
  const plain = await new Promise((resolve, reject) => http.get({ host: proxy.hostname, port: proxy.port, path: 'http://169.254.169.254/latest' }, resolve).on('error', reject));
  assert.equal(plain.statusCode, 403); plain.resume();
  for (const target of ['127.0.0.1:443', 'localhost:443', '[::1]:443', '10.0.0.1:443', '1.1.1.1:22']) {
    const status = await new Promise((resolve, reject) => {
      const r = http.request({ host: proxy.hostname, port: proxy.port, method: 'CONNECT', path: target });
      r.on('connect', (res, socket) => { socket.destroy(); resolve(res.statusCode); }); r.on('error', reject); r.end();
    });
    assert.equal(status, 403, target);
  }
});

test('a name that resolves to a private address is refused', async () => {
  const dns = require('node:dns');
  const real = dns.promises.lookup;
  dns.promises.lookup = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }];
  try { await assert.rejects(guardedGet('https://rebind.example.com/', {}), { code: 'EBLOCKED' }); } finally { dns.promises.lookup = real; }
});

test('a slow connection gets the whole time it is allowed', async (t) => {
  const before = process.env.EGRESS_TEST_HOSTS;
  process.env.EGRESS_TEST_HOSTS = '10.255.255.1:80'; // nothing answers here
  t.after(() => { process.env.EGRESS_TEST_HOSTS = before ?? ''; });
  const from = Date.now();
  const error = await guardedGet('http://10.255.255.1/', {}, { timeoutMs: 6500 }).then(() => null, (e) => e);
  if (!/timed out/.test(error?.message)) return t.skip(`this network answers at once: ${error?.message}`);
  assert.ok(Date.now() - from >= 6400, `gave up after ${Date.now() - from} ms`);
});
