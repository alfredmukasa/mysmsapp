import { Link } from 'react-router-dom'
import { ArrowUpRight, CirclePlay, Files, MessageSquareText, ShieldCheck } from 'lucide-react'
import { AppNav, WorkspaceHeader } from '../workspace/Chrome'

const destinations = [
  { path:'/tools', id:'01 / FILE TOOLS', name:'File workspace', action:'Open file tools',detail:'Convert formats, merge PDFs, and pull text from documents or images.', icon:Files },
  { path:'/messages', id:'02 / MESSAGES', name:'Message studio', action:'Create a card',detail:'Start with a template or write your own message. Share it as a personal card.', icon:MessageSquareText },
  { path:'/video-downloader', id:'03 / VIDEO', name:'Video tools', action:'Open video tools',detail:'Download a direct video file or open a YouTube preview.', icon:CirclePlay },
]

export default function HomePage() {
  return <main className="ws">
    <AppNav />
    <WorkspaceHeader overline="YOUR WORKSPACE" title="Your everyday workspace." description="Convert a file, write a personal message, or save a video from a direct link." />
    <div className="ws-section-label"><span>Quick start</span><span>3 tools</span></div>
    <section className="ws-home-grid" aria-label="Workspace tools">
      {destinations.map(({path,id,name,action,detail,icon:Icon}) => <Link key={path} to={path} className="ws-panel ws-launch-card ws-enter">
        <div className="ws-launch-top"><span className="ws-tile"><Icon size={22} strokeWidth={1.7}/></span></div>
        <p className="ws-kicker">{id}</p><h2>{name}</h2><p className="ws-launch-description">{detail}</p><span className="ws-launch-action">{action}<ArrowUpRight size={16} strokeWidth={1.6}/></span>
      </Link>)}
    </section>
    <footer className="ws-footer"><span><ShieldCheck size={15}/> File conversions run on your device.</span><Link to="/about">About</Link></footer>
  </main>
}
