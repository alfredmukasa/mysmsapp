export const themes = {
  greetings: { label: 'Greeting', color: '#35665b', mark: '✦' },
  birthday: { label: 'Birthday', color: '#905374', mark: '✿' },
  love: { label: 'Love', color: '#a6454e', mark: '♥' },
  thanks: { label: 'Thank you', color: '#695892', mark: '✴' },
  celebration: { label: 'Celebration', color: '#926228', mark: '✷' },
  encouragement: { label: 'Encouragement', color: '#42678b', mark: '✧' },
}
const own = (key) => Object.hasOwn(themes, key)
const size = (input) => Array.from(input).length

export function normalize(card) {
  if (card?.v !== 1 || typeof card.name !== 'string' || typeof card.message !== 'string') return null
  const name = card.name.trim()
  const message = card.message.trim()
  if (!name || !message || size(name) > 40 || size(message) > 320 || name.includes('\n')) return null
  return { v: 1, name, message, theme: own(card.theme) ? card.theme : 'greetings' }
}

export function encodeCard(draft) {
  const card = normalize(draft)
  if (!card) throw new Error('Enter a name and a message within the character limits.')
  const bytes = new TextEncoder().encode(JSON.stringify(card))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function decodeCard(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,2200}$/.test(value)) return null
  try {
    const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
    return normalize(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)))))
  } catch { return null }
}
