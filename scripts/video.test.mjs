import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanName, getMedia, parseVideoLink } from '../src/components/videodownloader/media.js'

const id='M7lc1UVf-VE'
const sample='https://media.example.testdomain/intro.mp4'
test('recognizes YouTube watch, Shorts and short links without extracting media',()=>{
  for(const url of ['https://www.youtube.com/watch?v='+id,'https://www.youtube.com/shorts/'+id,'https://youtu.be/'+id]){
    const result=parseVideoLink(url)
    assert.equal(result.kind,'youtube')
    assert.equal(result.id,id)
    assert.equal(result.embed,'https://www.youtube-nocookie.com/embed/'+id)
  }
  assert.throws(()=>parseVideoLink('https://www.youtube.com/playlist?list=anything'))
})
test('validates direct links and prohibits internal and YouTube media URLs',()=>{
  assert.deepEqual(parseVideoLink(sample),{kind:'file',url:sample})
  for(const url of ['file:///tmp/video.mp4','http://example.com/video.mp4','https://user:pass@example.com/video.mp4','https://127.1/video.mp4','https://internal.local/video.mp4','https://r123.googlevideo.com/video.mp4']) assert.throws(()=>parseVideoLink(url))
  assert.equal(cleanName('https://videos.example.com/a%20test.mov','video/mp4'),'a test.mp4')
})
test('downloads only a supported video body and emits honest progress',async()=>{
  for(const [length,expected] of [['4',99],[null,undefined]]){
    const headers={'content-type':'video/mp4'}
    if(length)headers['content-length']=length
    const progress=[]
    const data=await getMedia(sample,{request:async()=>new Response(new Uint8Array([1,2,3,4]),{headers}),onProgress:x=>progress.push(x)})
    assert.equal(data.name,'intro.mp4')
    assert.equal(data.blob.size,4)
    assert.equal(progress[0].percent,expected)
  }
  await assert.rejects(()=>getMedia(sample,{request:async()=>new Response('<html/>',{headers:{'content-type':'text/html'}})}),/did not return/)
  await assert.rejects(()=>getMedia(sample,{request:async()=>new Response('abc',{headers:{'content-type':'video/mp4','content-length':'4'}})}),/incomplete/)
  const controller=new AbortController();controller.abort()
  await assert.rejects(()=>getMedia(sample,{signal:controller.signal,request:async()=>new Response('abc',{headers:{'content-type':'video/mp4'}})}),{name:'AbortError'})
})
