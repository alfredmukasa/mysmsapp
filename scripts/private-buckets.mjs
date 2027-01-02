/**
 * Whether anybody could reach these buckets from the internet, without the Worker: at Cloudflare's own r2.dev address
 * or at a domain that was connected to one. Says what it found, as sentences. An answer it does not understand counts
 * as public, because what cannot be confirmed must not go live.
 * @param {string[]} buckets
 * @param {(args: string[]) => any} read runs `cf` and returns its answer
 */
export function openAddresses(buckets, read) {
  const found = [];
  for (const bucket of buckets) {
    const ask = (args) => { try { return read(['r2', 'buckets', 'domains', ...args]); } catch { return null; } };
    const own = ask(['managed', 'get', bucket]);
    if (typeof own?.enabled !== 'boolean') found.push(`${bucket}: Cloudflare did not say whether its r2.dev address is off`);
    else if (own.enabled) found.push(`${bucket}: its r2.dev address is on`);
    const answer = ask(['custom', 'list', '--bucket-name', bucket]);
    const domains = Array.isArray(answer) ? answer : answer?.domains;
    if (!Array.isArray(domains)) found.push(`${bucket}: Cloudflare did not say whether it has a domain`);
    else if (domains.length) found.push(`${bucket}: it has a domain of its own`); // also one that is switched off for now
  }
  return found;
}
