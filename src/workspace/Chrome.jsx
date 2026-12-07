import { useEffect, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { Check, CirclePlay, Files, Info, LayoutGrid, LoaderCircle, MessageSquareText, Volume2, VolumeX } from 'lucide-react'
import '../Styles/workspace.css'

const links = [
  ['/', 'Home', LayoutGrid],
  ['/tools', 'Files', Files],
  ['/messages', 'Messages', MessageSquareText],
  ['/video-downloader', 'Video', CirclePlay],
]

export function AppNav() {
  return <header className="ws-shell-header">
    <a className="ws-skip" href="#workspace-start">Skip to workspace</a>
    <NavLink className="ws-brand" to="/" end><span className="ws-brand-icon"><MessageSquareText size={17} strokeWidth={1.8} /></span><span>My SMS App<small className="ws-brand-caption">Everyday tools</small></span></NavLink>
    <span className="ws-rail-label">WORKSPACE</span>
    <nav className="ws-top" aria-label="Main navigation">
      {links.map(([path,label,Icon])=><NavLink key={path} to={path} end={path==='/'}><Icon size={19} strokeWidth={1.7} /><span>{label}</span></NavLink>)}
    </nav>
    <NavLink className="ws-rail-about" to="/about"><Info size={17} strokeWidth={1.7}/> About</NavLink>
  </header>
}

export function WorkspaceHeader({overline,title,description,children}) {
  return <header id="workspace-start" className="ws-header ws-enter" tabIndex={-1}>
    <div><p className="ws-kicker">{overline}</p><h1>{title}</h1><p className="ws-subtitle">{description}</p></div>
    {children}
  </header>
}

export function useSound() {
  const [enabled,setEnabled] = useState(() => {
    try { return localStorage.getItem('mysms-ui-sounds') === 'on' } catch { return false }
  })
  const audio = useRef(null)
  useEffect(() => () => { if (audio.current?.state !== 'closed') void audio.current?.close().catch(() => {}) }, [])
  function play(kind, trusted = false) {
    if (!enabled && !trusted) return
    try {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (!Audio) return
      const ctx = audio.current ?? new Audio()
      audio.current = ctx
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
      const tone = ctx.createOscillator(), volume = ctx.createGain(), now = ctx.currentTime
      tone.type = 'sine'
      tone.frequency.setValueAtTime(kind === 'success' ? 525 : 410, now)
      tone.frequency.exponentialRampToValueAtTime(kind === 'success' ? 780 : 480, now + .11)
      volume.gain.setValueAtTime(.0001, now)
      volume.gain.exponentialRampToValueAtTime(.028, now + .045)
      volume.gain.exponentialRampToValueAtTime(.0001, now + .17)
      tone.connect(volume); volume.connect(ctx.destination)
      tone.start(now); tone.stop(now + .19)
      tone.onended = () => { tone.disconnect(); volume.disconnect() }
    } catch { /* The UI works without audio permissions. */ }
  }
  function toggle() {
    const next = !enabled
    setEnabled(next)
    try { localStorage.setItem('mysms-ui-sounds',next ? 'on' : 'off') } catch { /* optional */ }
    if (next) play('tap',true)
  }
  return { enabled,toggle,play }
}

export function SoundToggle({sound}) {
  const Icon = sound.enabled ? Volume2 : VolumeX
  return <button className="ws-sound" type="button" aria-pressed={sound.enabled} onClick={sound.toggle}><Icon size={16} strokeWidth={1.75} /><span>Sound {sound.enabled?'on':'off'}</span></button>
}

export function Progress({job}) {
  if (!job) return null
  const done = job.state === 'done'
  const known = Number.isFinite(job.percent)
  return <div className="ws-progress ws-enter" aria-label="Operation status">
    <div className="ws-progress-title">
      <span className={'ws-progress-icon'+(done?' is-done':'')}>{done?<Check size={16}/>:<LoaderCircle size={16} className="ws-spin"/>}</span>
      <span className="ws-progress-text" role="status">{job.label}{job.detail && <small>{job.detail}</small>}</span>
      {known && <span className="ws-progress-amount" aria-hidden="true">{Math.round(job.percent)}%</span>}
    </div>
    <div className={'ws-progress-track'+(known?'':' is-indeterminate')} role="progressbar" aria-label={job.label} aria-valuemin={0} aria-valuemax={100} {...(known?{'aria-valuenow':Math.round(job.percent)}:{})}>
      <span style={known?{width:Math.round(job.percent)+'%'}:undefined} />
    </div>
  </div>
}
