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

const OFFICE = new Set(['doc','docx','docm','dot','dotx','odt','rtf','txt','md','csv','xls','xlsx','xlsm','ods','ppt','pptx','pptm','pps','ppsx','odp','key','pages','numbers','pub','wpd','html','htm','xps']);
const RAW = new Set(['cr2','cr3','nef','arw','dng','orf','rw2','raf','raw','3fr','erf','mrw','pef','dcr','kdc']);
const VECTOR = new Set(['pdf','ai','eps']);
const RASTER = new Set(['jpg','jpeg','jfif','png','webp','gif','bmp','ico','tif','tiff','heic','heif','avif','psd','psb','xcf','tga','pcx','ppm']);
const FORMATS = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', pdf: 'pdf' };
const MAX_WIDTH = 10000;

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

const binCache = new Map();
async function has(bin) {
  if (binCache.has(bin)) return binCache.get(bin);
  const found = (process.env.PATH || '').split(path.delimiter).some((dir) => {
    try { fs.accessSync(path.join(dir, bin), fs.constants.X_OK); return true; } catch { return false; }
  });
  binCache.set(bin, found);
  return found;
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
    await run(im, args, { signal, timeoutMs: 120000, env: { MAGICK_TEMPORARY_PATH: dir } });
    return;
  }
  if (process.platform === 'darwin' && await has('sips')) {
    if (format === 'webp') throw fail(501, 'WebP output needs ImageMagick (brew install imagemagick).');
    const args = ['-s', 'format', format, '-s', 'formatOptions', String(quality)];
    if (width) args.push('--resampleWidth', String(width));
    args.push(input, '--out', out);
    await run('sips', args, { signal });
    return;
  }
  throw fail(501, 'No image converter found. Install ImageMagick (brew install imagemagick).');
}

/** Convert `source` (already on disk) and return { file, ext }. Everything stays inside `dir`. */
async function convert(source, originalName, options, dir, signal) {
  const ext = path.extname(originalName).slice(1).toLowerCase();
  const format = FORMATS[String(options.format || 'jpg').toLowerCase()];
  if (!format) throw fail(400, 'Format must be jpg, png, webp or pdf.');
  if (![OFFICE, RAW, VECTOR, RASTER].some((set) => set.has(ext))) throw fail(415, 'This file type is not supported.');
  if (!fs.statSync(source).size) throw fail(400, 'That file is empty.');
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
      if (!(await has('soffice'))) throw fail(501, 'Office conversion needs LibreOffice on the server (brew install --cask libreoffice).');
      await run('soffice', [`-env:UserInstallation=${officeProfile(dir)}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', dir, input],
        { signal, timeoutMs: 120000, env: { HOME: dir, ...DEAD_PROXY } });
      input = path.join(dir, 'in.pdf');
      if (!fs.existsSync(input)) throw new Error('no pdf produced');
      if (format === 'pdf') return { file: input, ext: 'pdf' };
    } else if (format === 'pdf') {
      throw fail(400, 'PDF output is only available for Office documents.');
    }

    if (OFFICE.has(ext) || ext === 'pdf' || ext === 'ai') {
      if (!(await has('pdftoppm'))) throw fail(501, 'Page rendering needs poppler on the server (brew install poppler).');
      await run('pdftoppm', ['-png', '-r', '150', '-f', '1', '-l', '1', '-singlefile', input, path.join(dir, 'page')], { signal });
      input = path.join(dir, 'page.png');
    } else if (ext === 'eps') {
      if (!(await has('gs'))) throw fail(501, 'EPS conversion needs Ghostscript on the server (brew install ghostscript).');
      const page = path.join(dir, 'page.png');
      await run('gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-dEPSCrop', '-dLastPage=1', '-sDEVICE=png16m', '-r150', `-sOutputFile=${page}`, input], { signal });
      input = page;
    } else if (RAW.has(ext) && await has('dcraw_emu')) {
      const tiff = path.join(dir, 'raw.tiff');
      await run('dcraw_emu', ['-T', '-w', '-Z', tiff, input], { signal });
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
    console.error('convert failed: type=%s target=%s', ext, format);
    throw fail(422, 'Conversion failed for this file. It may be damaged or use an unsupported variant.');
  }
}

module.exports = { convert, capabilities };
