import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { escapeHtml as e, getCard, reject } from '../src/share/server.mjs'

const font = fileURLToPath(new URL('../public/fonts/DejaVuSans.ttf', import.meta.url))

function wrap(text, limit) {
  const result = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    if (line && [...line + ' ' + word].length <= limit) { line += ' ' + word; continue }
    if (line) { result.push(line); line = '' }
    const points = [...word]
    while (points.length > limit) result.push(points.splice(0,limit).join(''))
    line = points.join('')
  }
  if (line) result.push(line)
  return result
}

export default function handler(req, res) {
  const data = getCard(req)
  if (!data) return reject(res)
  const { card, theme } = data
  const long = [...card.message].length > 175
  const lines = wrap(card.message, long ? 47 : 36)
  const lineHeight = long ? 36 : 43
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#edf0e9"/><rect x="61" y="48" width="1078" height="534" rx="26" fill="#fff"/><path d="M87 48h1026a26 26 0 0 1 23 15H64a26 26 0 0 1 23-15" fill="${theme.color}"/>
  <g font-family="DejaVu Sans"><circle cx="130" cy="114" r="22" fill="${theme.color}"/><text x="130" y="122" text-anchor="middle" font-size="23" fill="#fff">${e(theme.mark)}</text>
  <text x="167" y="122" font-size="24" letter-spacing="3" fill="${theme.color}">${e(theme.label.toUpperCase())}</text>
  <text x="108" y="184" font-size="38" font-weight="bold" fill="#1d2926">${e('From ' + card.name)}</text>
  <g fill="#1d2926" font-size="${long ? 28 : 35}">${lines.map((line,i) => `<text x="108" y="${245+i*lineHeight}">${e(line)}</text>`).join('')}</g>
  <text x="108" y="543" font-size="17" letter-spacing="2" fill="#53675d">MY SMS APP</text></g></svg>`
  const png = new Resvg(svg, { font: { fontFiles:[font], loadSystemFonts:false, defaultFontFamily:'DejaVu Sans' } }).render().asPng()
  res.writeHead(200, {'Content-Type':'image/png','Content-Length':png.length,'Cache-Control':'public, max-age=86400','X-Robots-Tag':'noindex'})
  res.end(req.method === 'HEAD' ? undefined : png)
}
