#!/usr/bin/env node
/**
 * Downloads the Whisper model pinned in backend/model.json into backend/.cache/transformers
 * and checks every file against its SHA-256. Runs at image-build time, so a cold start never
 * fetches ~77 MB, and can be run locally with `npm run setup:model`.
 *
 * Files that are already present and correct are kept.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const model = JSON.parse(readFileSync(join(root, 'model.json'), 'utf8'));
const target = join(root, '.cache', 'transformers', model.id);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function fetchFile({ path, sha256: expected }) {
  const file = join(target, path);
  try { if (sha256(readFileSync(file)) === expected) { console.log('[warm-model] present', path); return; } } catch { /* not there yet */ }
  const url = `https://huggingface.co/${model.id}/resolve/${model.revision}/${path}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (sha256(data) !== expected) throw new Error(`checksum mismatch for ${path}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, data);
  renameSync(`${file}.part`, file);
  console.log('[warm-model] verified', path);
}

await Promise.all(model.files.map(fetchFile));
console.log('[warm-model] OK —', model.id, model.revision);
