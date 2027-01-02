/**
 * The policies, in plain words: privacy, what is not allowed, copyright, and how shared files are handled. They
 * describe what the code does, so a change there has to be made here too (rules.ts, remove.ts and legacy.ts on the
 * server hold the numbers). Drafts: a qualified person has to review them before anybody relies on them.
 */
import React from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useConfig, type AppConfig } from '../api/client';
import { money, size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';

const LIST = [['privacy', 'Privacy Policy'], ['acceptable-use', 'Acceptable Use Policy'], ['copyright', 'Copyright Policy'], ['file-sharing', 'How File Sharing Works']] as const;
type Id = typeof LIST[number][0];

const Mail = ({ config }: { config: AppConfig | null | undefined }) => (config?.supportEmail ? <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a> : <>the address on our <Link to="/about">About</Link> page</>);

function Privacy({ config }: { config: AppConfig | null | undefined }) {
  return (
    <>
      <p>This is what Stationarry knows about you, why, and for how long. We show no adverts, we do not sell your data, and we do not use your files to train models.</p>

      <h2>What stays on your device</h2>
      <p>Pictures, PDFs, Word, Excel and email convert in your browser. Those files are not sent to us unless you choose to save the result. Your recent activity and your theme are stored in your browser too.</p>

      <h2>What we keep</h2>
      <ul>
        <li><b>Your account.</b> Your email address, your name and picture if you gave them, and a scrambled form of your password if you have one. We keep it until you delete the account.</li>
        <li><b>Where you are signed in.</b> For each device, the time, the browser and the internet (IP) address, so you can see and end a sign-in. We delete it when the sign-in ends.</li>
        <li><b>Files you send us.</b> A file for a job on our servers is kept only as long as the job needs it. Finished files you save in Cloud are kept for the time of your plan, 30 days at most.</li>
        <li><b>Messages you share.</b> The card and its words, for one day. Anybody who has that link can open it.</li>
        <li><b>Your cloud drives.</b> If you connect one, a locked-up key to it, until you disconnect it or delete your account.</li>
        <li><b>What you used.</b> Counts for the daily limits, for 7 days. Without an account they are kept by a scrambled form of your internet address.</li>
        <li><b>Your plan.</b> Its state and when it ends. Your card details go to Stripe and never reach us.</li>
      </ul>

      <h2>When you share files</h2>
      <ul>
        <li><b>Files</b> are read by a program that looks for malware. They are kept 7 days at most and then deleted.</li>
        <li><b>People you invite.</b> We use their email address to send the link and the code, and nothing else. Addresses and file names are removed when the files are deleted. Only the name of a file that could not be shared stays in the sender’s own list, for a week.</li>
        <li><b>What happened.</b> When a file was checked, opened or downloaded, for 90 days, without file names or addresses.</li>
        <li><b>Reports</b> of abuse, and what we decided, for a year after the case is closed.</li>
      </ul>
      <p>You were invited and have no account? We hold your address only for that invitation. You can stop these emails on the page the link opens. To respect that, we keep a scrambled form of your address.</p>

      <h2>Who helps us</h2>
      <ul>
        <li><b>Cloudflare</b> runs the website, stores files and data, and delivers our emails.</li>
        <li><b>Stripe</b> handles payments. Plans are sold through Link, a Stripe service.</li>
        <li><b>Google, Dropbox or Microsoft</b>, only if you sign in with them or connect your files there.</li>
      </ul>
      <p>They work in several countries, including the United States, so your data may be handled outside your own. Files are not sent to any other company for the malware check.</p>

      <h2>When we look at files or share data</h2>
      <p>If something is reported, a person looks at the facts about it, such as who sent it, its type, size and check. The tools they use cannot open a file or show its name. We give data to authorities only when the law requires it.</p>

      <h2>Your choices</h2>
      <p>You can change your name, delete your files and delete your account on your <Link to="/account">account</Link> page. Deleting it removes your files and data here; payment records stay with Stripe as the law requires. Depending on where you live, you can also ask for a copy, a correction or the deletion of your data, and complain to your data protection authority. Backups of our database are overwritten within 30 days.</p>

      <h2>Contact</h2>
      <p>Write to <Mail config={config} />.</p>
    </>
  );
}

function Use() {
  return (
    <>
      <p>These rules apply to everything you do with Stationarry, and above all to files you share.</p>
      <h2>Share only what you may share</h2>
      <p>You must own the files, or have permission from whoever does. Everybody you invite must be somebody who should have them.</p>
      <h2>Never allowed</h2>
      <ul>
        <li>Malware, or anything made to harm a device or an account.</li>
        <li>Scams, phishing, and pretending to be somebody else.</li>
        <li>Films, music, software, books or other work you have no right to pass on.</li>
        <li>Private information or pictures of somebody who did not agree.</li>
        <li>Anything that sexually exploits children. We remove it, close the account and report it to the authorities.</li>
        <li>Threats, harassment, and help with violence or crime.</li>
        <li>Anything else that is illegal where you or the people you invite live.</li>
        <li>Unwanted invitations, selling access to files, or using Stationarry as a public download site.</li>
        <li>Trying to get around the malware check, the limits or another person’s access.</li>
      </ul>
      <h2>What we do about it</h2>
      <p>We can put files on hold, delete them, and suspend or close an account. Where it is safe and lawful, you can see that it happened and <Link to="/report?about=appeal">ask for a second look</Link>. A malware check does not show whether you may share something. That stays your responsibility.</p>
      <h2>Seen something?</h2>
      <p><Link to="/report">Report it</Link>. You do not need an account.</p>
    </>
  );
}

function Copyright({ config }: { config: AppConfig | null | undefined }) {
  return (
    <>
      <p>We respect the rights of people who make things, and we act on complaints from them.</p>
      <h2>Your work is being shared without permission</h2>
      <p>Use the <Link to="/report?about=copyright">copyright form</Link> or write to <Mail config={config} />. We need:</p>
      <ul>
        <li>your name, and whether you are the owner or act for them;</li>
        <li>how we can reach you;</li>
        <li>the work, and the link or the email address of the sender, if you have it;</li>
        <li>that you believe in good faith that the use is not allowed, and that what you wrote is accurate.</li>
      </ul>
      <p>Please do not send us the file. Shared files are private, so we cannot always confirm that something is there.</p>
      <h2>What happens then</h2>
      <p>A person looks at it. We can put the files on hold at once, and delete them. The sender sees that it happened, and does not learn from us who complained unless the law requires it. We close accounts that keep doing this.</p>
      <h2>Your files were removed by mistake</h2>
      <p><Link to="/report?about=appeal">Ask for a second look</Link> with the case number, and tell us why you may share them. Knowingly false statements can make you liable, on either side.</p>
    </>
  );
}

function Sharing({ config }: { config: AppConfig | null | undefined }) {
  const rules = config?.sharing;
  const most = rules ? Math.max(...rules.days) : 7;
  return (
    <>
      <p>Files you share are private from start to end. They are never public, listed or shown in search.</p>
      <h2>Sending</h2>
      <p>Premium members can share{config?.plan?.tiers?.premium ? `, for ${money(config.plan.tiers.premium.cents)} a month` : ''}. {rules ? `A file can be up to ${size(rules.fileBytes)}, with up to ${rules.files} files and ${size(rules.transferBytes)} at a time, for up to ${rules.people} people.` : ''} Documents, photos, sound, video and ZIP files are accepted. Programs, scripts, web pages, files with macros and files locked with a password are not.</p>
      <h2>The malware check</h2>
      <p>Each file waits in private storage while ClamAV, an open-source scanner that we run ourselves at Cloudflare, reads all of it. Nobody is invited before every file passed. If the check cannot be finished, nothing is shared. A file that passes had no malware we know of. That is not a promise that it is harmless, and it says nothing about who owns it.</p>
      <h2>Opening</h2>
      <p>Each person gets their own link by email. The link shows nothing by itself: a code goes to the same address, and only when they ask for it. That shows that somebody can read that mailbox. After the code, downloads can start for {rules?.openMinutes ?? 15} minutes. The sender sees who was invited, and who opened and downloaded.</p>
      <h2>The end</h2>
      <p>Files end {most} days after the upload at the latest, or earlier if the sender chose so. Nothing opens after that moment. The sender can also remove a person, stop sharing or delete everything at once. Our copies are deleted within minutes as a rule; after “Stop sharing”, within a day. Backups of the database, which hold no files, are overwritten within 30 days, and cannot bring a link back.</p>
      <p>A copy that somebody already downloaded is theirs to keep. We cannot take it back, and cannot stop them from passing it on.</p>
      <h2>Problems</h2>
      <p>Every link has a Report button, even after it ended. So does <Link to="/report">this page</Link>. A report does not keep files longer.</p>
    </>
  );
}

export default function PolicyPage() {
  const { id } = useParams();
  const config = useConfig();
  const found = LIST.find(([x]) => x === id);
  usePageTitle(found?.[1] ?? 'Policies');
  if (!found) return <Navigate to="/terms" replace />;
  const which: Id = found[0];
  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-shell about-page is-policy">
          <p className="eyebrow">Legal</p>
          <h1>{found[1]}</h1>
          <p className="legal-updated">Last updated: January 2027</p>
          {config && !config.sharing && <p className="ws-notice is-info">Sharing files is not switched on yet. What is said about it here applies from the day it is.</p>}
          {which === 'privacy' ? <Privacy config={config} /> : which === 'acceptable-use' ? <Use /> : which === 'copyright' ? <Copyright config={config} /> : <Sharing config={config} />}
          <p className="about-legal">
            See also {LIST.filter(([x]) => x !== which).map(([x, name]) => <React.Fragment key={x}><Link to={`/policies/${x}`}>{name}</Link>, </React.Fragment>)}and <Link to="/terms">Terms &amp; Conditions</Link>.
          </p>
        </div>
      </div>
    </main>
  );
}
