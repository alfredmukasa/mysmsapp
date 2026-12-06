import { Link } from 'react-router-dom'
import { AppNav, WorkspaceHeader } from '../workspace/Chrome'

export default function AboutPage(){
  return <main className="ws">
    <AppNav/>
    <WorkspaceHeader overline="ABOUT" title="Small tools for everyday work." description="My SMS App puts file tools, message cards and video tools into one workspace." />
    <div className="ws-grid">
      <section className="ws-panel ws-enter"><h2>Your files stay on your device</h2><p className="ws-note">The file workspace processes your documents and images in the browser. English image text extraction loads its model from this site.</p><Link to="/tools">Open file tools</Link></section>
      <section className="ws-panel ws-enter"><h2>Share a message as a card</h2><p className="ws-note">Your name and message are readable through the link. The app does not send SMS itself. Preview appearance depends on the app that opens the link.</p><Link to="/messages">Open message studio</Link></section>
    </div>
  </main>
}
