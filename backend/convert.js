/**
 * Server-side conversion: Office, RAW, PSD, HEIC, TIFF ... → JPG/PNG/WebP/PDF.
 *
 * LibreOffice renders Office files, poppler rasterises PDF pages, LibRaw decodes camera
 * files, Ghostscript handles EPS and ImageMagick does everything else. On a Mac without
 * ImageMagick, `sips` covers common image formats. Missing tools return a clear 501.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { run } = require('./lib/proc');
const { zipTotals, epsBox } = require('./lib/archive');
const { fits } = require('./lib/kind');

const OFFICE = new Set(['doc','docx','docm','dot','dotx','odt','rtf','txt','md','csv','xls','xlsx','xlsm','ods','ppt','pptx','pptm','pps','ppsx','odp','key','pages','numbers','pub','wpd','html','htm','xps']);
const RAW = new Set(['cr2','cr3','nef','arw','dng','orf','rw2','raf','raw','3fr','erf','mrw','pef','dcr','kdc']);
const VECTOR = new Set(['pdf','ai','eps']);
const RASTER = new Set(['jpg','jpeg','jfif','png','webp','gif','bmp','ico','tif','tiff','heic','heif','avif','psd','psb','xcf','tga','pcx','ppm']);
const FORMATS = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', pdf: 'pdf' };
const MAX_WIDTH = 10000;
const MB = 1024 * 1024;
// A document must not expand without bound when LibreOffice opens it (zip bombs, runaway XML).
const MAX_UNCOMPRESSED = 500 * MB;
const MAX_ZIP_RATIO = 150; // uncompressed / compressed, once the file is more than a token size
// Memory a single conversion subprocess may use before it is stopped (tune to the container's RAM).
const MAX_RSS_MB = Number(process.env.CONVERT_MAX_RSS_MB) || 1536;
// EPS: keep Ghostscript's raster bounded, and refuse an absurd page outright.
const EPS_MAX_POINTS = 20000; // ~277 inches on a side
const EPS_MAX_PIXELS = 5000; // longest side, before resolution is reduced to fit

/** How a program is started: with this job's own folder as its home and for its temporary files. */
const within = (dir, options = {}) => ({ ...options, env: { HOME: dir, TMPDIR: dir, ...options.env } });

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

/** For the person: plain words. For whoever runs the server: what to install. */
const missing = (what, program, brew) => {
  console.error(`[convert] ${program} is not installed, so converting ${what} is off. On a Mac: brew install ${brew}`);
  return fail(501, `Converting ${what} isn’t available right now. Try again later.`);
};

// On a Mac these are not always on the PATH, and LibreOffice may have been added by hand.
if (process.platform === 'darwin') process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/Applications/LibreOffice.app/Contents/MacOS'].filter(Boolean).join(path.delimiter);

const found = new Set(); // only what is there: a program installed later is noticed at once
async function has(bin) {
  if (found.has(bin)) return true;
  const there = (process.env.PATH || '').split(path.delimiter).some((dir) => {
    try { fs.accessSync(path.join(dir, bin), fs.constants.X_OK); return true; } catch { return false; }
  });
  if (there) found.add(bin);
  return there;
}

// ImageMagick 7 ships `magick`; ImageMagick 6 (Debian/Ubuntu) ships `convert`.
async function imageMagickBin() {
  if (await has('magick')) return 'magick';
  if (await has('convert')) return 'convert';
  return null;
}

async function capabilities() {
  const im = Boolean(await imageMagickBin());
  return {
    office: await has('soffice'),
    imagemagick: im,
    sips: process.platform === 'darwin' && await has('sips'),
    pdf: await has('pdftoppm'),
    raw: im && await has('dcraw_emu'),
    eps: im && await has('gs'),
  };
}

/* A throwaway LibreOffice profile per run: conversions cannot share state, macros are off,
   and a dead proxy stops documents from loading remote content. */
function officeProfile(dir) {
  const user = path.join(dir, 'profile', 'user');
  fs.mkdirSync(user, { recursive: true });
  const item = (p, name, value) => `<item oor:path="${p}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`;
  fs.writeFileSync(path.join(user, 'registrymodifications.xcu'), `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
${item('/org.openoffice.Office.Common/Security/Scripting', 'MacroSecurityLevel', 3)}
${item('/org.openoffice.Office.Common/Security/Scripting', 'DisableMacrosExecution', true)}
${item('/org.openoffice.Office.Common/Security/Scripting', 'DisableActiveContent', true)}
${item('/org.openoffice.Office.Common/Security/Scripting', 'BlockUntrustedRefererLinks', true)}
${item('/org.openoffice.Inet/Settings', 'ooInetProxyType', 2)}
${['HTTP', 'HTTPS', 'FTP'].map((k) => item('/org.openoffice.Inet/Settings', `ooInet${k}ProxyName`, '127.0.0.1') + item('/org.openoffice.Inet/Settings', `ooInet${k}ProxyPort`, 9)).join('\n')}
</oor:items>`);
  return pathToFileURL(path.join(dir, 'profile')).href;
}

