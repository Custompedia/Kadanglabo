/**
 * A shared link shows the page's own title, description and photo: WhatsApp and the social networks read the HTML and
 * never run the scripts, so an article's <head> must be complete in the HTML the Worker answers, in both languages.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { makeEnv, setupCache, client, article, site, inLang, root, pause } from './test-support/cms-harness.mjs'

const checks = []
const check = (name) => (checks.push(name), console.log('PASS', name))

const plain = await readFile(resolve(root, 'index.html'), 'utf8')
setupCache()
const env = await makeEnv()
let assetRequest = null
env.ASSETS = {
  fetch: async (req) => {
    assetRequest = req
    if (new URL(req.url).pathname.endsWith('.txt')) return new Response('text', { headers: { 'content-type': 'text/plain' } })
    if (req.headers.get('if-none-match')) return new Response(null, { status: 304 })
    return new Response(req.method === 'HEAD' ? null : plain, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate', etag: '"index"' },
    })
  },
}
const c = client(env)
await c.login()
const hit = async (method, path, body, status = 200) => {
  const r = await c.request(method, path, body)
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.data)}`)
  return r.data
}
const open = (path, init) => site.fetch(new Request(`https://kadanglabo.com${path}`, init), env, c.ctx)

const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
/** Every value of a tag, so a tag written twice is caught too. */
const metas = (html, key) => [...html.matchAll(/<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"/g)].filter((m) => m[1] === key).map((m) => unescape(m[2]))
const links = (html) => Object.fromEntries([...html.matchAll(/<link rel="(canonical|alternate)"(?: hreflang="([^"]+)")? href="([^"]+)"/g)].map((m) => [m[2] ?? m[1], m[3]]))

const publish = async (content) => {
  const { id } = await hit('POST', '/api/articles', { content }, 201)
  await pause()
  await hit('POST', `/api/articles/${id}/publish`)
  return id
}

env.MEDIA_DB.db.prepare(`INSERT INTO media (id, filename, w, h, color, sizes) VALUES (?, ?, ?, ?, ?, ?)`).run('cover-a', 'a', 1600, 900, '#fff', '[640,960,1280,1600]')
env.MEDIA_DB.db.prepare(`INSERT INTO media (id, filename, w, h, color, sizes) VALUES (?, ?, ?, ?, ?, ?)`).run('cover-small', 's', 800, 600, '#fff', '[640,800]')

const title = { en: 'Renovate or "rebuild" <b>&</b> US$100 $& $1', id: 'Renovasi atau bangun ulang' }
const excerpt = { en: 'When a building\n  can stay.', id: `Kapan ${'bangunan '.repeat(30)}layak` }
const a1 = await publish({ ...article('renovate-or-rebuild'), title, excerpt, cover: 'cover-a' })

const en = await (await open('/articles/renovate-or-rebuild')).text()
assert.deepEqual(metas(en, 'og:title'), [title.en])
assert.deepEqual(metas(en, 'og:description'), ['When a building can stay.'])
assert.deepEqual(metas(en, 'description'), ['When a building can stay.'])
assert.deepEqual(metas(en, 'og:url'), ['https://kadanglabo.com/articles/renovate-or-rebuild'])
assert.deepEqual(metas(en, 'og:type'), ['article'])
assert.deepEqual(metas(en, 'og:locale'), ['en_US'])
assert.match(en, /<html lang="en">/)
assert.equal(unescape(en.match(/<title>([^<]*)<\/title>/)[1]), title.en)
check('English: title (quotes, tags and $ kept as text), description, address and type are the article’s, each once')

assert.deepEqual(metas(en, 'og:image'), ['https://kadanglabo.com/media/cover-a-1280.webp'])
assert.deepEqual([metas(en, 'og:image:width'), metas(en, 'og:image:height')], [['1280'], ['720']])
check('the photo is the article’s cover, with its full address and size')

const id = await (await open('/articles/renovate-or-rebuild?lang=id&utm_source=wa')).text()
assert.deepEqual(metas(id, 'og:title'), [title.id])
assert.deepEqual(metas(id, 'og:url'), ['https://kadanglabo.com/articles/renovate-or-rebuild?lang=id'])
assert.deepEqual(metas(id, 'og:locale'), ['id_ID'])
assert.match(id, /<html lang="id">/)
const [desc] = metas(id, 'og:description')
assert.ok(desc.startsWith('Kapan bangunan') && desc.endsWith('…') && desc.length <= 160, desc)
assert.deepEqual(links(id), {
  canonical: 'https://kadanglabo.com/articles/renovate-or-rebuild?lang=id',
  en: 'https://kadanglabo.com/articles/renovate-or-rebuild',
  id: 'https://kadanglabo.com/articles/renovate-or-rebuild?lang=id',
  'x-default': 'https://kadanglabo.com/articles/renovate-or-rebuild',
})
check('?lang=id: the Indonesian title, a clipped description and the Indonesian address')

const body = (html) => html.slice(html.indexOf('<body>'))
assert.equal(body(en), body(plain))
check('the page itself is unchanged: only <head> differs')

const small = await publish({ ...article('small-cover'), cover: 'cover-small' })
assert.deepEqual(metas(await (await open('/articles/small-cover')).text(), 'og:image'), ['https://kadanglabo.com/media/cover-small-800.webp'])
await publish({ ...article('lost-cover'), cover: 'not-in-the-library' })
const lost = await (await open('/articles/lost-cover')).text()
assert.deepEqual(metas(lost, 'og:image'), ['https://kadanglabo.com/og-image.jpg'])
assert.deepEqual(metas(lost, 'og:title'), ['Article fixture'])
check('a small cover uses its largest size; a cover missing from the library keeps the studio’s image')

// a new address saved as draft: the live article stays at the old one
const rec = await hit('GET', `/api/articles/${small}`)
await hit('PUT', `/api/articles/${small}`, { content: { ...rec.draft, slug: 'small-cover-new', title: { en: 'Draft title', id: 'Judul draf' } } })
assert.deepEqual(metas(await (await open('/articles/small-cover')).text(), 'og:title'), ['Article fixture'])
assert.equal(await (await open('/articles/small-cover-new')).text(), plain)
check('drafts never show: the published text at the published address')

const conditional = await open('/articles/renovate-or-rebuild', { headers: { 'if-none-match': '"index"' } })
assert.equal(conditional.status, 200)
assert.equal(conditional.headers.get('etag'), null)
assert.equal(conditional.headers.get('cache-control'), 'public, max-age=0, must-revalidate')
check('a returning browser is never told "unchanged" by the shell’s ETag after the article was edited')

const head = await open('/articles/renovate-or-rebuild', { method: 'HEAD' })
assert.equal(head.status, 200)
assert.equal(await head.text(), '')
check('HEAD answers without a body')

assert.equal(await (await open('/articles/no-such-article')).text(), plain)
assert.equal(await (await open('/articles/')).text(), plain)
assert.equal(await (await open('/about')).text(), plain)
assert.equal(await (await open('/articles/file.txt')).text(), 'text')
check('unknown articles and every other page are served as before')

const post = await open('/articles/renovate-or-rebuild', { method: 'POST' })
assert.equal(await post.text(), plain)
assert.equal(assetRequest.method, 'POST')
check('only GET and HEAD read the article')

await pause()
await hit('POST', `/api/articles/${a1}/takedown`)
assert.equal(await (await open('/articles/renovate-or-rebuild')).text(), plain)
await hit('POST', `/api/articles/${a1}/publish`)
check('taken down: the ordinary page again')

// the CMS out of reach (error, or no answer at all) must never take the page with it
const working = env.CONTENT_DB
const logged = console.error
console.error = () => {}
try {
  env.CONTENT_DB = { prepare: () => { throw new Error('D1_ERROR: injected') } }
  const broken = await open('/articles/renovate-or-rebuild')
  assert.deepEqual([broken.status, await broken.text()], [200, plain])
  const never = { bind: () => never, first: () => new Promise(() => {}) }
  env.CONTENT_DB = { prepare: () => never }
  const started = Date.now()
  const slow = await open('/articles/renovate-or-rebuild')
  assert.deepEqual([slow.status, await slow.text()], [200, plain])
  assert.ok(Date.now() - started < 3000)
} finally {
  env.CONTENT_DB = working
  console.error = logged
}
check('the database failing or hanging: the ordinary page, in time')

assert.deepEqual(metas(plain, 'og:image'), ['https://kadanglabo.com/og-image.jpg'])
check('the other pages give their image with its full address too')

// /projects/… is an address some articles link to; the project pages live at /work/… (public/_redirects)
const rules = (await readFile(resolve(root, 'public/_redirects'), 'utf8')).split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean).map((l) => l.split(/\s+/))
assert.deepEqual(rules, [['/projects', '/work', '301'], ['/projects/*', '/work/:splat', '301']])
check('/projects and /projects/… lead to /work')

// the tests above hand the Worker its ASSETS; in production only this configuration does
const config = (await readFile(resolve(root, 'wrangler.jsonc'), 'utf8')).replace(/^\s*\/\/.*$/gm, '')
const { assets } = JSON.parse(config)
assert.equal(assets.binding, 'ASSETS')
assert.ok(assets.run_worker_first.includes('/articles/*'))
check('wrangler.jsonc: articles reach the Worker, and the Worker can read the built pages')

for (const [to, id] of [
  ['/', '/?lang=id'],
  ['/articles/x', '/articles/x?lang=id'],
  ['/articles?tag=Talk%20%26%20co', '/articles?tag=Talk%20%26%20co&lang=id'],
  ['/work#arsip', '/work?lang=id#arsip'],
  ['/work?q=a#b?c', '/work?q=a&lang=id#b?c'],
  ['/articles/x?', '/articles/x?lang=id'],
  ['/articles/x?lang=id', '/articles/x?lang=id'],
  ['/articles/x?lang=en', '/articles/x?lang=en'],
  ['/articles/x?slang=1', '/articles/x?slang=1&lang=id'],
  ['https://example.com/a', 'https://example.com/a'],
  ['mailto:a@example.com', 'mailto:a@example.com'],
  ['', ''],
]) {
  assert.equal(inLang(to, 'id'), id)
  assert.equal(inLang(to, 'en'), to)
}
check('addresses on an Indonesian page carry ?lang=id, once; English ones stay plain')

console.log(JSON.stringify({ checks }, null, 2))
