/**
 * The emails of file sharing. They hold nothing a visitor typed except the sender's own address, which was shown to
 * be theirs: no names of files, no names of people, no message. A code and a link are never in the same email.
 */
import { countUse, int } from '../http.ts';
import { deliver, type Mail } from '../mail.ts';
import { limitsOf } from './rules.ts';
import { addressHash } from './keys.ts';

const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const files = (n: number) => (n === 1 ? 'a file' : `${n} files`);

export const letters = {
  invitation: (sender: string, n: number, expires: number, url: string): Mail => ({
    subject: 'Files were shared with you', lines: [
      `${sender} shared ${files(n)} with you on Stationarry. They can be opened until ${day(expires)}.`,
      'The link is only for you. When you open it, we send a code to this address. Without the code nobody can open the files.',
      'If you do not know the sender, do not open it. On the page you can also report it, or stop emails like this one.',
    ], button: { label: 'Open', url },
  }),
  code: (code: string): Mail => ({ subject: 'Your code to open the files', lines: [`Your code is ${code.slice(0, 4)} ${code.slice(4)}`, 'It works for 10 minutes, once, in the browser where you asked for it.', 'Nobody from Stationarry will ask you for it. If you did not ask for a code, ignore this email.'] }),
  sender: (code: string): Mail => ({ subject: 'Confirm your address to share files', lines: [`Your code is ${code.slice(0, 4)} ${code.slice(4)}`, 'Enter it on the page where you asked for it. It works for 10 minutes.', 'If you did not ask for a code, ignore this email.'] }),
  staff: (code: string): Mail => ({ subject: 'Confirm a decision', lines: [`Your code is ${code.slice(0, 4)} ${code.slice(4)}`, 'Enter it on the page of the report. It works for 10 minutes.', 'If you did not ask for it, somebody else may know your password. Change it now.'] }),
  blocked: (url: string): Mail => ({ subject: 'A file was not shared', lines: ['The security check stopped one of the files you wanted to share. Nobody was invited, and the files are being deleted.', 'If you think this is a mistake, you can ask for a review on the page.'], button: { label: 'See what happened', url } }),
  declined: (url: string): Mail => ({ subject: 'A file was not shared', lines: ['One of the files you wanted to share is of a kind we cannot check, for example because it is locked with a password. Nobody was invited, and the files are being deleted.'], button: { label: 'See what happened', url } }),
  unchecked: (url: string): Mail => ({ subject: 'We couldn’t finish checking your files', lines: ['We couldn’t finish checking your files. They have not been shared.', 'You can try the check again for one day. After that they are deleted.'], button: { label: 'Try again', url } }),
  downloaded: (url: string): Mail => ({ subject: 'Your files were downloaded', lines: ['Somebody you shared files with downloaded them.'], button: { label: 'See who', url } }),
  urgent: (number: string, url: string): Mail => ({ subject: `Urgent report ${number}`, lines: [`An urgent report came in: ${number}. Look at it now.`, 'Do not download, copy or forward anything that may be illegal. Put the files on hold first.'], button: { label: 'Open the report', url } }),
  report: (number: string, url: string): Mail => ({ subject: `New report ${number}`, lines: [`A report about file sharing came in: ${number}.`], button: { label: 'Open the report', url } }),
  overdue: (n: number, url: string): Mail => ({ subject: 'Reports are waiting too long', lines: [`${n === 1 ? 'One report has' : `${n} reports have`} passed the time they should have been looked at.`], button: { label: 'Open the reports', url } }),
  alert: (what: string, url: string): Mail => ({ subject: 'File sharing needs attention', lines: [what], button: { label: 'Look at it', url } }),
};

/** Limits of their own, so that invitations can never use up the emails somebody needs to sign in. */
const DAILY = { invitation: 10, code: 20, notice: 20 } as const;
export async function post(env: Env, kind: keyof typeof DAILY, to: string, mail: Mail): Promise<void> {
  await countUse(env, `mail:${(await addressHash(env, to)).slice(0, 32)}`, `share-${kind}`, DAILY[kind]);
  await countUse(env, 'everyone', 'share-mail', limitsOf(env).siteMails);
  await deliver(env, to, mail);
}

/** To the people who look after the site. Urgent ones also go to the backup contact. */
export async function tellStaff(env: Env, mail: Mail, urgent = false): Promise<void> {
  const to = [env.ADMIN_EMAILS.split(',')[0], ...(urgent ? [env.SHARE_BACKUP_CONTACT] : [])].map((x) => (x ?? '').trim()).filter(Boolean);
  await countUse(env, 'everyone', 'share-staff', int(env.SHARE_STAFF_MAIL_DAILY, 100));
  for (const address of new Set(to)) await deliver(env, address, mail);
}
