/** What happened, for the sender's activity list and for finding out what went wrong. Ids and codes only. */
export type Role = 'sender' | 'recipient' | 'visitor' | 'staff' | 'system';
export type Kind =
  | 'created' | 'uploaded' | 'upload_refused' | 'scan_started' | 'scan_clean' | 'scan_detected' | 'scan_declined' | 'scan_failed' | 'scan_ignored' | 'released'
  | 'invited' | 'invite_failed' | 'refused' | 'opened' | 'code_sent' | 'code_wrong' | 'staff_code_wrong' | 'code_locked' | 'verified'
  | 'download_started' | 'download_done' | 'download_stopped' | 'download_denied' | 'person_removed' | 'person_added'
  | 'closed' | 'purged' | 'stray_removed' | 'held' | 'hold_ended' | 'case_opened' | 'case_action' | 'task_dead' | 'webhook_failed' | 'prefs' | 'address_proven';

/** As a statement, to go into the same step as the change it is about. */
export const event = (env: Env, kind: Kind, role: Role, subject = '', actor = '', code = '') =>
  env.DB.prepare('INSERT INTO security_events (id, at, kind, role, actor, subject, code) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(crypto.randomUUID(), Date.now(), kind, role, actor, subject, code.slice(0, 60));
/** The same, but only when `condition` holds at that moment. Its values follow ?7. */
export const eventIf = (env: Env, condition: string, values: unknown[], kind: Kind, role: Role, subject = '', actor = '', code = '') =>
  env.DB.prepare(`INSERT INTO security_events (id, at, kind, role, actor, subject, code) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE ${condition}`)
    .bind(crypto.randomUUID(), Date.now(), kind, role, actor, subject, code.slice(0, 60), ...values);
/** On its own. Never stops what it reports on. */
export const note = async (env: Env, ...what: [Kind, Role, string?, string?, string?]) => { try { await event(env, ...what).run(); } catch { /* the work itself counts */ } };
