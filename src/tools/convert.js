export const tools = [
  { id:'pdf', label:'Create PDF', formats:['markdown','text','word','image'] },
  { id:'html', label:'Export HTML', formats:['markdown','text'] },
  { id:'txt', label:'Extract text / export TXT', formats:['markdown','text','pdf','word','image'] },
  { id:'png', label:'Convert to PNG', formats:['image'] },
  { id:'jpg', label:'Convert to JPG', formats:['image'] },
  { id:'webp', label:'Convert to WebP', formats:['image'] },
  { id:'merge', label:'Merge PDFs', formats:['pdf'], batch:true },
  { id:'split', label:'Split PDF into pages', formats:['pdf'] },
  { id:'pages', label:'Export PDF pages as images', formats:['pdf'] },
]
const extensions = { md:'markdown', markdown:'markdown', txt:'text', docx:'word', pdf:'pdf', png:'image', jpg:'image', jpeg:'image', webp:'image', gif:'image', bmp:'image', avif:'image' }
export const detect = file => extensions[file.name.split('.').pop()?.toLowerCase()] || ''
export const labels = { markdown:'Markdown', text:'Plain text', word:'Word document', pdf:'PDF', image:'Image' }
const stem = file => file.name.replace(/\.[^.]+$/, '')
const textBlob = text => new Blob([text], {type:'text/plain;charset=utf-8'})
const pdfBlob = bytes => new Blob([bytes], {type:'application/pdf'})
const escape = text => text.replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' })[c])

async function markdownHtml(source) {
  const [{ marked }, { default: purify }] = await Promise.all([import('marked'), import('dompurify')])
  return purify.sanitize(await marked.parse(source), { USE_PROFILES:{ html:true }, FORBID_TAGS:['img','style','form','input'], FORBID_ATTR:['style'] })
}

async function pdfjs(file) {
  const [pdf, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  pdf.GlobalWorkerOptions.workerSrc = worker.default
  return pdf.getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise
}

function canvasToBlob(canvas, mime) {
  return new Promise((resolve,reject) => canvas.toBlob(blob => blob?.type === mime ? resolve(blob) : reject(new Error('This browser could not export that format.')), mime, .92))
}

async function convertImage(file, target) {
  const bitmap = await createImageBitmap(file)
  try {
    if (bitmap.width * bitmap.height > 20000000) throw Error('Images are limited to 20 megapixels.')
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width; canvas.height = bitmap.height
    const draw = canvas.getContext('2d')
    if (target === 'jpg') { draw.fillStyle = '#fff'; draw.fillRect(0, 0, canvas.width, canvas.height) }
    draw.drawImage(bitmap, 0, 0)
    return canvasToBlob(canvas, target === 'jpg' ? 'image/jpeg' : 'image/' + target)
  } finally { bitmap.close() }
}

async function extract(file, format, progress) {
  if (format === 'text') return file.text()
  if (format === 'markdown') {
    const parsed = new DOMParser().parseFromString(await markdownHtml(await file.text()), 'text/html')
    return [...parsed.body.childNodes].map(n => n.textContent.trim()).filter(Boolean).join('\n\n')
  }
  if (format === 'word') {
    const { default: mammoth } = await import('mammoth/mammoth.browser.js')
    return (await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()})).value
  }
  if (format === 'pdf') {
    const doc = await pdfjs(file)
    try {
      if (doc.numPages > 100) throw Error('Text extraction is limited to 100 pages.')
      const pages = []
      for (let i=1; i<=doc.numPages; i++) {
        progress('Reading PDF text…', (i-1)/doc.numPages*100, 'Page '+i+' of '+doc.numPages)
        const page = await doc.getPage(i)
        const content = await page.getTextContent()
        pages.push(content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim())
      }
      const text = pages.join('\n\n').trim()
      if (!text) throw Error('This PDF has no text layer. Export its pages as images, then use image text extraction.')
      return text
    } finally { await doc.destroy() }
  }
  const [{ createWorker }, { default: workerPath }, { default: corePath }, { default: modelPath }] = await Promise.all([
    import('tesseract.js'),
    import('tesseract.js/dist/worker.min.js?url'),
    import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
    import('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'),
  ])
  const langPath = new URL('.', new URL(modelPath, window.location.href)).href
  let rejectStartup
  const startupError = new Promise((_, reject) => { rejectStartup = reject })
  const startWorker = createWorker('eng', 1, {
    workerPath, corePath, langPath, workerBlobURL:false,
    logger: ({status,progress:percent}) => {
      if(status==='recognizing text') progress('Reading the image…',percent*100)
      else progress('Loading English OCR…')
    },
    errorHandler: (error) => rejectStartup(new Error(String(error))),
  })
  const worker = await Promise.race([startWorker, startupError])
  try {
    const result = (await worker.recognize(file)).data.text.trim()
    if (!result) throw Error('No text was detected in the image.')
    return result
  } finally { await worker.terminate() }
}

