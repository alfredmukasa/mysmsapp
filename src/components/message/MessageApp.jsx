import { useMemo, useState } from 'react'
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Copy, Gift, Heart, Lightbulb, Link2, MessageSquare, Send, ThumbsUp } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { decodeCard, encodeCard, themes } from '../../share/cards.mjs'
import { predefinedMessages } from './predefinedMessages'
import { AppNav, SoundToggle, WorkspaceHeader, useSound } from '../../workspace/Chrome'

const library = [
  ['Greetings','greetings',['greetings','Good Morning','GoodNight']],
  ['Warm wishes','birthday',['Celebration','Christmas']],
  ['Love','love',['love','Friendship']],
  ['Thank you','thanks',['ThankYou']],
  ['Encouragement','encouragement',['motivational','Inspirational','Positive Affirmations','Motivationfor Work']],
  ['Just for fun','greetings',['jokes','Quotes','Wisdom','Weather']],
]
const themeIcons = {greetings:MessageSquare,birthday:Gift,love:Heart,thanks:ThumbsUp,celebration:Gift,encouragement:Lightbulb}

export default function MessageApp() {
  const [query] = useSearchParams()
  const remix = decodeCard(query.get('remix'))
  const [name,setName] = useState('')
  const [message,setMessage] = useState(remix?.message || '')
  const [theme,setTheme] = useState(remix?.theme || 'greetings')
  const [search,setSearch] = useState('')
  const [category,setCategory] = useState(0)
  const [page,setPage] = useState(0)
  const perPage = 3
  const [feedback,setFeedback] = useState('')
  const [link,setLink] = useState('')
  const sound = useSound()
  const Icon = themeIcons[theme]
  const suggestions = useMemo(() => {
    const match = search.trim().toLocaleLowerCase()
    return (match ? library : [library[category]]).flatMap(([,type,groups]) => groups.flatMap(group =>
      (predefinedMessages[group]||[]).map(text=>({text,type}))))
      .filter(({text}) => !match || text.toLocaleLowerCase().includes(match))
  },[search,category])

  function makeLink(event) {
    event.preventDefault()
    try {
      const next = window.location.origin + '/s/' + encodeCard({v:1,name,message,theme})
      setLink(next)
      setFeedback('Your link is ready.')
      sound.play('success')
    } catch (error) { setFeedback(error.message) }
  }

  async function copyText() {
    try { await navigator.clipboard.writeText(message); setFeedback('Message copied.'); sound.play('success') }
    catch { setFeedback('Select and copy the text from the message box.') }
  }

  async function share(native = false) {
    try {
      if (native && navigator.share) await navigator.share({url:link})
      else { await navigator.clipboard.writeText(link); setFeedback('Link copied.'); sound.play('success') }
    } catch (error) {
      if (error.name !== 'AbortError') setFeedback('Copy the link directly from the box below.')
    }
  }
  function edit(setter,value) { setter(value); setLink(''); setFeedback('') }
  function fill(text,type) {
    edit(setMessage,text.slice(0,320))
    setTheme(type)
    sound.play('tap')
  }

  return <main className="ws">
    <AppNav />
    <WorkspaceHeader overline="MESSAGE STUDIO" title="Make it personal." description="Pick a message to make your own, or write one from scratch." ><SoundToggle sound={sound} /></WorkspaceHeader>
    <div className="ws-studio">
      <section className="ws-panel ws-library ws-enter" aria-labelledby="message-library">
        <div className="ws-library-head"><div><h2 id="message-library">Message templates</h2><p className="ws-note">Choose one to edit and sign.</p></div><span className="ws-tile"><MessageSquare size={19} strokeWidth={1.7}/></span></div>
        <label>Find a template<input placeholder="Try “thank you”" value={search} onChange={event=>{setSearch(event.target.value);setPage(0)}} /></label>
        <div className="ws-category-bar" aria-label="Template categories">
          {library.map(([label],index)=><button key={label} type="button" aria-pressed={!search.trim()&&category===index} onClick={()=>{setCategory(index);setSearch('');setPage(0)}}>{label}</button>)}
        </div>
        <div className="ws-template-list" aria-label="Message examples">
          {suggestions.slice(page*perPage,(page+1)*perPage).map(({text,type},i)=><button className="ws-template" key={text+i} onClick={()=>fill(text,type)} aria-pressed={message===text.slice(0,320)}><span>{text}</span>{message===text.slice(0,320)?<Check size={15}/>:<ArrowUpRight size={15} strokeWidth={1.6}/>}</button>)}
        </div>
        {!suggestions.length && <p className="ws-note">No matching templates. Try a different word.</p>}
        {suggestions.length>0&&<div className="ws-template-meta">
          <p className="ws-note">{page*perPage+1}–{Math.min((page+1)*perPage,suggestions.length)} of {suggestions.length}</p>
          {suggestions.length>perPage&&<div className="ws-actions">
            <button type="button" aria-label="Previous templates" disabled={page===0} onClick={()=>setPage(page-1)}><ChevronLeft size={16}/></button>
            <button type="button" aria-label="Next templates" disabled={(page+1)*perPage>=suggestions.length} onClick={()=>setPage(page+1)}><ChevronRight size={16}/></button>
          </div>}
        </div>}
      </section>
      <section className="ws-panel ws-composer ws-enter">
        <h2>Your message</h2>
        <form onSubmit={makeLink} className="ws-form">
          <label>Your name<input required maxLength={40} value={name} onChange={event=>edit(setName,event.target.value)} placeholder="How you want to sign it" /></label>
          <label>Message<textarea required rows={5} maxLength={320} value={message} onChange={event=>edit(setMessage,event.target.value)} placeholder="Write something worth sending…" /><small>{message.length}/320</small></label>
          <label>Card style<select value={theme} onChange={event=>edit(setTheme,event.target.value)}>{Object.entries(themes).map(([id,card])=><option key={id} value={id}>{card.label}</option>)}</select></label>
          <p className="ws-note">Anyone with the link can read the name and message. Don’t include private information.</p>
          <div className="ws-actions"><button className="ws-primary" type="submit"><Link2 size={17} strokeWidth={1.65}/> Create share link</button>
          <button type="button" disabled={!message.trim()} onClick={copyText}><Copy size={16}/> Copy text</button></div>
        </form>
        {link && <div className="ws-share ws-enter"><label>Share link<input aria-label="Share link" readOnly value={link} onFocus={event=>event.currentTarget.select()} /></label>
          <div className="ws-actions"><button className="ws-primary" onClick={()=>share()}><Copy size={15}/> Copy link</button>{typeof navigator.share==='function'&&<button onClick={()=>share(true)}><Send size={15}/> Share link</button>}<a href={link} target="_blank" rel="noreferrer">Open card</a></div>
        </div>}
        <p className="ws-status" role="status">{feedback}</p>
      </section>
      <aside className="ws-panel ws-preview ws-enter">
        <h2>Card preview</h2>
        <article className="ws-card" aria-label="Message card preview">
          <div className="ws-card-top"><span className="ws-tile"><Icon size={20} strokeWidth={1.7}/></span><div><small>{themes[theme].label}</small><strong>{name.trim()?'From '+name.trim():'Your name'}</strong></div></div>
          <p>{message.trim()||'Your message will appear here.'}</p>
        </article>
        <p className="ws-note">Chat apps decide how much to show in a preview. The card link opens the full message.</p>
      </aside>
    </div>
  </main>
}
