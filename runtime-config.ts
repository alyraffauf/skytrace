/**
 * Serve-time settings. The dev server and `server.ts` read them from the environment at startup
 * and render them into `/config.js`; the browser reads the result through `src/config.ts`.
 */
import { isDid } from '@atcute/lexicons/syntax'

export const LIST_TYPES = ['moderation', 'starter-pack', 'curation'] as const
export type ListType = (typeof LIST_TYPES)[number]

export type RuntimeConfig = {
  /** Moderation lists on Listed on need at least this many subscribers. 0 shows them all. */
  modlistThreshold: number
  /** Hide labeled posts by accounts that ask not to be shown to logged-out viewers. */
  respectNoUnauthenticated: boolean
  /** Profiles that block this account, or that it blocks, get no page. */
  blockTargetDid?: string
  /** Profiles that get no page. */
  hiddenDids: string[]
  /** List types with a section on profiles. */
  listTypes: ListType[]
  services: {
    labelview: string
    constellation: string
    slingshot: string
    cdn: string
    typeahead: string
    ufos: string
  }
  /** Where the Donate button goes. Set to an empty value to have no button or reminder. */
  donateUrl?: string
  /** Days between donation reminders. 0 turns them off. */
  donateReminderDays: number
  /** The public address SkyTrace is served at, for absolute share-image, canonical and `og:url` links. */
  siteUrl?: string
}

const DEFAULT_SERVICES: RuntimeConfig['services'] = {
  labelview: 'https://labelview.cute.haus',
  constellation: 'https://constellation.microcosm.blue',
  slingshot: 'https://slingshot.aly.town',
  cdn: 'https://cdn.bsky.app',
  typeahead: 'https://typeahead.waow.tech',
  ufos: 'https://ufos-api.microcosm.blue',
}

const DEFAULT_DONATE_URL = 'https://ko-fi.com/alyraffauf'

/** Browsers stop keeping a remembered date after 400 days, so a longer cadence could never come round. */
const MAX_REMINDER_DAYS = 400

type Env = Record<string, string | undefined>

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

/** A whole number written in plain digits, from 0 to `max`; 0 for anything else. */
function count(value: string | undefined, max = Number.MAX_SAFE_INTEGER) {
  const text = value?.trim() ?? ''
  const number = Number(text)
  return /^\d+$/.test(text) && number <= max ? number : 0
}

/** An http(s) URL, kept as written, or undefined for anything else. */
function httpUrl(value: string | undefined) {
  if (!value?.trim()) return undefined
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch {
    return undefined
  }
}

/**
 * An http(s) origin such as `https://example.com`, for the service and site URLs that SkyTrace adds
 * paths to. A URL with a path, query, fragment or credentials is refused, since requests would drop
 * or break on them.
 */
function originUrl(value: string | undefined) {
  const href = httpUrl(value)
  if (!href) return undefined
  const url = new URL(href)
  return url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password ? url.origin : undefined
}

/**
 * Settings the previous SkyTrace read under other names. Each still works when its new name is unset,
 * so an existing deployment keeps its behavior after the update; the server warns about them.
 */
const RENAMED_SETTINGS = {
  SKYTRACE_MIN_LIST_BLOCKING: 'SKYTRACE_MODLIST_THRESHOLD',
  SKYTRACE_DONATE_REMINDER_DAYS: 'SKYTRACE_DONATE_REMINDER',
  SKYTRACE_LABELVIEW_URL: 'SKYTRACE_LABELVIEW',
  SKYTRACE_IGNORE_NO_UNAUTHENTICATED: 'SKYTRACE_RESPECT_NO_UNAUTHENTICATED',
} as const
const REMOVED_SETTINGS = ['SKYTRACE_DISABLED_TABS']

/** Startup warnings for settings that use a previous SkyTrace name, or that no longer exist. */
export function legacySettingWarnings(env: Env): string[] {
  const renamed = Object.entries(RENAMED_SETTINGS).flatMap(([old, current]) =>
    env[old] === undefined
      ? []
      : [`${old} is now ${current}${old.includes('IGNORE') ? ', with the opposite meaning' : ''}.`],
  )
  const removed = REMOVED_SETTINGS.filter((name) => env[name] !== undefined).map(
    (name) => `${name} is no longer supported.`,
  )
  return [...renamed, ...removed]
}

