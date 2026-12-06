import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { detect, labels, runTool, tools } from './convert'
import '../Styles/workspace.css'

const maxBytes = 50 * 1024 * 1024

export default function FileWorkspace() {
  const [query] = useSearchParams()
  const [files,setFiles] = useState([])
  const [id,setId] = useState(query.get('action') || '')
  const [busy,setBusy] = useState(false)
  const [feedback,setFeedback] = useState('')
  const picker = useRef(null)
  const ready = files.length > 0
  const types = files.map(detect)
  const options = tools.filter(t => ready && types.every(type => t.formats.includes(type)) && (t.batch ? files.length > 1 : files.length === 1))
  const action = options.find(t => t.id === id)

  function choose(fileList, append = false) {
    if (busy || !fileList?.length) return
    const picked = [...(append ? files : []),...fileList]
    if (!picked.length) return
    if (picked.length > 12 || picked.reduce((total,file)=>total+file.size,0)>maxBytes) {
      setFeedback('Select at most 12 files totaling 50 MB.'); return
    }
    setFiles(picked)
    setFeedback(picked.every(detect) ? '' : 'One or more files are not supported. Choose Markdown, TXT, DOCX, PDF, or a supported image.')
    if (picked.length > 1 && picked.every(file => detect(file)==='pdf')) setId('merge')
  }

  async function run() {
    if (!action || busy) return
    setBusy(true); setFeedback('Working on your file…')
    try {
      const result = await runTool(id,files)
      const url = URL.createObjectURL(result.blob)
      const a = document.createElement('a')
      a.href=url; a.download=result.name
      document.body.append(a); a.click(); a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      setFeedback('Downloaded ' + result.name)
    } catch(error) { setFeedback(error.message || 'This file could not be processed.') }
    finally { setBusy(false) }
  }

  return <main className="ws">
    <nav className="ws-top" aria-label="Main navigation"><Link className="ws-brand" to="/">My SMS App</Link><Link aria-current="page" to="/tools">File tools</Link><Link to="/messages">Messages</Link></nav>
    <header className="ws-header"><p className="ws-kicker">FILE TOOLS</p><h1>One place for your files.</h1><p>Add a file to see what you can convert, merge, or extract.</p></header>
    <div className="ws-grid ws-file-grid">
      <aside className="ws-panel">
        <h2>Actions</h2>
        <p className="ws-note">{!ready ? 'Add a file to enable compatible actions.' : options.length ? 'Available actions depend on what you selected.' : 'No compatible actions for this selection.'}</p>
        <div className="ws-tool-list">{tools.map(tool => <button key={tool.id} disabled={busy || !options.includes(tool)} aria-pressed={id===tool.id && Boolean(action)} onClick={()=>{setId(tool.id);setFeedback('')}}>{tool.label}</button>)}</div>
      </aside>
      <section className="ws-panel">
        <h2>{action?.label || (ready ? 'What would you like to do?' : 'Add files')}</h2>
        <div className="ws-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();choose(e.dataTransfer.files)}}>
          <strong>Drop files here</strong>
          <p>Markdown, TXT, DOCX, PDF, PNG, JPG, WebP, GIF, BMP and AVIF</p>
          <input ref={picker} type="file" multiple hidden disabled={busy} aria-label="Select files" onChange={event=>{choose(event.target.files);event.target.value=''}} />
          <button disabled={busy} onClick={()=>picker.current?.click()}>{ready?'Replace files':'Browse files'}</button>
        </div>
        {ready && <>
          <ul className="ws-files">{files.map((file,i)=><li key={i}><span><strong>{file.name}</strong><small>{labels[detect(file)]||'Unsupported format'} · {Math.max(1,Math.round(file.size/1024))} KB</small></span><button disabled={busy} onClick={()=>{setFiles(files.filter((_,index)=>index!==i));setFeedback('')}} aria-label={'Remove '+file.name}>Remove</button></li>)}</ul>
          <label className="ws-mobile-actions">Choose an action<select aria-label="Choose an action" disabled={busy || !options.length} value={action?.id || ''} onChange={event=>{setId(event.target.value);setFeedback('')}}><option value="">Select an action</option>{options.map(tool=><option key={tool.id} value={tool.id}>{tool.label}</option>)}</select></label>
          <div className="ws-actions">
            {types.every(type=>type==='pdf') && <label className="ws-upload-button">Add PDFs<input type="file" multiple accept=".pdf,application/pdf" disabled={busy} onChange={event=>{choose(event.target.files,true);event.target.value=''}} /></label>}
            <button className="ws-primary" disabled={!action || busy} onClick={run}>{busy?'Working…':action? action.label:'Choose an action'}</button>
          </div>
          {id==='txt' && types[0]==='image' && <p className="ws-note">Image text extraction uses English OCR. The first run downloads a language model; the image is processed in your browser.</p>}
          {id==='pdf' && ['word','text','markdown'].includes(types[0]) && <p className="ws-note">Exports the text into a clean PDF. It does not preserve the original layout, tables, or images.</p>}
          {id==='pages' && action && <p className="ws-note">Renders whole PDF pages to PNGs in a ZIP. It does not extract individual embedded images.</p>}
          {id==='merge' && action && <p className="ws-note">PDFs merge in the order shown. Remove and re-add a file to change the order.</p>}
        </>}
        <p className="ws-status" role="status">{feedback}</p>
        <p className="ws-note">Files are processed on this device. Maximum combined size: 50 MB.</p>
      </section>
    </div>
  </main>
}
