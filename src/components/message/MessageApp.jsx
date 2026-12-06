import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { decodeCard, encodeCard, themes } from '../../share/cards.mjs'
import { predefinedMessages } from './predefinedMessages'
import '../../Styles/workspace.css'

export default function MessageApp() {
  const [query] = useSearchParams()
  const remix = decodeCard(query.get('remix'))
  const [name, setName] = useState('')
  const [message, setMessage] = useState(remix?.message || '')
  const [theme, setTheme] = useState(remix?.theme || 'greetings')
  const [search, setSearch] = useState('')
  const [feedback, setFeedback] = useState('')
  const [link, setLink] = useState('')
  const suggestions = useMemo(() => Object.values(predefinedMessages).flat()
    .filter(text => text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).slice(0, 6), [search])

  function makeLink(event) {
    event.preventDefault()
    try {
      const next = window.location.origin + '/s/' + encodeCard({ v:1, name, message, theme })
      setLink(next)
      setFeedback('Your link is ready.')
    } catch (error) { setFeedback(error.message) }
  }

  async function share(native = false) {
    try {
      if (native && navigator.share) await navigator.share({ url: link })
      else { await navigator.clipboard.writeText(link); setFeedback('Link copied.') }
    } catch (error) {
      if (error.name !== 'AbortError') setFeedback('Copy the link directly from the box below.')
    }
  }
  function edit(setter, value) { setter(value); setLink(''); setFeedback('') }

  return <main className="ws">
    <nav className="ws-top" aria-label="Main navigation"><Link className="ws-brand" to="/">My SMS App</Link><Link to="/tools">File tools</Link><Link aria-current="page" to="/messages">Messages</Link></nav>
    <header className="ws-header"><p className="ws-kicker">MESSAGE STUDIO</p><h1>Make it personal.</h1><p>Write a message and share it as a link with a designed preview.</p></header>
    <div className="ws-grid">
      <section className="ws-panel">
        <h2>Your message</h2>
        <form onSubmit={makeLink} className="ws-form">
          <label>Your name<input required maxLength={40} value={name} onChange={event => edit(setName, event.target.value)} placeholder="How you want to sign it" /></label>
          <label>Message<textarea required rows={5} maxLength={320} value={message} onChange={event => edit(setMessage, event.target.value)} placeholder="Write something worth sending…" /><small>{message.length}/320</small></label>
          <label>Card style<select value={theme} onChange={event => edit(setTheme, event.target.value)}>{Object.entries(themes).map(([id, card]) => <option key={id} value={id}>{card.label}</option>)}</select></label>
          <p className="ws-note">Anyone with the link can read the name and message. Chat apps may fetch and cache the preview. Don’t include private information.</p>
          <button className="ws-primary" type="submit">Create share link</button>
        </form>
        {link && <div className="ws-share"><label>Share link<input aria-label="Share link" readOnly value={link} onFocus={event => event.currentTarget.select()} /></label>
          <div className="ws-actions"><button className="ws-primary" onClick={() => share()}>Copy link</button>{typeof navigator.share === 'function' && <button onClick={() => share(true)}>Share link</button>}<a href={link} target="_blank" rel="noreferrer">Open card</a></div>
        </div>}
        <p className="ws-status" role="status">{feedback}</p>
      </section>
      <aside className="ws-panel">
        <h2>Card preview</h2>
        <div className="ws-card" style={{ borderTopColor:themes[theme].color }}>
          <small style={{color:themes[theme].color}}>{themes[theme].mark} &nbsp; {themes[theme].label}</small>
          <strong>{name.trim() ? 'From ' + name.trim() : 'Your name'}</strong>
          <p>{message.trim() || 'Your message will appear here.'}</p>
        </div>
        <p className="ws-note">Messaging apps decide how much of a preview to show. The full message is always on the card page.</p>
        <details className="ws-templates"><summary>Browse message ideas</summary>
          <label>Find a template<input value={search} onChange={event => setSearch(event.target.value)} /></label>
          {suggestions.map((text, i) => <button key={i} onClick={() => edit(setMessage, text.slice(0, 320))}>{text}</button>)}
          {!suggestions.length && <p>No matching templates.</p>}
        </details>
      </aside>
    </div>
  </main>
}