/** Whether to respect `!no-unauthenticated`: the new setting, or else the inverse of the previous one. */
function respectsNoUnauthenticated(env: Env) {
  if (env.SKYTRACE_RESPECT_NO_UNAUTHENTICATED !== undefined)
    return env.SKYTRACE_RESPECT_NO_UNAUTHENTICATED.trim() === 'true'
  return (
    env.SKYTRACE_IGNORE_NO_UNAUTHENTICATED !== undefined && env.SKYTRACE_IGNORE_NO_UNAUTHENTICATED.trim() !== 'true'
  )
}

export function parseConfig(env: Env): RuntimeConfig {
  const blockTargetDid = env.SKYTRACE_BLOCK_TARGET_DID?.trim()
  const listTypes = env.SKYTRACE_LIST_TYPES?.trim()
    ? LIST_TYPES.filter((type) => list(env.SKYTRACE_LIST_TYPES).includes(type))
    : [...LIST_TYPES]
  return {
    modlistThreshold: count(env.SKYTRACE_MODLIST_THRESHOLD ?? env.SKYTRACE_MIN_LIST_BLOCKING),
    respectNoUnauthenticated: respectsNoUnauthenticated(env),
    blockTargetDid: blockTargetDid && isDid(blockTargetDid) ? blockTargetDid : undefined,
    hiddenDids: [...new Set(list(env.SKYTRACE_HIDDEN_DIDS).filter((did) => isDid(did)))],
    listTypes,
    services: {
      labelview: originUrl(env.SKYTRACE_LABELVIEW ?? env.SKYTRACE_LABELVIEW_URL) ?? DEFAULT_SERVICES.labelview,
      constellation: originUrl(env.SKYTRACE_CONSTELLATION) ?? DEFAULT_SERVICES.constellation,
      slingshot: originUrl(env.SKYTRACE_SLINGSHOT) ?? DEFAULT_SERVICES.slingshot,
      cdn: originUrl(env.SKYTRACE_CDN) ?? DEFAULT_SERVICES.cdn,
      typeahead: originUrl(env.SKYTRACE_TYPEAHEAD) ?? DEFAULT_SERVICES.typeahead,
      ufos: originUrl(env.SKYTRACE_UFOS) ?? DEFAULT_SERVICES.ufos,
    },
    // Unset means SkyTrace's own donation page; set but empty (or invalid) turns donations off.
    donateUrl: env.SKYTRACE_DONATE_URL === undefined ? DEFAULT_DONATE_URL : httpUrl(env.SKYTRACE_DONATE_URL),
    donateReminderDays: count(env.SKYTRACE_DONATE_REMINDER ?? env.SKYTRACE_DONATE_REMINDER_DAYS, MAX_REMINDER_DAYS),
    siteUrl: originUrl(env.SKYTRACE_SITE_URL),
  }
}

export const renderConfigScript = (env: Env) => `window.SKYTRACE_CONFIG = ${JSON.stringify(parseConfig(env))}\n`

const escapeAttribute = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

/**
 * Makes the page's share links absolute for one path. Link previews need absolute URLs, and only the
 * operator knows the public address, so without `siteUrl` the page is served unchanged.
 */
export function renderIndexHtml(html: string, siteUrl: string | undefined, pathname: string) {
  if (!siteUrl) return html
  const pageUrl = escapeAttribute(siteUrl + pathname)
  const tags = `  <meta property="og:url" content="${pageUrl}" />\n    <link rel="canonical" href="${pageUrl}" />\n  </head>`
  // Replacement callbacks, so `$` sequences in the request path are not read as replacement patterns.
  return html
    .replaceAll('content="/og.png"', () => `content="${escapeAttribute(siteUrl)}/og.png"`)
    .replace('</head>', () => tags)
}
