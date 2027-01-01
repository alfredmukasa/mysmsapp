/**
 * Emails about someone's own account, sent with Cloudflare Email Service. Nothing a visitor types
 * (such as their name) goes into one: anyone can enter somebody else's address in the sign-up form,
 * so that would let them write to strangers in this app's name.
 */
import { countUse, int, log, sha256 } from './http.ts';

type Mail = { subject: string; lines: string[]; button?: { label: string; url: string } };
const PER_ADDRESS_DAILY = 10;

/** The name customers know, the same as the address of the site. */
const NAME = 'Stationarry';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const html = (m: Mail, home: string) => `<!doctype html><html lang="en"><body style="margin:0;padding:32px 16px;background:#f4f4f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:28px"><p style="margin:0 0 18px;font-size:18px;font-weight:700">${home ? `<img src="${esc(home)}/apple-touch-icon.png" alt="" width="40" height="40" style="width:40px;height:40px;border:0;border-radius:10px;vertical-align:middle;margin-right:12px">` : ''}${NAME}</p>
${m.lines.map((l) => `<p style="margin:0 0 14px;line-height:1.5">${esc(l)}</p>`).join('\n')}
${m.button ? `<p style="margin:22px 0"><a href="${esc(m.button.url)}" style="display:inline-block;background:#18181b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600">${esc(m.button.label)}</a></p><p style="margin:0;font-size:13px;color:#71717a;word-break:break-all">Or open this address: ${esc(m.button.url)}</p>` : ''}
</div></body></html>`;
const plain = (m: Mail) => [...m.lines, ...(m.button ? [`${m.button.label}: ${m.button.url}`] : []), NAME].join('\n\n');

export const mails = {
  confirm: (url: string): Mail => ({ subject: 'Confirm your email address', lines: [`Confirm this address to finish creating your ${NAME} account. The link works for one day.`, 'If you did not sign up, ignore this email. Nothing happens unless you confirm.'], button: { label: 'Confirm my email', url } }),
  reset: (url: string): Mail => ({ subject: 'Choose a new password', lines: [`Someone asked to reset the password of your ${NAME} account. The link works for 30 minutes.`, 'If it was not you, ignore this email. Your password stays the same.'], button: { label: 'Choose a new password', url } }),
  already: (url: string): Mail => ({ subject: 'You already have an account', lines: [`Someone tried to sign up to ${NAME} with this address, but it already has an account.`, 'If it was you, sign in instead. If not, you can ignore this email.'], button: { label: 'Sign in', url } }),
  changed: (url: string): Mail => ({ subject: 'Your password was changed', lines: [`The password of your ${NAME} account was just changed, and other devices were signed out.`, 'If it was not you, choose a new password now.'], button: { label: 'Choose a new password', url } }),
  reported: (url: string): Mail => ({ subject: 'A shared file was reported', lines: [`Somebody reported a file that was shared with a ${NAME} link.`, 'Look at it in the admin panel. You can stop the link there.'], button: { label: 'See the report', url } }),
  deleted: (): Mail => ({ subject: 'Your account was deleted', lines: [`Your ${NAME} account and the files in it are deleted. If you had a monthly plan, it is cancelled and you will not be charged again.`] }),
};

/** Never throws, and says nothing to the visitor: whether an address has an account is private. */
export async function sendMail(env: Env, to: string, mail: Mail): Promise<void> {
  try {
    // Stops the forms here from being used to flood somebody's inbox, or to run up the bill.
    await countUse(env, `mail:${(await sha256(to.toLowerCase())).slice(0, 32)}`, 'mail', PER_ADDRESS_DAILY);
    await countUse(env, 'everyone', 'mail', int(env.MAIL_SITE_DAILY, 1000));
    const message = { to, from: { email: env.MAIL_FROM || 'app@example.test', name: NAME }, subject: mail.subject, text: plain(mail), html: html(mail, env.PUBLIC_ORIGIN) };
    // Browser tests read the messages from their own pretend mail server.
    if (env.ENVIRONMENT === 'local' && env.LOCAL_MAIL) await fetch(`${env.LOCAL_MAIL}/mail`, { method: 'POST', body: JSON.stringify(message) });
    else await env.EMAIL!.send(message);
    log('mail.sent', { subject: mail.subject });
  } catch (e) { log('mail.failed', { subject: mail.subject, code: String((e as { code?: string }).code ?? (e as Error).name) }); }
}
