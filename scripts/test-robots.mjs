/**
 * Search engines may read the content the article pages load (/api/public/content), but not drafts behind a Preview
 * link or anything else under /api/; the JSON itself is never listed in search results (X-Robots-Tag: noindex).
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { makeEnv, setupCache, handlePublic, root } from './test-support/cms-harness.mjs'

const checks = []
const check = (name) => (checks.push(name), console.log('PASS', name))

// RFC 9309 / Google matching for one group: the longest matching rule wins, Allow on a tie; * and $ wildcards.
function rulesFor(text, agent) {
  const groups = []
  let current = null
  let lastWasAgent = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (key === 'user-agent') {
      if (!lastWasAgent) groups.push((current = { agents: [], rules: [] }))
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
    } else {
      lastWasAgent = false
      if (current && (key === 'allow' || key === 'disallow')) current.rules.push({ allow: key === 'allow', path: value })
    }
  }
  const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()))
  return (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules)
}
const matches = (pattern, path) => {
  const anchored = pattern.endsWith('$')
  const re = (anchored ? pattern.slice(0, -1) : pattern).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${re}${anchored ? '$' : ''}`).test(path)
}
function allowed(rules, path) {
  let best = null
  for (const r of rules) {
    if (!r.path || !matches(r.path, path)) continue
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r
  }
  return best ? best.allow : true
}

const robots = await readFile(resolve(root, 'public/robots.txt'), 'utf8')
for (const agent of ['Googlebot', 'Bingbot', 'GPTBot']) {
  const rules = rulesFor(robots, agent)
  for (const path of ['/', '/articles', '/articles/indonesia-building-permit', '/work/hmw-house', '/media/abc-640.webp', '/api/public/content'])
    assert.equal(allowed(rules, path), true, `${agent} may read ${path}`)
  for (const path of ['/api/public/preview/abcdefghijklmnopqrstuvwxyz', '/api/', '/api/projects', '/api/public/other'])
    assert.equal(allowed(rules, path), false, `${agent} may not read ${path}`)
}
check('robots.txt: pages, images and the published content are readable; previews and the rest of /api/ are not')

// a crawler that takes the first matching line instead of the longest one must see the same answer
const firstMatch = (path) => {
  const r = rulesFor(robots, '*').find((x) => x.path && x.path !== '/' && matches(x.path, path))
  return r ? r.allow : true
}
assert.equal(firstMatch('/api/public/content'), true)
assert.equal(firstMatch('/api/public/preview/abcdefghijklmnopqrstuvwxyz'), false)
check('robots.txt: the Allow line comes before Disallow: /api/ for first-match crawlers')

setupCache()
const env = await makeEnv()
const pending = []
const ctx = { waitUntil: (p) => pending.push(p), passThroughOnException() {} }
const get = async (headers = {}) => {
  const res = await handlePublic(new Request('https://kadanglabo.com/api/public/content', { headers }), env, ctx)
  await Promise.all(pending.splice(0))
  return res
}

const fresh = await get()
assert.equal(fresh.status, 200)
assert.equal(fresh.headers.get('x-robots-tag'), 'noindex')
assert.equal(fresh.headers.get('content-type'), 'application/json; charset=utf-8')
const body = await fresh.json()
assert.ok(Array.isArray(body.articles))
check('content JSON, first answer: X-Robots-Tag noindex, same JSON as before')

const cached = await get()
assert.equal(cached.status, 200)
assert.equal(cached.headers.get('x-robots-tag'), 'noindex')
assert.equal(cached.headers.get('etag'), fresh.headers.get('etag'))
assert.deepEqual(await cached.json(), body)
check('content JSON from the edge cache: X-Robots-Tag noindex too')

const notModified = await get({ 'if-none-match': fresh.headers.get('etag') })
assert.equal(notModified.status, 304)
check('unchanged content still answers 304')

console.log(JSON.stringify({ checks }, null, 2))
