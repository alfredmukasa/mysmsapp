import { Link } from 'react-router-dom'
import '../Styles/workspace.css'

export default function HomePage() {
  return <main className="ws">
    <nav className="ws-top" aria-label="Main navigation"><Link className="ws-brand" aria-current="page" to="/">My SMS App</Link><Link to="/tools">File tools</Link><Link to="/messages">Messages</Link></nav>
    <header className="ws-header ws-home-header"><p className="ws-kicker">EVERYDAY UTILITIES</p><h1>Useful tools. Nothing in the way.</h1><p>Work with a file or send a message that feels like yours.</p></header>
    <div className="ws-grid ws-home-grid">
      <section className="ws-panel"><p className="ws-kicker">01 / FILES</p><h2>File workspace</h2><p>Convert supported formats, merge PDFs, and extract text without uploading your files.</p><Link className="ws-primary" to="/tools">Open file tools</Link></section>
      <section className="ws-panel"><p className="ws-kicker">02 / MESSAGES</p><h2>Message studio</h2><p>Write a personal message and share a link to a designed card.</p><Link className="ws-primary" to="/messages">Create a message</Link></section>
    </div>
    <footer className="ws-footer"><Link to="/about">About</Link><Link to="/video-downloader">Video downloader</Link></footer>
  </main>
}
