#!/usr/bin/env node
/**
 * Downloads the Whisper model into backend/.cache/transformers at image-build
 * time so the container does not re-fetch ~150 MB on every cold start.
 * Must use the SAME cacheDir, model id and dtype as media.js getAsr().
 *
 * Usage: node scripts/warm-model.mjs
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const cacheDir = join(scriptsDir, '..', '.cache', 'transformers');

const tf = await import('@huggingface/transformers');
tf.env.cacheDir = cacheDir;
tf.env.allowLocalModels = false;

console.log('[warm-model] downloading Xenova/whisper-base (q8) into', cacheDir);
const asr = await tf.pipeline('automatic-speech-recognition', 'Xenova/whisper-base', { dtype: 'q8' });

// Run one tiny inference so every lazily-fetched file is present and valid.
const silence = new Float32Array(16000); // 1s of silence at 16 kHz
await asr(silence, { chunk_length_s: 30 });
console.log('[warm-model] OK — model cached.');
