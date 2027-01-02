/** Whether everything that protects shared files is working, and telling somebody when it is not. */
import { json, log } from '../http.ts';
import { serviceOn } from '../settings.ts';
import { sharingOffered } from '../plan.ts';
import { limitsOf } from './rules.ts';
import { letters, tellStaff } from './letters.ts';

const MIN = 60_000;
type ScannerState = { ok: boolean; code: string; engine?: string; signatures?: number };
export async function rememberScanner(env: Env, state: ScannerState): Promise<void> {
  // The last good version stays visible while it is down.
  const before = await scannerState(env);
  const value = { ...state, engine: state.engine ?? before?.engine, signatures: state.signatures ?? before?.signatures };
  await env.DB.prepare(`INSERT INTO share_state (key, value, updated_at) VALUES ('scanner', ?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?1, updated_at = ?2`).bind(JSON.stringify(value), Date.now()).run();
}
export async function scannerState(env: Env): Promise<(ScannerState & { at: number }) | null> {
  const row = await env.DB.prepare(`SELECT value, updated_at FROM share_state WHERE key = 'scanner'`).first<{ value: string; updated_at: number }>();
  return row ? { ...JSON.parse(row.value) as ScannerState, at: row.updated_at } : null;
}
/** What senders are told about the malware check. "asleep" is normal: the scanner only runs while there is something to check. */
export async function checkStatus(env: Env): Promise<'working' | 'asleep' | 'down'> {
  const s = await scannerState(env);
  if (!s) return 'asleep';
  if (!s.ok) return 'down';
  return Date.now() - s.at < 30 * MIN ? 'working' : 'asleep';
}

/** Each with the number of things that are wrong; 0 means all is well. */
async function readings(env: Env, now: number): Promise<Record<string, { count: number; say: string }>> {
  const n = async (sql: string, ...values: unknown[]) => (await env.DB.prepare(sql).bind(...values).first<{ n: number }>())?.n ?? 0;
  const s = await scannerState(env);
  const hour = now - 60 * MIN;
  const waiting = await n(`SELECT COUNT(*) AS n FROM share_tasks WHERE kind = 'scan' AND state IN ('queued', 'running') AND created_at < ?1 AND updated_at < ?2`, now - 30 * MIN, now);
  const limits = limitsOf(env);
  return {
    scanner: { count: s && !s.ok && waiting + await n(`SELECT COUNT(*) AS n FROM share_tasks WHERE kind = 'scan' AND state = 'queued' AND error != ''`) ? 1 : 0, say: 'The malware scanner is not working. New files wait and are not shared.' },
    signatures: { count: s?.signatures && s.ok === false && s.code === 'old_signatures' ? 1 : 0, say: 'The malware signatures are too old, so files are not being checked or shared.' },
    backlog: { count: waiting, say: 'Files are waiting more than half an hour for their malware check.' },
    deletions: { count: await n('SELECT COUNT(*) AS n FROM share_transfers WHERE closed_at != 0 AND purged_at = 0 AND purge_at < ?1', now - 30 * MIN), say: 'Files that should have been deleted more than half an hour ago are still there. Nobody can open them.' },
    failures: { count: await n(`SELECT COUNT(*) AS n FROM security_events WHERE kind = 'task_dead' AND at > ?1`, hour), say: 'Work for file sharing failed for good: a check, an email or a notice.' },
    payments: { count: await n(`SELECT COUNT(*) AS n FROM security_events WHERE kind = 'webhook_failed' AND at > ?1`, hour), say: 'Messages from Stripe could not be read.' },
    invitations: { count: Math.floor(await n(`SELECT COUNT(*) AS n FROM security_events WHERE kind = 'invited' AND at > ?1`, hour) / Math.max(1, limits.siteMails / 4)), say: 'Unusually many invitations were sent in the last hour.' },
    downloads: { count: Math.floor(await n(`SELECT COUNT(*) AS n FROM security_events WHERE kind = 'download_started' AND at > ?1`, hour) / 2000), say: 'Unusually many downloads were started in the last hour.' },
    guesses: { count: Math.floor(await n(`SELECT COUNT(*) AS n FROM security_events WHERE kind = 'code_wrong' AND at > ?1`, hour) / 50), say: 'Unusually many wrong codes were tried in the last hour.' },
    reports: { count: await n('SELECT COUNT(*) AS n FROM abuse_cases WHERE settled_at = 0 AND due_at < ?1', now), say: 'Reports are waiting longer than they should.' },
  };
}

const REMIND_MS = 12 * 60 * MIN;
/** Every five minutes. Something wrong is mailed once, and again after half a day if it is still wrong. */
export async function sweepHealth(env: Env, now: number): Promise<void> {
  const all = await readings(env, now);
  for (const [kind, { count, say }] of Object.entries(all)) {
    if (!count) { await env.DB.prepare('DELETE FROM share_alerts WHERE kind = ?').bind(kind).run(); continue; }
    const row = await env.DB.prepare('INSERT INTO share_alerts (kind, since, count) VALUES (?1, ?2, ?3) ON CONFLICT (kind) DO UPDATE SET count = ?3 RETURNING mailed_at').bind(kind, now, count).first<{ mailed_at: number }>();
    if (row!.mailed_at > now - REMIND_MS) continue;
    log('share.alert', { kind, count });
    try {
      const url = `${env.PUBLIC_ORIGIN}/settings/reports`;
      // An urgent report nobody looked at also goes to the second person.
      await tellStaff(env, kind === 'reports' ? letters.overdue(count, url) : letters.alert(say, url), kind === 'reports');
      await env.DB.prepare('UPDATE share_alerts SET mailed_at = ?2 WHERE kind = ?1').bind(kind, now).run();
    } catch { log('share.alert_failed', { kind }); }
  }
}

/** For the administrator. */
export async function healthView(env: Env): Promise<Response> {
  const now = Date.now();
  const [all, scanner, { results: alerts }, tasks, used, limits] = await Promise.all([
    readings(env, now), scannerState(env), env.DB.prepare('SELECT kind, since, count FROM share_alerts').all(),
    env.DB.prepare(`SELECT kind, state, COUNT(*) AS n FROM share_tasks WHERE state != 'done' GROUP BY kind, state`).all(),
    env.DB.prepare(`SELECT COALESCE(SUM(bytes), 0) AS n FROM share_usage WHERE who = 'everyone' AND period = ?`).bind(new Date(now).toISOString().slice(0, 10)).first<{ n: number }>(),
    limitsOf(env),
  ]);
  return json({
    offered: sharingOffered(env), on: serviceOn(env, 'SHARING'), now, scanner,
    checks: Object.entries(all).map(([kind, { count, say }]) => ({ kind, count, say })), alerts, tasks: tasks.results,
    today: { bytes: used!.n, limit: limits.siteDayBytes }, fileBytes: limits.fileBytes, staleMs: limits.staleMs,
  });
}