const DEAD_PROXY = { http_proxy: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', ftp_proxy: 'http://127.0.0.1:9' };

async function rasterise(input, out, { format, quality, width }, dir, signal) {
  const im = await imageMagickBin();
  if (im) {
    const args = [`${input}[0]`, '-auto-orient', '-background', 'white', '-alpha', 'remove', '-alpha', 'off'];
    if (width) args.push('-resize', `${width}x`);
    args.push('-quality', String(quality), out);
    await run(im, args, within(dir, { signal, timeoutMs: 120000, env: { MAGICK_TEMPORARY_PATH: dir } }));
    return;
  }
  if (process.platform === 'darwin' && await has('sips')) {
    if (format === 'webp') throw missing('to WebP', 'ImageMagick', 'imagemagick');
    const args = ['-s', 'format', format, '-s', 'formatOptions', String(quality)];
    if (width) args.push('--resampleWidth', String(width));
    args.push(input, '--out', out);
    await run('sips', args, within(dir, { signal }));
    return;
  }
  throw missing('images', 'ImageMagick', 'imagemagick');
}

/** Convert `source` (already on disk) and return { file, ext }. Everything stays inside `dir`. */
async function convert(source, originalName, options, dir, signal) {
  const ext = path.extname(originalName).slice(1).toLowerCase();
  const format = FORMATS[String(options.format || 'jpg').toLowerCase()];
  if (!format) throw fail(400, 'Format must be jpg, png, webp or pdf.');
  if (![OFFICE, RAW, VECTOR, RASTER].some((set) => set.has(ext))) throw fail(415, 'This file type is not supported.');
  if (!fs.statSync(source).size) throw fail(400, 'That file is empty.');
  if (!fits(source, ext)) throw fail(422, `This is not a real .${ext} file.`);
  const settings = {
    format,
    quality: Math.min(100, Math.max(10, Math.round(Number(options.quality)) || 85)),
    width: Math.min(MAX_WIDTH, Math.max(0, Math.round(Number(options.width)) || 0)),
  };
  // Give the upload its real extension so the converters recognise it.
  let input = path.join(dir, `in.${ext}`);
  fs.renameSync(source, input);

  try {
    if (OFFICE.has(ext)) {
      if (!(await has('soffice'))) throw missing('Office files', 'LibreOffice', '--cask libreoffice');
      // Office files are ZIPs; judge by content, not the name, and refuse one we cannot read or that
      // expands without bound. The memory cap below is the real backstop; this is a cheap early reject.
      const head = Buffer.alloc(4);
      const fd = fs.openSync(input, 'r'); fs.readSync(fd, head, 0, 4, 0); fs.closeSync(fd);
      if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
        const t = zipTotals(input);
        if (!t || t.uncompressed > MAX_UNCOMPRESSED || (t.uncompressed > 20 * MB && t.uncompressed > t.compressed * MAX_ZIP_RATIO)) {
          throw fail(422, 'This document is too large or compressed to convert safely.');
        }
      }
      await run('soffice', [`-env:UserInstallation=${officeProfile(dir)}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', dir, input],
        within(dir, { signal, timeoutMs: 120000, maxRssMb: MAX_RSS_MB, env: DEAD_PROXY }));
      input = path.join(dir, 'in.pdf');
      if (!fs.existsSync(input)) throw new Error('no pdf produced');
      if (format === 'pdf') return { file: input, ext: 'pdf' };
    } else if (format === 'pdf') {
      throw fail(400, 'PDF output is only available for Office documents.');
    }

    if (OFFICE.has(ext) || ext === 'pdf' || ext === 'ai') {
      if (!(await has('pdftoppm'))) throw missing('documents to images', 'Poppler', 'poppler');
      await run('pdftoppm', ['-png', '-r', '150', '-f', '1', '-l', '1', '-singlefile', input, path.join(dir, 'page')], within(dir, { signal, maxRssMb: MAX_RSS_MB }));
      input = path.join(dir, 'page.png');
    } else if (ext === 'eps') {
      if (!(await has('gs'))) throw missing('EPS files', 'Ghostscript', 'ghostscript');
      const box = epsBox(input);
      if (box && (box.w > EPS_MAX_POINTS || box.h > EPS_MAX_POINTS)) throw fail(422, 'This EPS is too large to convert.');
      // Reduce the resolution so the raster stays bounded for a very large drawing.
      const longest = box ? Math.max(box.w, box.h) / 72 : 0;
      const dpi = longest > 0 ? Math.max(36, Math.min(150, Math.floor(EPS_MAX_PIXELS / longest))) : 150;
      const page = path.join(dir, 'page.png');
      await run('gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-dEPSCrop', '-dLastPage=1', '-dMaxBitmap=100000000', '-sDEVICE=png16m', `-r${dpi}`, `-sOutputFile=${page}`, input], within(dir, { signal, timeoutMs: 30000, maxRssMb: MAX_RSS_MB }));
      input = page;
    } else if (RAW.has(ext) && await has('dcraw_emu')) {
      const tiff = path.join(dir, 'raw.tiff');
      await run('dcraw_emu', ['-T', '-w', '-Z', tiff, input], within(dir, { signal, maxRssMb: MAX_RSS_MB * 2 })); // the largest cameras need more than a document
      input = tiff;
    }
    const outExt = format === 'jpeg' ? 'jpg' : format;
    const out = path.join(dir, `out.${outExt}`);
    await rasterise(input, out, settings, dir, signal);
    if (!fs.existsSync(out) || !fs.statSync(out).size) throw new Error('no output produced');
    return { file: out, ext: outExt };
  } catch (e) {
    if (e.status || e.aborted) throw e;
    if (e.timedOut) throw fail(422, 'This file took too long to convert.');
    if (e.oversized) throw fail(422, 'This file is too large or complex to convert.');
    console.error('convert failed: type=%s target=%s', ext, format);
    throw fail(422, 'Conversion failed for this file. It may be damaged or use an unsupported variant.');
  }
}

module.exports = { convert, capabilities };
