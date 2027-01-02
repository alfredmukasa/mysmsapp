/**
 * The keeper of one malware scanner: a container of its own with ClamAV (scanner/), apart from the one that converts
 * files. It hands over one file at a time and asks how it went; the scanner never calls anybody. The container has no
 * internet access. The one thing it can reach is SignatureGate below, for the daily malware signatures.
 */
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { log } from '../http.ts';
import { withSettings } from '../settings.ts';
import { rememberScanner } from './health.ts';
import { limitsOf } from './rules.ts';
import { settleScan, type Started, type Work } from './scan.ts';
import { extend, wakeLongest } from './tasks.ts';

const PORT = 8080;
const IDLE_MS = 10 * 60_000;
/** Loading the signatures takes a while. */
const START_MS = 4 * 60_000;
const TICK_MS = 1500;
/** Longer than the scanner gives itself, which answers "timeout" by then. */
const LONGEST_MS = 20 * 60_000;

type Running = { work: Work; since: number; misses: number };

export class Scanner extends DurableObject<Env> {
  private starting: Promise<void> | null = null;
  private handing = false;

  /** Only on a developer's machine: the same service as a plain process. Empty everywhere else (cloudflare.config.ts). */
  private get local(): string { return this.env.ENVIRONMENT === 'local' ? this.env.LOCAL_SCANNER : ''; }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (ctx.container?.running) ctx.blockConcurrencyWhile(async () => { try { await ctx.container!.setInactivityTimeout(IDLE_MS); this.watch(); } catch { /* it just stopped */ } });
  }

  async scan(work: Work): Promise<Started> {
    if (this.handing || await this.ctx.storage.get<Running>('now')) return 'busy';
    if (!this.local && !this.ctx.container) return this.down('not_deployed');
    this.handing = true;
    const alive = setInterval(() => { void extend(this.env, work.task, work.attempt); }, 30_000);
    try {
      try { await this.ensure(); } catch { return await this.down('not_ready'); }
      const ready = await this.ask('/readyz');
      const state = ready.ok ? await ready.json<{ signatures: number; engine: string }>() : null;
      if (!state) { await ready.body?.cancel(); return await this.down('not_ready'); }
      const fresh = Date.now() - state.signatures < limitsOf(await withSettings(this.env)).staleMs;
      await rememberScanner(this.env, { ok: fresh, code: fresh ? '' : 'old_signatures', engine: state.engine, signatures: state.signatures });
      if (!fresh) return { down: 'old_signatures' };

      const object = await this.env[work.bucket].get(work.key, { onlyIf: { etagMatches: work.etag } });
      if (!object || !('body' in object) || object.size !== work.size || (work.version && object.version !== work.version)) return 'gone';
      const given = await this.ask(`/scans/${work.scan}?${new URLSearchParams({ object: work.object, size: String(work.size), ext: work.ext })}`, { method: 'POST', body: object.body.pipeThrough(new FixedLengthStream(work.size)), headers: { 'content-type': 'application/octet-stream' } });
      await given.body?.cancel();
      if (given.status === 503) return 'busy';
      if (!given.ok) return { down: 'refused' };
      await this.ctx.storage.put<Running>('now', { work, since: Date.now(), misses: 0 });
      await this.ctx.storage.setAlarm(Date.now() + 300);
      return 'started';
    } catch { return { down: 'lost' }; } finally { clearInterval(alive); this.handing = false; }
  }

  /** While a file is checked: ask how it is going, and pass the result on. */
  async alarm(): Promise<void> {
    const now = await this.ctx.storage.get<Running>('now');
    if (!now) return;
    const { work } = now;
    const over = async (report: unknown) => {
      await settleScan(await withSettings(this.env), work, report); // if this throws, the alarm is run again
      await this.ctx.storage.delete('now');
      try { const r = await this.ask(`/scans/${work.scan}`, { method: 'DELETE' }); await r.body?.cancel(); } catch { /* it forgets by itself */ }
      try { await wakeLongest(this.env, 'scan', 'busy'); } catch { /* its own pause ends soon */ }
    };
    const failed = (reason: string) => over({ scan: work.scan, object: work.object, bytes: 0, sha256: '', verdict: 'failed', reason, engine: '', signatures: 0, ms: Date.now() - now.since });
    let state: { done: boolean; report?: unknown } | null = null;
    let gone = !this.local && !this.ctx.container?.running;
    if (!gone) {
      try {
        const r = await this.ask(`/scans/${work.scan}`);
        if (r.ok) state = await r.json(); else { gone = r.status === 404; await r.body?.cancel(); }
      } catch { /* counted below */ }
    }
    if (state?.done) return over(state.report);
    if (gone || now.misses >= 10) return failed('scanner_lost');
    if (Date.now() - now.since > LONGEST_MS) { await this.ctx.container?.destroy(); return failed('too_long'); }
    if (!(await extend(this.env, work.task, work.attempt))) { // somebody else has it now
      await this.ctx.storage.delete('now');
      try { const r = await this.ask(`/scans/${work.scan}`, { method: 'DELETE' }); await r.body?.cancel(); } catch { /* it forgets by itself */ }
      return undefined;
    }
    await this.ctx.storage.put<Running>('now', { ...now, misses: state ? 0 : now.misses + 1 });
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    return undefined;
  }

  private async down(code: string): Promise<Started> { await rememberScanner(this.env, { ok: false, code }); return { down: code }; }

  private async ask(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('x-internal-token', await this.token());
    if (this.local) return fetch(`${this.local}${path}`, { ...init, headers, redirect: 'manual' });
    return this.ctx.container!.getTcpPort(PORT).fetch(`http://scanner${path}`, { ...init, headers, redirect: 'manual' });
  }

  private async token(): Promise<string> {
    if (this.local) return this.env.LOCAL_SCANNER_TOKEN;
    let token = await this.ctx.storage.get<string>('token');
    if (!token) { token = crypto.randomUUID() + crypto.randomUUID(); await this.ctx.storage.put('token', token); }
    return token;
  }

  private ensure(): Promise<void> {
    this.starting ??= this.start().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async start(): Promise<void> {
    const container = this.ctx.container;
    if (!this.local && container && !container.running) {
      const began = Date.now();
      const gate = this.ctx.exports.SignatureGate({});
      await container.interceptAllOutboundHttp(gate);
      await container.interceptOutboundHttps('*', gate);
      container.start({ image: container.images.scanner, instance: this.env.SCANNER_SIZE as 'standard-2', enableInternet: false, env: { INTERNAL_TOKEN: await this.token(), MAX_FILE_BYTES: String(limitsOf(this.env).fileBytes) } });
      await container.setInactivityTimeout(IDLE_MS);
      this.watch();
      log('scanner.starting', { ms: Date.now() - began });
    }
    for (const end = Date.now() + (this.local ? 10_000 : START_MS); ;) {
      try { const r = await this.ask('/readyz', { signal: AbortSignal.timeout(5000) }); await r.body?.cancel(); if (r.ok) return; } catch { /* still starting */ }
      if (Date.now() > end || (!this.local && !container?.running)) { log('scanner.start_failed'); if (container?.running) await container.destroy(); throw new Error('not ready'); }
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  private watch(): void { this.ctx.container!.monitor().then(() => log('scanner.stopped'), () => log('scanner.crashed')); }
}

const MIRROR = 'database.clamav.net';
const SIGNATURES = /^\/((?:main|daily|bytecode)\.cvd(?:\.sign)?|(?:main|daily|bytecode)-\d{1,6}\.cvd\.sign)$/;
const KEPT_MS = 3 * 60 * 60_000;
/**
 * The scanner's only way out, and it leads to one place: ClamAV's own signature files. They are kept in our storage
 * for a few hours, because ClamAV blocks whoever fetches them again at every start. They are signed by ClamAV, and
 * the scanner checks that signature itself.
 */
export class SignatureGate extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const name = SIGNATURES.exec(url.pathname)?.[1];
    if (url.hostname !== MIRROR || !['GET', 'HEAD'].includes(request.method)) { log('scanner.blocked_request'); return new Response('Blocked', { status: 403 }); }
    if (!name) return new Response('Not found', { status: 404 });
    const key = `clamav/${name}`;
    let kept = await this.env.FILES.head(key);
    if (!kept || Date.now() - kept.uploaded.getTime() > KEPT_MS) {
      // ClamAV answers only its own updater, which is what is asking here.
      const fresh = await fetch(`https://${MIRROR}/${name}`, { headers: { 'user-agent': request.headers.get('user-agent') ?? '' } });
      const size = Number(fresh.headers.get('content-length'));
      if (fresh.ok && fresh.body && size > 0) {
        kept = await this.env.FILES.put(key, fresh.body.pipeThrough(new FixedLengthStream(size)), { customMetadata: { modified: fresh.headers.get('last-modified') ?? '' } });
      } else {
        await fresh.body?.cancel();
        log('scanner.signatures_unavailable', { status: fresh.status });
        if (!kept) return new Response(null, { status: fresh.status === 404 ? 404 : 502 }); // an older copy is still better; its age is checked elsewhere
      }
    }
    if (!kept) return new Response(null, { status: 502 });
    const modified = kept.customMetadata?.modified ?? '';
    const headers = new Headers({ 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', ...(modified ? { 'last-modified': modified } : {}) });
    const since = Date.parse(request.headers.get('if-modified-since') ?? '');
    if (modified && since >= Date.parse(modified)) return new Response(null, { status: 304, headers });
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') ?? '');
    const from = range ? Number(range[1]) : 0;
    const to = range ? Math.min(Number(range[2]), kept.size - 1) : kept.size - 1;
    headers.set('content-length', String(to - from + 1));
    if (range) headers.set('content-range', `bytes ${from}-${to}/${kept.size}`);
    if (request.method === 'HEAD') return new Response(null, { headers });
    const object = await this.env.FILES.get(key, range ? { range: { offset: from, length: to - from + 1 } } : {});
    return object ? new Response(object.body, { status: range ? 206 : 200, headers }) : new Response(null, { status: 502 });
  }
}
