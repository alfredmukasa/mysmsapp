const videoHosts = new Set(['youtube.com','www.youtube.com','m.youtube.com','youtu.be','youtube-nocookie.com','www.youtube-nocookie.com'])
const formats = {
  'video/mp4':'mp4',
  'video/webm':'webm',
  'video/quicktime':'mov',
  'video/x-m4v':'m4v',
}
const maxBytes = 128 * 1024 * 1024

export function parseVideoLink(value) {
  let url
  try { url = new URL(value.trim()) } catch { throw Error('Paste a complete HTTPS video link.') }
  if(url.protocol!=='https:'||url.username||url.password) throw Error('Use an HTTPS link without credentials.')
  const host=url.hostname.toLowerCase().replace(/\.$/,'')
  if(videoHosts.has(host)) {
    const path=url.pathname.split('/').filter(Boolean)
    const id = host==='youtu.be' ? path[0] : path[0]==='watch' ? url.searchParams.get('v') : ['shorts','embed','live'].includes(path[0]) ? path[1] : null
    if(!/^[\w-]{11}$/.test(id||'')) throw Error('Use a link to a single YouTube video, not a channel or playlist.')
    return {kind:'youtube',id,watch:'https://www.youtube.com/watch?v='+id,embed:'https://www.youtube-nocookie.com/embed/'+id}
  }
  if (!host.includes('.') || /^(\d+[.\d]*|\[.*\])$/.test(host) || /\.(localhost|local|internal|test)$/.test(host) || ['googlevideo.com','ytimg.com'].some(domain=>host===domain||host.endsWith('.'+domain)))
    throw Error('Use a public video file link from the publisher, not an internal or YouTube media URL.')
  return {kind:'file',url:url.href}
}

export const prettyBytes = amount => new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(amount / 1048576)+' MB'

export function cleanName(url, type) {
  const extension=formats[type]
  let stem='video'
  try {
    stem=decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1)||'video')
      .replace(/\.[a-z0-9]{1,10}$/i,'')
      .replace(/[^\p{L}\p{N} _-]/gu,'').trim().slice(0,80)||'video'
  } catch { /* use the safe fallback */ }
  return stem+'.'+extension
}

export async function getMedia(url,{signal,onProgress=()=>{},request=fetch}={}) {
  let response
  try {
    response=await request(url,{signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'})
  } catch(error) {
    if(signal?.aborted||error.name==='AbortError')throw error
    throw Error('This host blocked browser downloads or redirected the link. Use the final file URL or open the source.')
  }
  if(!response.ok) throw Error('The file host returned HTTP '+response.status+'.')
  const type=response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if(!formats[type]) throw Error('This link did not return an MP4, MOV, M4V, or WebM video. Paste the file URL, not a web page.')
  const length=Number(response.headers.get('Content-Length'))||0
  if (length>maxBytes) throw Error('Downloads in this tool are limited to 128 MB.')
  if (!response.body) throw Error('Your browser could not start the video transfer.')
  const reader=response.body.getReader(), chunks=[]
  let received=0, last=-Infinity
  try {
    for(;;) {
      signal?.throwIfAborted()
      const {done,value}=await reader.read()
      if(done)break
      received+=value.byteLength
      if(received>maxBytes)throw Error('Downloads in this tool are limited to 128 MB.')
      chunks.push(value)
      const now=performance.now()
      if(now-last>90) {
        onProgress({percent:length?Math.min(99,received/length*100):undefined,detail:length?prettyBytes(received)+' of '+prettyBytes(length):prettyBytes(received)+' received'})
        last=now
      }
    }
  } catch(error) {
    await reader.cancel().catch(()=>{})
    throw error
  } finally {reader.releaseLock()}
  if(!received)throw Error('The source returned an empty file.')
  if(length&&received!==length)throw Error('The video transfer was incomplete. Try again.')
  return {blob:new Blob(chunks,{type}),name:cleanName(url,type)}
}
