import { handlePublic, type PublicEnv } from '../shared/public-api'
import { categories, type ArticleContent, type Lang } from '../shared/content'
import { metaDescription, pageHtml, SITE, type PageHead } from '../shared/page-head'

/*
 * kadanglabo-website: the static site (dist/) plus the read-only content the CMS publishes (/api/public/*), its
 * uploaded images (/media/*), the sitemap (/sitemap.xml) and each article's own <head> (/articles/*). See
 * shared/public-api.ts. It only reads; all writing happens in kadanglabo-admin.
 */

type Env = PublicEnv & { ASSETS: Fetcher }

/** The menu pages in the menu's order (Home, About, Services, Work, Articles, Contact), then the pages under them. */
const PAGES = ['/', '/about', '/services', '/work', '/articles', '/contact', ...categories.map((c) => `/work/${c}`), '/work/archive', '/editorial-policy']

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null)

/**
 * sitemap.xml, built from what the CMS has published, so a new project or article is listed the moment it goes live.
 * Every page exists in English (the default) and Indonesian (?lang=id). Each language address has its own <url>, and
 * each <url> lists every language, itself included: that is how Google reads hreflang from a sitemap.
 */
async function sitemap(env: Env, origin: string) {
  const [projects, articles, version] = await env.CONTENT_DB.batch<{ slug?: string; at?: string | null; value?: string }>([
    env.CONTENT_DB.prepare(
      `SELECT slug, COALESCE(published_at, updated_at) AS at FROM projects WHERE state = 'published' AND published IS NOT NULL AND archive_only = 0 ORDER BY position, id`,
    ),
    env.CONTENT_DB.prepare(`SELECT slug, COALESCE(published_at, updated_at) AS at FROM articles WHERE state = 'published' AND published IS NOT NULL ORDER BY date DESC, id DESC`),
    env.CONTENT_DB.prepare(`SELECT value FROM meta WHERE key = 'version'`),
  ])
  const site = day(version.results[0]?.value) // the last publish: what the overview pages show changes with it
  const urls: { path: string; lastmod: string | null }[] = [
    ...PAGES.map((path) => ({ path, lastmod: site })),
    ...projects.results.map((p) => ({ path: `/work/${p.slug}`, lastmod: day(p.at) })),
    ...articles.results.map((a) => ({ path: `/articles/${a.slug}`, lastmod: day(a.at) })),
  ]
  const entry = ({ path, lastmod }: (typeof urls)[number]) => {
    const en = esc(`${origin}${path}`)
    const id = esc(`${origin}${path}?lang=id`)
    return [en, id].map((loc) =>
      [
        '  <url>',
        `    <loc>${loc}</loc>`,
        lastmod ? `    <lastmod>${lastmod}</lastmod>` : '',
        `    <xhtml:link rel="alternate" hreflang="en" href="${en}"/>`,
        `    <xhtml:link rel="alternate" hreflang="id" href="${id}"/>`,
        `    <xhtml:link rel="alternate" hreflang="x-default" href="${en}"/>`,
        '  </url>',
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.flatMap(entry).join('\n')}
</urlset>
`
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
}

/** The smallest generated width that is still sharp in a large link preview (1200 is what the networks ask for). */
const PREVIEW_WIDTH = 1200
/** How long an article's page may wait for the CMS before it goes out as the ordinary page. */
const HEAD_TIMEOUT_MS = 1500

/** What a link preview of a published article shows; null when there is no such article. */
async function articleHead(env: Env, slug: string, lang: Lang): Promise<PageHead | null> {
  // the address inside the published copy: the slug column already holds the draft's
  const row = await env.CONTENT_DB.prepare(`SELECT published FROM articles WHERE state = 'published' AND json_extract(published, '$.slug') = ?`).bind(slug).first<{ published: string }>()
  if (!row) return null
  const a = JSON.parse(row.published) as ArticleContent
  const head: PageHead = { path: `/articles/${slug}`, title: a.title[lang], description: metaDescription(a.excerpt[lang]), lang, article: true }
  const photo = a.cover ? await env.MEDIA_DB.prepare(`SELECT w, h, sizes FROM media WHERE id = ?`).bind(a.cover).first<{ w: number; h: number; sizes: string }>() : null
  if (photo) {
    const sizes = JSON.parse(photo.sizes) as number[]
    const w = sizes.find((x) => x >= PREVIEW_WIDTH) ?? sizes[sizes.length - 1]
    head.image = { url: `${SITE}/media/${a.cover}-${w}.webp`, w, h: Math.round((photo.h * w) / photo.w) }
  }
  return head
}

/**
 * An article's page: the same app as every page, with the article's title, description and photo already in the HTML.
 * WhatsApp and the social networks never run the scripts, so without this every shared article looks like the home
 * page. Whatever goes wrong with the CMS, the ordinary page still goes out; the app finds the article by itself.
 */
async function articlePage(req: Request, env: Env, slug: string, lang: Lang) {
  // the app's ETag says nothing about the article: never let it answer "not modified"
  const headers = new Headers(req.headers)
  headers.delete('if-none-match')
  headers.delete('if-modified-since')
  let timer: ReturnType<typeof setTimeout> | null = null
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`no answer in ${HEAD_TIMEOUT_MS} ms`)), HEAD_TIMEOUT_MS)))
  const [page, head] = await Promise.all([
    env.ASSETS.fetch(new Request(req.url, { method: req.method, headers })),
    Promise.race([articleHead(env, slug, lang), late])
      .catch((e: unknown) => (console.error('article head', slug, e), null))
      .finally(() => clearTimeout(timer)),
  ])
  if (!head || page.status !== 200 || !page.headers.get('content-type')?.startsWith('text/html')) return page
  const out = new Headers(page.headers)
  for (const h of ['etag', 'last-modified', 'content-length', 'content-encoding']) out.delete(h)
  return new Response(req.method === 'HEAD' ? null : pageHtml(await page.text(), head), { headers: out })
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url)
    const article = url.pathname.match(/^\/articles\/([a-z0-9-]+)\/?$/)
    if (article && (req.method === 'GET' || req.method === 'HEAD')) return articlePage(req, env, article[1], url.searchParams.get('lang') === 'id' ? 'id' : 'en')
    if (url.pathname === '/sitemap.xml' && (req.method === 'GET' || req.method === 'HEAD')) return sitemap(env, url.origin)
    return (await handlePublic(req, env, ctx)) ?? env.ASSETS.fetch(req)
  },
} satisfies ExportedHandler<Env>
