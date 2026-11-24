import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'

const SITE = 'https://kadanglabo.com'

/**
 * The menu pages, each with the short English title search engines show under "Kadanglabo" (the sitelinks) and its
 * description. Keep these the same as the titles the pages set themselves (src/pages/*, via <Page title>).
 */
export const STATIC_PAGES: { path: string; title: string; description: string }[] = [
  {
    path: '/about',
    title: 'About',
    description:
      'About Kadanglabo, a community-based architecture consultancy in Yogyakarta: how we work with client and builder, our ethos, vision, mission and in-house team.',
  },
  {
    path: '/services',
    title: 'Services',
    description:
      'Kadanglabo services: master planning, building design, landscape, interior, lighting design, 3D visualisation, project management, rehabilitation and restoration.',
  },
  {
    path: '/work',
    title: 'Work',
    description:
      'Selected projects by Kadanglabo across three sectors: commercial, hospitality and residential design in Yogyakarta and beyond, plus the full project archive.',
  },
  {
    path: '/work/commercial',
    title: 'Commercial Design',
    description:
      'New builds, renovations and expansions for businesses and institutions, from foundation buildings to healthcare facilities.',
  },
  {
    path: '/work/hospitality',
    title: 'Hospitality Design',
    description: 'Resorts, villas, restaurants and guest houses designed around their setting and the people who visit.',
  },
  {
    path: '/work/residential',
    title: 'Selected Residential Design',
    description: 'Homes and housing estates: new builds, renovations and land development that fit their purpose.',
  },
  {
    path: '/work/archive',
    title: 'Project archive',
    description:
      'Every Kadanglabo project since 2020, from family homes to healthcare facilities. Filter by sector, location, year and status.',
  },
  {
    path: '/articles',
    title: 'Articles',
    description: 'News and events from the Kadanglabo studio in Yogyakarta: talks, open studio, publications and project stories.',
  },
  {
    path: '/contact',
    title: 'Contact',
    description: 'Contact Kadanglabo in Yogyakarta: studio address, WhatsApp, email and a form to start your project consultation.',
  },
  {
    path: '/editorial-policy',
    title: 'Editorial policy',
    description: 'How Kadanglabo articles are written and checked, including the use of AI, sources and corrections.',
  },
]

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** index.html with this page's title, description and addresses in place of the home page's. */
function pageHtml(html: string, p: (typeof STATIC_PAGES)[number]) {
  const url = `${SITE}${p.path}`
  const head = [
    `<link rel="canonical" href="${url}" />`,
    `<link rel="alternate" hreflang="en" href="${url}" />`,
    `<link rel="alternate" hreflang="id" href="${url}?lang=id" />`,
    `<link rel="alternate" hreflang="x-default" href="${url}" />`,
    `<meta property="og:url" content="${url}" />`,
  ].join('\n    ')
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${attr(p.title)}</title>`)
    .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${attr(p.description)}$2`)
    .replace(/(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${attr(p.title)}$2`)
    .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${attr(p.description)}$2`)
    .replace('</head>', `  ${head}\n  </head>`)
}

/**
 * After the browser build, writes about.html, services.html, work/archive.html … next to index.html: the same app,
 * but with each page's own title, description and canonical address already in the HTML, so search engines read
 * them without running the scripts first (they are what Google builds the sitelinks under the result from).
 * Workers static assets serve /about from about.html; every other address still falls back to index.html.
 */
export function staticPages(): Plugin {
  let outDir = ''
  return {
    name: 'kadanglabo-static-pages',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    async closeBundle() {
      const env = (this as { environment?: { name: string; config: { root: string; build: { outDir: string } } } }).environment
      if (env && env.name !== 'client') return
      const dir = env ? resolve(env.config.root, env.config.build.outDir) : outDir
      const html = await readFile(join(dir, 'index.html'), 'utf8')
      await Promise.all(
        STATIC_PAGES.map(async (p) => {
          const file = join(dir, `${p.path.slice(1)}.html`)
          await mkdir(dirname(file), { recursive: true })
          await writeFile(file, pageHtml(html, p))
        }),
      )
    },
  }
}
