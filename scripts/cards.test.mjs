import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeCard, decodeCard } from '../src/share/cards.mjs'
import share from '../api/share.js'
import image from '../api/share-image.js'

const draft = { v:1, name:'Alfred & Co', message:'Happy birthday, Zoë! <3', theme:'birthday' }
const token = encodeCard(draft)
function request(fn, route, method='GET') {
  let status, headers, body
  const res = { writeHead(code, details) { status=code;headers=details }, end(data) { body=data } }
  fn({headers:{host:'example.com'},url:route,method}, res)
  return {status,headers,body}
}
test('cards safely round-trip international text and reject malformed links', () => {
  assert.deepEqual(decodeCard(token),draft)
  assert.equal(decodeCard('invalid-token'), null)
  assert.throws(() => encodeCard({...draft,name:''}))
  assert.throws(() => encodeCard({...draft,message:'a'.repeat(321)}))
})
test('card metadata is escaped and readable without JavaScript', () => {
  const r=request(share,'/s/'+token)
  assert.equal(r.status,200)
  assert.match(r.body,/og:title" content="A message from Alfred &amp; Co"/)
  assert.match(r.body,/og:description" content="Happy birthday, Zoë! &lt;3"/)
  assert.match(r.body,/https:\/\/example.com\/card-image\//)
  assert.match(r.body,/Make your own version/)
  assert.equal(request(share,'/s/invalid').status,404)
  assert.equal(request(share,'/s/'+token,'HEAD').body,undefined)
})
test('share image is a true 1200x630 PNG', () => {
  const r=request(image,'/card-image/'+token)
  assert.equal(r.status,200)
  assert.equal(r.headers['Content-Type'],'image/png')
  assert.equal(r.body.toString('hex',0,8),'89504e470d0a1a0a')
  assert.equal(r.body.readUInt32BE(16),1200)
  assert.equal(r.body.readUInt32BE(20),630)
})