export async function runTool(id, files, progress = () => {}) {
  const file = files[0]
  const format = detect(file)
  const name = stem(file)
  progress(id==='txt'?'Reading text…':id==='merge'?'Opening PDFs…':id==='split'?'Preparing to split PDF…':id==='pages'?'Opening PDF pages…':'Converting file…')
  if (['png','jpg','webp'].includes(id)) return { name:name+'.'+id, blob:await convertImage(file,id) }
  if (id === 'txt') return { name:name+'.txt', blob:textBlob(await extract(file,format,progress)) }
  if (id === 'html') {
    const content = format === 'markdown' ? await markdownHtml(await file.text()) : '<pre>'+escape(await file.text())+'</pre>'
    const html = '<!doctype html><html lang="en"><meta charset="utf-8"><title>'+escape(name)+'</title><main>'+content+'</main></html>'
    return { name:name+'.html', blob:new Blob([html], {type:'text/html;charset=utf-8'}) }
  }
  if (id === 'pdf') {
    const { jsPDF } = await import('jspdf')
    const pdf = new jsPDF()
    if (format === 'image') {
      const png = await convertImage(file,'png')
      const data = new Uint8Array(await png.arrayBuffer())
      const size = pdf.getImageProperties(data)
      const scale = Math.min(170/size.width,257/size.height)
      pdf.addImage(data,'PNG',20,20,size.width*scale,size.height*scale)
    } else {
      const value = await extract(file,format,progress)
      if (/[^\x00-\x7f]/.test(value)) {
        const font = new Uint8Array(await (await fetch('/fonts/DejaVuSans.ttf')).arrayBuffer())
        let binary = ''
        for (let i=0; i<font.length; i+=16384) binary += String.fromCharCode(...font.subarray(i,i+16384))
        pdf.addFileToVFS('DejaVuSans.ttf', btoa(binary))
        pdf.addFont('DejaVuSans.ttf', 'DejaVuSans', 'normal')
        pdf.setFont('DejaVuSans')
      }
      pdf.setFontSize(11)
      const lines = pdf.splitTextToSize(value, 170)
      for (let i=0; i<lines.length; i++) {
        if (i && i%44===0) pdf.addPage()
        pdf.text(lines[i],20,22+(i%44)*5.7)
      }
    }
    return {name:name+'.pdf',blob:pdf.output('blob')}
  }
  if (id === 'merge') {
    const { PDFDocument } = await import('pdf-lib')
    const out = await PDFDocument.create()
    for (const [i,entry] of files.entries()) {
      progress('Merging PDFs…',i/(files.length+1)*100,'File '+(i+1)+' of '+files.length)
      const src = await PDFDocument.load(await entry.arrayBuffer())
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page)
    }
    progress('Writing merged PDF…',files.length/(files.length+1)*100)
    return {name:'merged.pdf',blob:pdfBlob(await out.save())}
  }
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  if (id === 'split') {
    const { PDFDocument } = await import('pdf-lib')
    const src = await PDFDocument.load(await file.arrayBuffer())
    if (src.getPageCount() > 100) throw Error('Split is limited to 100 pages.')
    for (const i of src.getPageIndices()) {
      progress('Splitting PDF…', i/(src.getPageCount()+1)*100, 'Page '+(i+1)+' of '+src.getPageCount())
      const out = await PDFDocument.create()
      const [page] = await out.copyPages(src,[i]); out.addPage(page)
      zip.file('page-'+(i+1)+'.pdf',await out.save())
    }
  } else if (id === 'pages') {
    const doc = await pdfjs(file)
    try {
      if (doc.numPages > 25) throw Error('Image export is limited to 25 pages.')
      for (let i=1; i<=doc.numPages; i++) {
        progress('Exporting page images…',(i-1)/(doc.numPages+1)*100,'Page '+i+' of '+doc.numPages)
        const page = await doc.getPage(i)
        const natural = page.getViewport({scale:1})
        const viewport = page.getViewport({scale:Math.min(1.5, 1800/Math.max(natural.width,natural.height))})
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
        await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise
        zip.file('page-'+i+'.png', await (await canvasToBlob(canvas,'image/png')).arrayBuffer())
        canvas.width=0; canvas.height=0
      }
    } finally { await doc.destroy() }
  } else throw Error('This action is not supported.')
  return {name:name+'-pages.zip',blob:await zip.generateAsync({type:'blob'},({percent})=>progress('Packaging ZIP…',undefined,Math.round(percent)+'% of ZIP written'))}
}
