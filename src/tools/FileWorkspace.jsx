import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, Braces, CloudUpload, Download, File, FileImage, FilePlus2, FileText, Images, ScanText, Scissors, Workflow } from 'lucide-react'
import { detect, labels, runTool, tools } from './convert'
import { AppNav, Progress, SoundToggle, WorkspaceHeader, useSound } from '../workspace/Chrome'

const maxBytes = 50 * 1024 * 1024
const groups = [
  ['Convert',['pdf','html','png','jpg','webp']],
  ['PDF actions',['merge','split','pages']],
  ['Extract',['txt']],
]
const toolIcons = {pdf:FilePlus2,html:Braces,txt:ScanText,png:FileImage,jpg:FileImage,webp:FileImage,merge:Workflow,split:Scissors,pages:Images}

function Thumbnail({file}) {
  const [url,setUrl]=useState('')
  useEffect(()=>{
    if(detect(file)!=='image') return
    const next=URL.createObjectURL(file)
    setUrl(next)
    return ()=>URL.revokeObjectURL(next)
  },[file])
  return <span className="ws-thumb">{url?<img src={url} alt="" onError={()=>setUrl('')}/>:detect(file)==='pdf'?<FileText size={19} strokeWidth={1.6}/>:<File size={19} strokeWidth={1.6}/>}</span>
}

