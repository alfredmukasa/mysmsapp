import React from 'react';
import { Link } from 'react-router-dom';
import { useConfig } from '../api/client';
import { money, size } from '../workspace/plan';

/** A plain, user-facing guide: what each tool does, the free try and the monthly plan. */
const DocsPage = () => {
  const config = useConfig();
  const tiers = config?.plan?.tiers;
  return (
  <main className="tool-page">
    <div className="container">
      <div className="workspace-shell about-page">
        <p className="eyebrow">Documentation</p>
        <h1>How Stationarry works</h1>
        <p>
          Everything runs from one workspace. Most file work happens right in your browser;
          video, transcription and document conversion run on the server.
        </p>

        <h2>Convert</h2>
        <p>
          Drop in a file and pick what to turn it into. Pictures, PDFs, Word (.docx), Excel (.xlsx),
          CSV and email files (.eml and .msg) are converted on your own device. PowerPoint and older Office files are
          converted on our server. You can also join, split or shrink PDFs, and pull text out of a PDF or a picture.
        </p>
        <p>
          Add several files together and give each one its own job: the list next to a file shows only what
          suits it. The main button starts every file that is ready, a few at a time. Finished files, and
          files you have not set up yet, stay as they are. The round button on a file starts only that one.
        </p>
        <p>
          Press the eye next to a finished file to look at it before you download it. On the right, Result shows what was made
          and Original shows your own file.
        </p>

        <h2>Adding files</h2>
        <p>
          Drop files on a page, or press Add files. The arrow next to it has the other places you can add from, such as a link
          to a file. You need to be signed in for those. {config?.places?.length ? 'A cloud drive is connected once and is then always in the list. Your account page can disconnect it. ' : ''}A
          link has to lead to the file itself, and everyone must be able to open it.
        </p>

        <h2>Your files</h2>
        <p>
          Each tool has a folder on the right. Switch on Keep new files there, and a copy of every finished file is kept in your
          account, where you can open, download or delete it. Each one shows how much time it has left. After that it is deleted, so
          it is not a backup. Until you switch this on, finished files stay on your device.
        </p>

        <h2>Three ways to make a Word file</h2>
        <p>
          When you turn a PDF, Excel or CSV file into Word, you choose how for each file. <strong>Smart Conversion</strong> keeps
          the layout close to the original, and you can edit the text and tables. <strong>Preserve Original</strong> copies
          every page as a sharp picture, so it looks the same but its text can’t be edited or searched. <strong>Fully
          Editable</strong> makes as much as possible editable, and reads the words in scans, but spacing and page breaks may change.
        </p>
        <p>
          Every finished document is opened again and checked against yours. Report says what arrived, what changed and what
          nobody could check, and Compare shows both side by side. A damaged file is never handed out. The right side of Compare is our own
          drawing of the file, so Word may place things a little differently.
        </p>
        <p>
          Some things can’t come along: fonts that Word doesn’t have are replaced, some kinds of charts become pictures or are left out, pictures that
          an Excel file only links to are never fetched, macros never run, and a digital signature is no longer valid in Word.
          Converting, checking and comparing these files all happen on your device.
        </p>

        <h2>Pictures</h2>
        <p>
          Add a picture on <Link to="/">Convert</Link> and open the list next to its name. Besides changing the format,
          you can make it smaller, put it into a PDF or read its words. Resize, Crop and Rotate open the picture so
          you can see each change, and you can use all three before you save. With several pictures, one button gives
          them all the same settings.
        </p>

        {config?.sharing && tiers?.premium && (
          <>
            <h2>Sharing files</h2>
            <p>
              Drop files or a whole folder on <Link to="/share">Share files</Link>, choose how long the link lasts, up to a month, and press
              Create link. The files are made smaller on your device, put into one ZIP and sent. The link then shows under Shared files. Link settings has the code:
              with it on, only someone who has the code can open the link. They need no account. When the link ends, the file is deleted.
            </p>
            <p>
              You can share up to {size(tiers.free.shareBytes ?? 0)} for free, {size(tiers.monthly.shareBytes ?? 0)} on Monthly, {size(tiers.max.shareBytes ?? 0)} on
              Max and {size(tiers.premium.shareBytes ?? 0)} on Premium. That is the size before it is made smaller, and the most you can have shared at one time.
              If the internet drops, the upload waits and carries on. If the page was closed, add the same files again: only what
              is missing is sent, and a video that was made smaller.
            </p>
          </>
        )}

        <h2>Making files smaller</h2>
        <p>
          <Link to="/compress">Compress</Link> makes videos, sound, photos, PDFs and other files smaller on your own device. Videos, sound and photos
          lose a little quality, so keep the original if you need it. What is ready moves to Smaller files. A file that cannot get smaller is left as it is.
        </p>

        <h2>Passport and visa photos</h2>
        <p>
          On <Link to="/passport-photo">Passport photo</Link>, choose the country and add a photo. The face is found by
          itself, on your device, and the photo is cut to the size that country asks for. Adjust lets you correct the cut.
          You can also get a sheet to print with several photos on it. The face and the background are never changed, because many countries refuse edited photos. Some
          countries accept only a photographer’s photo. For those you get a page of rules to take along. Rules change, so
          always look at the official page, which is linked under each country.
        </p>

        <h2>Scanning a document</h2>
        <p>
          Take a photo of each page and add them on <Link to="/scan">Scan a document</Link>. Every page is found, pulled straight
          and cleaned up. If a dot is not on its corner, drag it there. You get one PDF, or a JPG for each page.
        </p>

        <h2>QR codes</h2>
        <p>
          <Link to="/qr-code">QR code</Link> makes a code for a link, text, Wi-Fi, email, phone number or contact card.
          The codes never expire, and what you type stays on your device.
        </p>
        <p>
          Reading words from a scan or picture works best in English. Always check names and numbers. A PDF
          with a password has to be unlocked first.
        </p>
        <p>
          While you are signed in, your <Link to="/account">account page</Link> lists what you have done
          on this device. The list stays in your browser, and you can clear it.
        </p>

        <h2>Video</h2>
        <p>
          Paste a video link to play it, download it, or get a transcript. The transcript
          appears part by part as it is ready, and the finished parts stay on screen even if
          a long job stops partway.
        </p>

        <h2>Messages</h2>
        <p>
          Browse and personalise ready-made messages, save them as an image, or create a share
          link that opens the message for anyone you send it to.
        </p>

        <h2>Your free try</h2>
        <p>
          Everyone gets one free conversion or transcription with a small file, so you can see
          how it works before deciding. Larger files and more work need the monthly plan.
        </p>

        <h2>Saving your files</h2>
        <p>
          Finished files stay on your device unless you choose otherwise on your{' '}
          <Link to="/account">account</Link> page. Pick Cloud to keep them here for a while: 50 MB for
          24 hours for free, 3 GB for 7 days on Monthly, or 15 GB for 30 days on Max. They are deleted
          when the time is up. Or connect Google Drive to have them saved there.
        </p>

        <h2>Plans</h2>
        <p>
          Monthly is $6 a month and Max, with more storage and larger files, is $15.{tiers?.premium && ` Premium, for sharing the largest files, is ${money(tiers.premium.cents)}.`} Payments are handled by Stripe, so your card details never touch
          this app. You can change your card or cancel any time from your{' '}
          <Link to="/account">account</Link>. See <Link to="/pricing">pricing</Link> for what
          is included.
        </p>

        <h2>Your account &amp; privacy</h2>
        <p>
          Sign in with email, Google or Apple. Uploaded files are kept only as
          long as a job needs them and are then removed, apart from finished files you choose to save. For questions, start on the{' '}
          <Link to="/about">about</Link> page.
        </p>
        <p>
          Our tools are built with <a href="/open-source.txt">open-source software</a>.
        </p>
      </div>
    </div>
  </main>
  );
};

export default DocsPage;
