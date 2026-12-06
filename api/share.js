import { escapeHtml as e, getCard, reject } from '../src/share/server.mjs'

export default function handler(req, res) {
  const data = getCard(req)
  if (!data) return reject(res)
  const { card, token, base, theme } = data
  const title = 'A message from ' + card.name
  const page = base + '/s/' + token
  const image = base + '/card-image/' + token
  const alt = theme.label + ' card from ' + card.name + ': ' + card.message
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${e(title)}</title>
<meta name="description" content="${e(card.message)}"><meta property="og:type" content="website"><meta property="og:site_name" content="My SMS App">
<meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(card.message)}">
<meta property="og:url" content="${e(page)}"><meta property="og:image" content="${e(image)}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${e(alt)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${e(title)}"><meta name="twitter:description" content="${e(card.message)}"><meta name="twitter:image" content="${e(image)}"><meta name="twitter:image:alt" content="${e(alt)}">
<style>:root{font-family:system-ui,sans-serif;color:#1d2926;background:#eff1ec}body{margin:0;padding:24px}main{max-width:640px;margin:9vh auto;background:white;border:1px solid #d7ded7;border-top:6px solid ${theme.color};border-radius:18px;padding:clamp(23px,6vw,52px)}small{display:block;color:${theme.color};letter-spacing:.07em;text-transform:uppercase;font-weight:700}h1{font-size:clamp(26px,6vw,45px);line-height:1.1;overflow-wrap:anywhere}blockquote{border-left:3px solid #d9e2db;margin:25px 0;padding-left:18px;font-size:clamp(18px,4vw,26px);line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}a{display:inline-block;background:#244c43;color:white;border-radius:8px;padding:12px 16px;text-decoration:none;font-weight:650}</style></head>
<body><main><small>${e(theme.mark)} &nbsp; ${e(theme.label)}</small><h1>${e(title)}</h1><blockquote>${e(card.message)}</blockquote><a href="/messages?remix=${token}">Make your own version</a></main></body></html>`
  res.writeHead(200, {
    'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'public, max-age=3600',
    'X-Robots-Tag':'noindex, nofollow', 'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    'Referrer-Policy':'no-referrer',
  })
  res.end(req.method === 'HEAD' ? undefined : html)
}
