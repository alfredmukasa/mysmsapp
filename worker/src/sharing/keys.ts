/** Secrets of file sharing: how they are made, and the keyed hashes that are stored instead of them. */
import { secretOf } from '../http.ts';

const bytes = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Each use has a key of its own, made from AUTH_SECRET, so a value for one purpose is worth nothing for another. */
const keyFor = async (env: Env, use: string) => {
  const secret = secretOf(env);
  if (!secret) throw new Error('no secret');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bytes.encode(`${secret}|sharing|${use}`)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
};
export const keyed = async (env: Env, use: 'invitation' | 'cookie' | 'code' | 'address' | 'reporter', text: string): Promise<string> =>
  hex(await crypto.subtle.sign('HMAC', await keyFor(env, use), bytes.encode(text)));

/** 256 random bits, safe in an address. */
export function secret(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
export const SECRET = /^[\w-]{43}$/;

/** Every character equally likely. */
export function random(from: string, length: number): string {
  const fair = 256 - (256 % from.length);
  let out = '';
  while (out.length < length) for (const b of crypto.getRandomValues(new Uint8Array(length))) if (b < fair && out.length < length) out += from[b % from.length];
  return out;
}

/** Takes the same time whether the first character is wrong or the last. */
export function same(a: string, b: string): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return d === 0;
}

/** One way to write an address, the same as the accounts use. */
export const addressOf = (email: string) => email.trim().toLowerCase();
export const addressHash = (env: Env, email: string) => keyed(env, 'address', addressOf(email));
