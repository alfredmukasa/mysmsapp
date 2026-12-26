import { describe, expect, it } from 'vitest';
import { headersFile, PAGE_HEADERS } from '../src/headers.ts';
import { network } from '../src/http.ts';
import { setup } from './helpers.ts';

describe('protective headers', () => {
  it('are on every Worker reply, good or bad, and never let data run as a page', async () => {
    const { call } = setup();
    for (const path of ['/api/config', '/api/health', '/api/nope', '/api/jobs', '/api/auth/login', '/s/abc']) {
      const r = await call(path, { user: null });
      expect(r.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(r.headers.get('x-frame-options'), path).toBe('DENY');
      expect(r.headers.get('strict-transport-security'), path).toContain('max-age=');
      const policy = r.headers.get('content-security-policy') ?? '';
      expect(policy, path).toContain("default-src 'none'");
      expect(policy, path).toContain("frame-ancestors 'none'");
      expect(policy, path).not.toContain('script-src');
    }
  });

  it('keep the site to its own scripts and connections', () => {
    const policy = PAGE_HEADERS['Content-Security-Policy'];
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval';");
    expect(policy).toContain("connect-src 'self' blob: data: https://www.googleapis.com;");
    expect(policy).not.toMatch(/'unsafe-eval'|\*/);
    // Cloudflare ignores lines over 2000 characters.
    for (const line of headersFile().split('\n')) expect(line.length).toBeLessThan(2000);
  });
});

describe('network', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'], ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:200::1', '20010db8000102/56'], ['2001:DB8:1:2ff:1:2:3:4', '20010db8000102/56'], ['2001:db8:1:300::1', '20010db8000103/56'],
    ['::1', '00000000000000/56'], ['', 'unknown'],
  ])('%s counts as %s', (ip, expected) => expect(network(ip)).toBe(expected));
});
