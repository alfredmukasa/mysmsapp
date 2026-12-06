import { Link } from 'react-router-dom'
import { ArrowUpRight, CirclePlay, Files, MessageSquareText, ShieldCheck } from 'lucide-react'
import { AppNav, WorkspaceHeader } from '../workspace/Chrome'

const destinations = [
  { path:'/tools', id:'01 / FILE TOOLS', name:'File workspace', detail:'Convert formats, merge PDFs, and pull text from documents or images.', icon:Files },
  { path:'/messages', id:'02 / MESSAGES', name:'Message studio', detail:'Start with a template or write your own message. Share it as a personal card.', icon:MessageSquareText },
  { path:'/video-downloader', id:'03 / VIDEO', name:'Video tools', detail:'Check a YouTube link, choose a quality, and follow the download.', icon:CirclePlay },
]

export default function HomePage() {
  return <main className="ws">
    <AppNav />
    <WorkspaceHeader overline="YOUR WORKSPACE" title="Make quick work of everyday tasks." description="Work with your files, create a personal message, or open the video tool." />
    <section className="ws-home-grid" aria-label="Workspace tools">
      {destinations.map(({path,id,name,detail,icon:Icon}) => <Link key={path} to={path} className="ws-panel ws-launch-card ws-enter">
        <div className="ws-launch-top"><span className="ws-tile"><Icon size={22} strokeWidth={1.7}/></span><ArrowUpRight size={18} strokeWidth={1.5}/></div>
        <p className="ws-kicker">{id}</p><h2>{name}</h2><p>{detail}</p>
      </Link>)}
    </section>
    <footer className="ws-footer"><span><ShieldCheck size={15}/> File conversions run on your device.</span><Link to="/about">About</Link></footer>
  </main>
}
