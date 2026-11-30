/**
 * Serves the built app from `dist/` and renders `/config.js` from the environment once at startup.
 * App routes get `index.html`, with share links made absolute when `SKYTRACE_SITE_URL` is set; any
 * other path gets the same page with a 404, so the app shows its not-found message and crawlers see
 * the status. Pages about accounts, lists and labels ask search engines not to index them.
 */
import { join, normalize } from 'node:path'
import { legacySettingWarnings, parseConfig, renderConfigScript, renderIndexHtml } from './runtime-config'

const root = join(import.meta.dir, 'dist')
const configScript = renderConfigScript(process.env)
const { siteUrl } = parseConfig(process.env)
const indexHtml = await Bun.file(join(root, 'index.html')).text()
const port = Number(process.env.PORT ?? 3000)

/**
 * The client-side routes in `src/routes.tsx`, and whether search engines may index each. They
 * include the previous SkyTrace's addresses (`/profile/{actor}/{tab}`, `/label/{labeler}?value=`),
 * which the app redirects to their new form.
 */
const ROUTES: { pattern: RegExp; indexable: boolean }[] = [
  { pattern: /^\/$/, indexable: true },
  { pattern: /^\/faq\/?$/, indexable: true },
  { pattern: /^\/profile\/[^/]+(\/[^/]+)?\/?$/, indexable: false },
  { pattern: /^\/label\/[^/]+(\/[^/]+)?\/?$/, indexable: false },
  { pattern: /^\/list\/[^/]+\/[^/]+\/?$/, indexable: false },
]

/** Vite fingerprints everything under `/assets/`, so those files never change and can be cached for good. */
const cacheControl = (pathname: string) =>
  pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'

Bun.serve({
  port,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/config.js') {
      return new Response(configScript, { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' } })
    }
    // normalize() collapses `..` segments; the prefix check keeps requests inside dist/.
    const path = normalize(join(root, pathname))
    const file = Bun.file(path)
    if (path.startsWith(root) && pathname !== '/' && (await file.exists())) {
      return new Response(file, { headers: { 'Cache-Control': cacheControl(pathname) } })
    }
    const route = ROUTES.find(({ pattern }) => pattern.test(pathname))
    return new Response(renderIndexHtml(indexHtml, siteUrl, pathname), {
      status: route ? 200 : 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...(route?.indexable === false && { 'X-Robots-Tag': 'noindex' }),
      },
    })
  },
})

for (const warning of legacySettingWarnings(process.env)) console.warn(`Setting: ${warning}`)
console.log(`SkyTrace on http://localhost:${port}`)
