import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CirclePlay, Download, FileVideo2, Link2, X } from 'lucide-react'
import { AppNav, Progress, SoundToggle, WorkspaceHeader, useSound } from '../../workspace/Chrome'
import { getMedia, parseVideoLink, prettyBytes } from './media'

const studio='https://studio.youtube.com/'
const sample='/media/video-sample.mp4'

export default function VideoDownload() {
  const [input,setInput]=useState('')
  const [selected,setSelected]=useState(null)
  const [preview,setPreview]=useState(false)
  const [feedback,setFeedback]=useState('')
  const [busy,setBusy]=useState(false)
  const [job,setJob]=useState(null)
  const current=useRef(null)
  const sound=useSound()
  useEffect(()=>()=>current.current?.abort(),[])

  function reset(value) {
    setInput(value);setSelected(null);setFeedback('');setJob(null);setPreview(false)
  }
  function inspect(event) {
    event.preventDefault()
    if(busy)return
    setFeedback('');setJob(null);setPreview(false)
    try {setSelected(parseVideoLink(input));sound.play('tap')}
    catch(error){setSelected(null);setFeedback(error.message)}
  }
  function useSample() {
    reset('')
    setSelected({kind:'file',url:new URL(sample,window.location.origin).href,sample:true})
    sound.play('tap')
  }
  async function download() {
    if(selected?.kind!=='file'||busy)return
    const controller=new AbortController();current.current=controller
    const deadline=window.setTimeout(()=>controller.abort('timeout'),120000)
    setFeedback('');setBusy(true);setJob({label:'Connecting to the file host…'});sound.play('tap')
    try {
      const {blob,name}=await getMedia(selected.url,{signal:controller.signal,onProgress:state=>setJob({label:'Downloading video…',...state})})
      const link=document.createElement('a'), objectUrl=URL.createObjectURL(blob)
      link.href=objectUrl;link.download=name;document.body.append(link);link.click();link.remove()
      window.setTimeout(()=>URL.revokeObjectURL(objectUrl),30000)
      setJob({label:'Download ready',detail:name+' · '+prettyBytes(blob.size),state:'done',percent:100})
      sound.play('success')
    }catch(error) {
      setJob(null)
      setFeedback(controller.signal.aborted?(controller.signal.reason==='timeout'?'The file host took too long. Try again.':'Download cancelled.'):error.message||'The video could not be downloaded.')
    }finally{
      window.clearTimeout(deadline);setBusy(false);current.current=null
    }
  }

  return <main className="ws">
    <AppNav />
    <WorkspaceHeader overline="VIDEO TOOLS" title="Preview or download a video." description="Save a direct video file, or open a YouTube video in the official player."><SoundToggle sound={sound}/></WorkspaceHeader>
    <div className="ws-video-grid">
      <section className="ws-panel ws-enter">
        <div className="ws-panel-heading"><h2>Video link</h2><span className="ws-tag">Preview &amp; download</span></div>
        <form className="ws-form" onSubmit={inspect}>
          <label>Video URL<input type="url" required placeholder="https://example.com/video.mp4" disabled={busy} value={input} onChange={event=>reset(event.target.value)}/></label>
          <div className="ws-actions"><button className="ws-primary" disabled={busy||!input.trim()}><Link2 size={17}/> Check link</button><button type="button" disabled={busy} onClick={useSample}>Try a sample</button></div>
        </form>
        {selected?.kind==='file'&&<div className="ws-video-settings ws-enter">
          <div className="ws-panel-heading"><h3>{selected.sample?'Built-in sample':'Direct video file'}</h3><span className="ws-tag">File link</span></div>
          <p className="ws-note">{selected.sample?'This short clip was created for testing.':'Only download files you own or have permission to save.'}</p>
          <div className="ws-actions">
            <button className="ws-primary" disabled={busy} onClick={download}><Download size={17}/> Download video</button>
            <button disabled={busy} onClick={()=>{setPreview(!preview);setFeedback('')}}><CirclePlay size={17}/>{preview?'Hide preview':'Preview file'}</button>
            {busy&&<button onClick={()=>current.current?.abort()}><X size={16}/> Cancel</button>}
            <a href={selected.url} target="_blank" rel="noreferrer">Open source <ArrowUpRight size={13}/></a>
          </div>
          <Progress job={job}/>
          {preview&&<video src={selected.url} crossOrigin="anonymous" controls playsInline preload="metadata" onError={()=>setFeedback('This file could not be played in your browser. You can still try downloading it.')}/>}
        </div>}
        {selected?.kind==='youtube'&&<div className="ws-video-settings ws-enter">
          <div className="ws-panel-heading"><h3>YouTube video</h3><span className="ws-tag">Player only</span></div>
          <p className="ws-note">Watch here or on YouTube. To save a video you uploaded, use the download option in YouTube Studio.</p>
          <div className="ws-actions">
            <button className="ws-primary" onClick={()=>setPreview(!preview)}><CirclePlay size={17}/>{preview?'Hide player':'Load YouTube player'}</button>
            <a href={selected.watch} target="_blank" rel="noreferrer">Open on YouTube <ArrowUpRight size={13}/></a>
            <a href={studio} target="_blank" rel="noreferrer">Open YouTube Studio <ArrowUpRight size={13}/></a>
          </div>
          {preview&&<iframe className="ws-video-frame" title="YouTube video player" src={selected.embed} referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen/>}
        </div>}
        <p className="ws-status" role="status">{feedback}</p>
      </section>
      <aside className="ws-panel ws-enter"><span className="ws-tile"><FileVideo2 size={21} strokeWidth={1.65}/></span><h2 style={{marginTop:13}}>What works here</h2>
        <p className="ws-note">Direct MP4, MOV, M4V, and WebM files up to 128 MB. The source must allow downloads from this website.</p>
        <p className="ws-note">For YouTube, the app opens the official player. It doesn’t turn watch links into video files.</p>
      </aside>
    </div>
  </main>
}