export default function FileWorkspace() {
  const [query] = useSearchParams()
  const [files,setFiles] = useState([])
  const [id,setId] = useState(query.get('action') || '')
  const [output,setOutput] = useState(null)
  const [busy,setBusy] = useState(false)
  const [job,setJob] = useState(null)
  const [drag,setDrag] = useState(false)
  const [feedback,setFeedback] = useState('')
  const picker = useRef(null)
  const depth = useRef(0)
  const sound = useSound()
  const ready = files.length > 0
  const types = files.map(detect)
  const options = tools.filter(t=>ready&&types.every(type=>t.formats.includes(type))&&(t.batch?files.length>1:files.length===1))
  const action = options.find(t=>t.id===id)

  function choose(fileList,append=false) {
    if(busy||!fileList?.length)return
    const picked=[...(append?files:[]),...fileList]
    if(picked.length>12||picked.reduce((total,file)=>total+file.size,0)>maxBytes){
      setFeedback('Select at most 12 files totaling 50 MB.');return
    }
    setFiles(picked);setJob(null);setOutput(null)
    setFeedback(!picked.every(detect)?'One or more files are not supported. Choose Markdown, TXT, DOCX, PDF, or an image.':picked.length>1&&!picked.every(file=>detect(file)==='pdf')?'Select one file to convert, or multiple PDFs to merge.':'')
    if(picked.length>1&&picked.every(file=>detect(file)==='pdf'))setId('merge')
    sound.play('tap')
  }

  function select(next) {setId(next);setFeedback('');setJob(null);setOutput(null)}
  function move(index,delta) {
    if(busy||index+delta<0||index+delta>=files.length)return
    const updated=[...files]
    const [file]=updated.splice(index,1)
    updated.splice(index+delta,0,file)
    setFiles(updated);setJob(null);setOutput(null)
    setFeedback(file.name+' moved to position '+(index+delta+1)+'.')
  }
  function save(result) {
    const url=URL.createObjectURL(result.blob)
    const a=document.createElement('a')
    a.href=url;a.download=result.name
    document.body.append(a);a.click();a.remove()
    window.setTimeout(()=>URL.revokeObjectURL(url),30000)
  }

  async function run() {
    if(!action||busy)return
    setBusy(true);setFeedback('');setOutput(null);setJob({label:'Preparing your files…'})
    try {
      const result=await runTool(id,files,(label,percent,detail)=>setJob({label,percent,detail}))
      setOutput(result)
      save(result)
      setJob({state:'done',label:'Download ready',detail:result.name,percent:100})
      sound.play('success')
    }catch(error){setFeedback(error.message||'This file could not be processed.');setJob(null)}
    finally{setBusy(false)}
  }

  return <main className="ws">
    <AppNav />
    <WorkspaceHeader overline="FILE WORKSPACE" title="One place for your files." description="Add a file to see what you can convert, merge, or extract."><SoundToggle sound={sound}/></WorkspaceHeader>
    <div className="ws-grid ws-file-grid">
      <aside className="ws-panel ws-enter">
        <div className="ws-panel-heading"><h2>Actions</h2>{options.length>0&&<span className="ws-tag">{options.length} available</span>}</div>
        <p className="ws-note">{!ready?'Add a file to enable compatible actions.':options.length?'Only actions that work with your selection are enabled.':'No compatible actions for this selection.'}</p>
        <div className="ws-tool-groups">{groups.map(([label,ids])=><section className="ws-tool-group" key={label} aria-label={label}>
          <h3>{label}</h3>
          <div className="ws-tool-list">{ids.map(key=>{
            const tool=tools.find(item=>item.id===key)
            const Icon=toolIcons[key]
            return <button key={key} disabled={busy||!options.includes(tool)} aria-pressed={id===key&&Boolean(action)} onClick={()=>select(key)}><Icon size={16} strokeWidth={1.7}/>{tool.label}</button>
          })}</div>
        </section>)}</div>
      </aside>
      <section className="ws-panel ws-enter">
        <div className="ws-panel-heading"><h2>{action?.label||(ready?'Your files':'Add files')}</h2><span className="ws-tag">{files.length} {files.length===1?'file':'files'}</span></div>
        <div className={'ws-drop'+(drag?' is-drag':'')}
          onDragEnter={event=>{event.preventDefault();depth.current++;if(!busy)setDrag(true)}}
          onDragOver={event=>event.preventDefault()}
          onDragLeave={event=>{event.preventDefault();depth.current=Math.max(0,depth.current-1);if(!depth.current)setDrag(false)}}
          onDrop={event=>{event.preventDefault();depth.current=0;setDrag(false);choose(event.dataTransfer.files)}}>
          <span className="ws-tile"><CloudUpload size={22} strokeWidth={1.65}/></span>
          <strong>{drag?'Drop to add your files':'Drop files here'}</strong>
          <p>Markdown, TXT, DOCX, PDF, PNG, JPG, WebP, GIF, BMP and AVIF</p>
          <input ref={picker} type="file" multiple hidden disabled={busy} aria-label="Select files" onChange={event=>{choose(event.target.files);event.target.value=''}} />
          <button disabled={busy} onClick={()=>picker.current?.click()}>{ready?'Replace files':'Browse files'}</button>
        </div>
        {ready&&<>
          <ul className="ws-files">{files.map((file,i)=><li className="ws-enter" key={file.name+file.lastModified+i}><span className="ws-file-id"><Thumbnail file={file}/><span><strong>{file.name}</strong><small>{labels[detect(file)]||'Unsupported format'} · {Math.max(1,Math.round(file.size/1024))} KB</small></span></span><div className="ws-file-controls">
              {action?.id==='merge'&&<><button type="button" disabled={busy||i===0} onClick={()=>move(i,-1)} aria-label={'Move '+file.name+' up'}><ArrowUp size={15}/></button><button type="button" disabled={busy||i===files.length-1} onClick={()=>move(i,1)} aria-label={'Move '+file.name+' down'}><ArrowDown size={15}/></button></>}
              <button disabled={busy} onClick={()=>{setFiles(files.filter((_,index)=>index!==i));setFeedback('');setJob(null);setOutput(null)}} aria-label={'Remove '+file.name}>Remove</button>
            </div></li>)}</ul>
          <label className="ws-mobile-actions">Choose an action<select aria-label="Choose an action" disabled={busy||!options.length} value={action?.id||''} onChange={event=>select(event.target.value)}><option value="">Select an action</option>{options.map(tool=><option key={tool.id} value={tool.id}>{tool.label}</option>)}</select></label>
          <div className="ws-actions ws-run-bar">
            {types.every(type=>type==='pdf')&&<label className="ws-upload-button">Add PDFs<input type="file" multiple accept=".pdf,application/pdf" disabled={busy} onChange={event=>{choose(event.target.files,true);event.target.value=''}} /></label>}
            <button className="ws-primary" disabled={!action||busy} onClick={run}>{busy?'Working…':action?action.label:'Choose an action'}</button>
          </div>
          <Progress job={job}/>
          {output&&<button type="button" className="ws-repeat" onClick={()=>save(output)}><Download size={16}/> Download again</button>}
          {id==='txt'&&types[0]==='image'&&<p className="ws-note">English OCR. Your image stays in your browser.</p>}
          {id==='pdf'&&['word','text','markdown'].includes(types[0])&&<p className="ws-note">Exports the text into a PDF without the original layout, tables, or images.</p>}
          {id==='pages'&&action&&<p className="ws-note">Exports whole PDF pages as PNGs. It doesn’t extract individual embedded images.</p>}
          {id==='merge'&&action&&<p className="ws-note">PDFs merge in the order shown. Use the arrows to rearrange them.</p>}
        </>}
        <p className="ws-status" role="status">{feedback}</p>
        <p className="ws-note">Files are processed on this device. Maximum combined size: 50 MB.</p>
      </section>
    </div>
  </main>
}
