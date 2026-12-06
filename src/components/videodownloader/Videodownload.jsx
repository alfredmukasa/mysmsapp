import { useEffect, useRef, useState } from 'react'
import { CirclePlay, Download, Link2, ScanLine, X } from 'lucide-react'
import { AppNav, Progress, SoundToggle, WorkspaceHeader, useSound } from '../../workspace/Chrome'

const API = (import.meta.env.VITE_VIDEO_API_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '')).replace(/\/$/,'')
const MAX = 256 * 1024 * 1024
const bytes = amount => new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(amount / 1048576)+' MB'

function isYouTube(value) {
  try { const url=new URL(value);return url.protocol==='https:'&&['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(url.hostname) } catch { return false }
}
async function requestVideo(route, payload, signal) {
  let response
  try {response=await fetch(API+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal})}
  catch(error) {if(error.name==='AbortError')throw error;throw Error('The video service could not be reached. Check the connection and try again.')}
  if(!response.ok) {
    const body=await response.json().catch(()=>null)
    throw Error(body?.message || (response.status===404?'The video service is not connected.':'The video service couldn’t complete this request.'))
  }
  return response
}

async function readMedia(response, signal, update) {
  if (!response.headers.get('Content-Type')?.match(/^(video\/|application\/octet-stream)/i)) throw Error('The video service did not return a video.')
  const size=Number(response.headers.get('Content-Length'))||0
  if(size>MAX) throw Error('Choose a lower quality. This download exceeds 256 MB.')
  if(!response.body) return response.blob()
  const reader=response.body.getReader(), chunks=[]
  let received=0,last=0
  try {
    while(true) {
      signal.throwIfAborted()
      const {done,value}=await reader.read()
      if(done)break
      received+=value.byteLength
      if(received>MAX) throw Error('Choose a lower quality. This download exceeds 256 MB.')
      chunks.push(value)
      const now=performance.now()
      if(now-last>100) {update({percent:size?Math.min(99,received/size*100):undefined,detail:size?bytes(received)+' of '+bytes(size):bytes(received)+' received'});last=now}
    }
  } catch(error) {
    await reader.cancel().catch(()=>{})
    throw error
  } finally {reader.releaseLock()}
  if (!received) throw Error('The video service returned an empty file.')
  return new Blob(chunks,{type:'video/mp4'})
}

export default function VideoDownload() {
  const [url,setUrl]=useState('')
  const [result,setResult]=useState(null)
  const [quality,setQuality]=useState('')
  const [preview,setPreview]=useState('')
  const [feedback,setFeedback]=useState('')
  const [busy,setBusy]=useState(false)
  const [job,setJob]=useState(null)
  const current=useRef(null), previewUrl=useRef('')
  const sound=useSound()
  useEffect(()=>()=>{current.current?.abort();if(previewUrl.current)URL.revokeObjectURL(previewUrl.current)},[])

  function clearPreview(){
    if(previewUrl.current)URL.revokeObjectURL(previewUrl.current)
    previewUrl.current='';setPreview('')
  }
  async function perform(kind){
    if(!API||busy)return
    const link=url.trim()
    if(!isYouTube(link)){setFeedback('Enter a valid HTTPS YouTube link.');return}
    if(kind!=='video-info'&&!quality)return
    const controller=new AbortController();current.current=controller
    const label=kind==='video-info'?'Checking video…':kind==='preview'?'Loading preview…':'Downloading video…'
    const timeout=window.setTimeout(()=>controller.abort('timeout'),120000)
    setFeedback('');setBusy(true);setJob({label});sound.play('tap')
    try {
      const response=await requestVideo(kind,{url:link,...(kind==='video-info'?{}:{quality:JSON.parse(quality)})},controller.signal)
      if(kind==='video-info'){
        const data=await response.json()
        const options=data.qualities?.filter(q=>typeof q==='string'||typeof q?.quality==='string')
        if(!options?.length)throw Error('No downloadable formats were returned for this video.')
        setResult({...data,qualities:options});setQuality(JSON.stringify(typeof options[0]==='string'?{quality:options[0]}:options[0]))
        setJob({label:'Video checked',state:'done',percent:100})
      }else{
        const media=await readMedia(response,controller.signal,state=>setJob({label,...state}))
        const objectUrl=URL.createObjectURL(media)
        if(kind==='preview'){clearPreview();previewUrl.current=objectUrl;setPreview(objectUrl)}
        else {
          const a=document.createElement('a')
          a.href=objectUrl;a.download=((result.title||'video').replace(/[^\p{L}\p{N} _-]/gu,'').trim().slice(0,80)||'video')+'.mp4'
          document.body.append(a);a.click();a.remove()
          window.setTimeout(()=>URL.revokeObjectURL(objectUrl),30000)
        }
        setJob({label:kind==='preview'?'Preview ready':'Download ready',detail:bytes(media.size),state:'done',percent:100})
        sound.play('success')
      }
    }catch(error){setFeedback(controller.signal.aborted?(controller.signal.reason==='timeout'?'The video service timed out.':'Request cancelled.'):error.message||'The video service could not complete this request.');setJob(null)}
    finally{window.clearTimeout(timeout);setBusy(false);current.current=null}
  }

  return <main className="ws">
    <AppNav />
    <WorkspaceHeader overline="VIDEO TOOLS" title="YouTube video tools." description="Check a link and choose an available quality."><SoundToggle sound={sound}/></WorkspaceHeader>
    <div className="ws-video-grid">
      <section className="ws-panel ws-enter">
        <h2>Video link</h2>
        {!API&&<p className="ws-note" role="status">The download service is not connected to this deployment.</p>}
        <form className="ws-form" onSubmit={event=>{event.preventDefault();void perform('video-info')}}>
          <label>YouTube URL<input type="url" required placeholder="https://www.youtube.com/watch?v=…" disabled={busy||!API} value={url} onChange={event=>{setUrl(event.target.value);setResult(null);setQuality('');setJob(null);setFeedback('');clearPreview()}}/></label>
          <div className="ws-actions"><button className="ws-primary" disabled={!API||busy||!url.trim()}><Link2 size={17}/> Check link</button>{busy&&<button type="button" onClick={()=>current.current?.abort()}><X size={16}/> Cancel</button>}</div>
        </form>
        {result&&<div className="ws-video-settings ws-enter">
          <h3>{result.title||'Available qualities'}</h3>
          <label>Quality<select value={quality} disabled={busy} onChange={event=>setQuality(event.target.value)}>
            {result.qualities.map((q,index)=>{const option=typeof q==='string'?{quality:q}:q;return <option key={index} value={JSON.stringify(option)}>{option.quality}</option>})}
          </select></label>
          <div className="ws-actions"><button onClick={()=>perform('preview')} disabled={busy||!quality}><CirclePlay size={17}/> Preview</button><button className="ws-primary" onClick={()=>perform('download')} disabled={busy||!quality}><Download size={17}/> Download</button></div>
        </div>}
        <Progress job={job}/>
        {preview&&<video src={preview} controls playsInline preload="metadata"/>}
        <p className="ws-status" role="status">{feedback}</p>
      </section>
      <aside className="ws-panel ws-enter"><span className="ws-tile"><ScanLine size={20}/></span><h2 style={{marginTop:13}}>Download progress</h2><p className="ws-note">When the server reports the file size, you’ll see a percentage. Otherwise, you’ll see the amount received as it downloads.</p><p className="ws-note">Only download videos you own or have permission to save.</p></aside>
    </div>
  </main>
}
