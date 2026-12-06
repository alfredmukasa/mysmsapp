import { decodeCard, themes } from './cards.mjs'

export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character])

export function getCard(req) {
  const local = new URL(req.url || '/', 'http://localhost')
  const token = local.searchParams.get('card') || req.query?.card || local.pathname.split('/').pop()
  const host = req.headers.host || ''
  const base = /^localhost(?::\d+)?$|^127\.0\.0\.1(?::\d+)?$/.test(host)
    ? 'http://' + host
    : /^[a-z0-9.-]+(?::\d+)?$/i.test(host) ? 'https://' + host : null
  const card = decodeCard(token)
  return card && base ? { token, card, base, theme: themes[card.theme] } : null
}

export function reject(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' })
  res.end('This message link is invalid or incomplete.')
}
