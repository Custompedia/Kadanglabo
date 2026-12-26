/*
 * A page's own <head> written into the site's index.html, for whatever reads the HTML without running the scripts:
 * link previews (WhatsApp, Facebook, LinkedIn, X) and search engines. Used at build time for the menu pages
 * (shared/static-pages-plugin.ts) and per request for the articles (worker/public.ts). The pages set the same values
 * themselves once they render (src/components/Page.tsx); keep the two the same.
 */

export const SITE = 'https://kadanglabo.com'

export interface PageHead {
  path: string
  title: string
  description: string
  /** the language of the address; English is the plain address, Indonesian the same one with ?lang=id */
  lang?: 'en' | 'id'
  /** og:type 'article' instead of 'website', with the language next to it */
  article?: boolean
  /** the page's own photo; without one the studio's image stays */
  image?: { url: string; w: number; h: number }
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * An address of this site ("/articles/x?tag=a#b") in the language of the page it is on. English is the plain address.
 * An address that names its language already keeps it.
 */
export function inLang(to: string, lang: 'en' | 'id') {
  const [, path, query, hash] = to.match(/^([^?#]*)(\?[^#]*)?(#.*)?$/) ?? []
  if (lang !== 'id' || !to.startsWith('/') || new URLSearchParams(query).has('lang')) return to
  return `${path}${query && query !== '?' ? `${query}&` : '?'}lang=id${hash ?? ''}`
}

/** A description as search results and link previews show it: one line, cut at a word. */
export function metaDescription(s: string, n = 160) {
  const line = s.replace(/\s+/g, ' ').trim()
  return line.length <= n ? line : `${line.slice(0, n - 1).replace(/\s+\S*$/, '')}…`
}

/** index.html with this page's title, description, addresses and photo in place of the home page's. */
export function pageHtml(html: string, p: PageHead) {
  const en = `${SITE}${p.path}`
  const id = `${en}?lang=id`
  const self = p.lang === 'id' ? id : en
  const head = [
    `<link rel="canonical" href="${self}" />`,
    `<link rel="alternate" hreflang="en" href="${en}" />`,
    `<link rel="alternate" hreflang="id" href="${id}" />`,
    `<link rel="alternate" hreflang="x-default" href="${en}" />`,
    `<meta property="og:url" content="${self}" />`,
    ...(p.article ? [`<meta property="og:locale" content="${p.lang === 'id' ? 'id_ID' : 'en_US'}" />`] : []),
    ...(p.image ? [`<meta property="og:image:width" content="${p.image.w}" />`, `<meta property="og:image:height" content="${p.image.h}" />`] : []),
  ].join('\n    ')
  // the new values go in through functions: in a plain replacement string a "$" in a title ("US$100") is a command
  const meta = (key: string, value: string) => (h: string) =>
    h.replace(new RegExp(`(<meta\\s+${key}\\s+content=")[^"]*(")`), (_, open: string, close: string) => `${open}${attr(value)}${close}`)
  const steps = [
    (h: string) => h.replace(/<title>[^<]*<\/title>/, () => `<title>${attr(p.title)}</title>`),
    meta('name="description"', p.description),
    meta('property="og:title"', p.title),
    meta('property="og:description"', p.description),
    ...(p.article ? [meta('property="og:type"', 'article')] : []),
    ...(p.image ? [meta('property="og:image"', p.image.url)] : []),
    ...(p.lang === 'id' ? [(h: string) => h.replace('<html lang="en">', '<html lang="id">')] : []),
    (h: string) => h.replace('</head>', () => `  ${head}\n  </head>`),
  ]
  return steps.reduce((h, step) => step(h), html)
}
