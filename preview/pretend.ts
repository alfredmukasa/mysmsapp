/** A pretend server for the design preview. The storage and Max numbers are proposals, waiting for approval. */
const MB = 1024 ** 2; const GB = 1024 ** 3; const HOUR = 3_600_000;
export type View = 'free' | 'monthly' | 'max' | 'owing';
export const VIEWS: Array<[View, string]> = [['free', 'Free'], ['monthly', 'Monthly'], ['max', 'Max'], ['owing', 'Payment failed']];

export const TIERS = {
  free: { cents: 0, storageBytes: 50 * MB, keepHours: 24, fileBytes: 25 * MB, convertBytes: 25 * MB },
  monthly: { cents: 600, storageBytes: 3 * GB, keepHours: 7 * 24, fileBytes: GB, convertBytes: 100 * MB },
  max: { cents: 1500, storageBytes: 15 * GB, keepHours: 30 * 24, fileBytes: GB, convertBytes: GB },
};
const KINDS = { free: [9.5, 3.2, 6.1, 0, 0.2], monthly: [210, 64, 388, 742, 3], max: [1240, 310, 2150, 4380, 12] } as const;
const COUNTS = { free: [2, 1, 3, 0, 1], monthly: [14, 6, 41, 5, 5], max: [62, 23, 188, 17, 17] } as const;
const IDS = ['pdf', 'document', 'image', 'media', 'text'];

const build = (view: View) => {
  const tier = view === 'owing' ? 'monthly' : view;
  const kinds = IDS.map((id, i) => ({ id, bytes: KINDS[tier][i] * MB, files: COUNTS[tier][i] }));
  const sum = (ids: number[]) => ({ bytes: ids.reduce((n, i) => n + kinds[i].bytes, 0), files: ids.reduce((n, i) => n + kinds[i].files, 0) });
  const free = tier === 'free';
  return {
    email: 'sam.carter@example.com', name: 'Sam Carter', password: view !== 'max', paid: !free, freeLeft: free, free: { bytes: 25 * MB, seconds: 300 },
    plan: { active: !free && view !== 'owing', status: free ? 'none' : view === 'owing' ? 'past_due' : 'active', renews: free || view === 'owing' ? null : Date.now() + 19 * 24 * HOUR, ending: false, onSale: true },
    tier, image: null, since: Date.now() - 92 * 24 * HOUR,
    storage: {
      ...{ used: sum([0, 1, 2, 3, 4]).bytes, limit: TIERS[tier].storageBytes, keepHours: TIERS[tier].keepHours }, kinds,
      folders: [
        { id: 'documents', name: 'Documents', ...sum([0, 1]), nextDelete: Date.now() + 5 * HOUR },
        { id: 'images', name: 'Images', ...sum([2]), nextDelete: Date.now() + 9 * HOUR },
        { id: 'recordings', name: 'Recordings', ...sum([3]), nextDelete: Date.now() + 14 * HOUR },
        { id: 'transcripts', name: 'Transcripts', ...sum([4]), nextDelete: Date.now() + 20 * HOUR },
      ].filter((f) => f.files),
    },
    today: { convert: { used: free ? 0 : 12, limit: 100 }, transcribe: { used: free ? 0 : 3, limit: 20 }, links: { used: free ? 2 : 8, limit: free ? 5 : 200 } },
    saving: { to: 'app', drive: { email: null as string | null } },
  };
};
export const state = { account: build('free'), reset(view: View) { this.account = build(view); } };

export async function pretend(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input).replace(/^.*\/api/, '');
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
  const a = state.account;
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  await new Promise((r) => { setTimeout(r, 150); });
  if (path.startsWith('/account/files?')) return reply({ files: [{ id: '1', name: 'Quarterly report.pdf', size: 6.2 * MB, deletesAt: Date.now() + 5 * HOUR }, { id: '2', name: 'Invoice 1042.pdf', size: 3.3 * MB, deletesAt: Date.now() + 20 * HOUR }] });
  switch (path) {
    case '/config': return reply({ hosted: true, signIn: true, user: { email: a.email, name: a.name, admin: false, paid: a.paid, freeLeft: a.freeLeft }, plan: { cents: 600, onSale: true, freeBytes: 25 * MB, freeSeconds: 300, tiers: TIERS }, uploads: { sessions: true, maxTranscribeBytes: GB, maxConvertBytes: 100 * MB } });
    case '/account': return reply(structuredClone(a));
    case '/account/name': a.name = body.name; return reply({});
    case '/account/saving': a.saving.to = body.to; return reply({});
    case '/connections/google-drive/start': a.saving.drive.email = a.email; return reply({});
    case '/connections/google-drive/disconnect': a.saving.drive.email = null; if (a.saving.to === 'drive') a.saving.to = 'app'; return reply({});
    case '/account/files/delete': a.storage.used = 0; a.storage.folders = []; a.storage.kinds.forEach((k) => { k.bytes = 0; k.files = 0; }); return reply({});
    case '/auth/change-password': case '/auth/revoke-other-sessions': return reply({});
    default: return reply({ code: 'preview', message: 'This is a design preview, so nothing was charged, sent or deleted.' }, 400);
  }
}
