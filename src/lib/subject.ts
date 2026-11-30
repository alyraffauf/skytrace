import type { Did } from '@atcute/lexicons'
import { isLegacyBlob, type Blob, type LegacyBlob } from '@atcute/lexicons/interfaces'
import { isDid, isHandle, isRecordKey, parseCanonicalResourceUri } from '@atcute/lexicons/syntax'
import { config } from '../config'

/** Something a label, link or app can point at: an account or one of the record types SkyTrace shows. */
export type Subject =
  | { kind: 'account'; did: Did }
  | { kind: 'profile' | 'post' | 'list' | 'starter-pack'; did: Did; rkey: string; uri: string }
  | { kind: 'other'; uri: string }

const kindByCollection: Record<string, 'profile' | 'post' | 'list' | 'starter-pack'> = {
  'app.bsky.actor.profile': 'profile',
  'app.bsky.feed.post': 'post',
  'app.bsky.graph.list': 'list',
  'app.bsky.graph.starterpack': 'starter-pack',
}

export function parseSubject(value: string): Subject {
  if (isDid(value)) return { kind: 'account', did: value }
  try {
    const { repo, collection, rkey } = parseCanonicalResourceUri(value)
    const kind = kindByCollection[collection]
    return kind ? { kind, did: repo, rkey, uri: value } : { kind: 'other', uri: value }
  } catch {
    return { kind: 'other', uri: value }
  }
}

/** The repository and record key of a record SkyTrace can show, which is what its page routes need. */
export function recordLocation(uri: string): { did: Did; rkey: string } | undefined {
  const subject = parseSubject(uri)
  return 'rkey' in subject ? { did: subject.did, rkey: subject.rkey } : undefined
}

const recordNames: Record<string, string> = {
  'app.bsky.actor.profile': 'Profile',
  'app.bsky.feed.post': 'Post',
  'app.bsky.graph.block': 'Block',
  'app.bsky.graph.list': 'List',
  'app.bsky.graph.listitem': 'List entry',
  'app.bsky.graph.starterpack': 'Starter pack',
  'app.bsky.graph.verification': 'Verification',
}

/** What a subject is, in words: "Account", "Block", "List entry", or the collection NSID. */
export function describeSubject(value: string): string {
  if (isDid(value)) return 'Account'
  try {
    const { collection } = parseCanonicalResourceUri(value)
    return recordNames[collection] ?? collection
  } catch {
    return 'Record'
  }
}

type OpenWithApp = { name: string; icon: string; url: (subject: Subject) => string | undefined }

/**
 * Bluesky's routes, which its builds (Witchsky, Blacksky, mu) share. parfait uses the same routes
 * without the `/profile` prefix.
 */
const appRoutes =
  (origin: string, profiles = '/profile') =>
  (subject: Subject) => {
    switch (subject.kind) {
      case 'account':
      case 'profile':
        return `${origin}${profiles}/${subject.did}`
      case 'post':
        return `${origin}${profiles}/${subject.did}/post/${subject.rkey}`
      case 'list':
        return `${origin}${profiles}/${subject.did}/lists/${subject.rkey}`
      case 'starter-pack':
        return `${origin}/starter-pack/${subject.did}/${subject.rkey}`
      case 'other':
        return undefined
    }
  }

const pdslsRoutes = (subject: Subject) =>
  subject.kind === 'account' ? `https://pdsls.dev/at://${subject.did}` : `https://pdsls.dev/${subject.uri}`

export const openWithApps: OpenWithApp[] = [
  { name: 'Bluesky', icon: '/favicons/bluesky.png', url: appRoutes('https://bsky.app') },
  { name: 'Witchsky', icon: '/favicons/witchsky.ico', url: appRoutes('https://witchsky.app') },
  { name: 'Blacksky', icon: '/favicons/blacksky.png', url: appRoutes('https://blacksky.community') },
  { name: 'parfait', icon: '/favicons/parfait.svg', url: appRoutes('https://parfait.social', '') },
  { name: 'mu', icon: '/favicons/mu.png', url: appRoutes('https://mu.social') },
  { name: 'pdsls', icon: '/favicons/pdsls.ico', url: pdslsRoutes },
]

/** Bluesky's image CDN (or the configured one) serves any image blob in a repository, resized to one of these presets. */
type CdnPreset = 'avatar' | 'banner' | 'feed_thumbnail' | 'feed_fullsize'

export const cdnImageUrl = (preset: CdnPreset, did: string, cid: string) =>
  `${config.services.cdn}/img/${preset}/plain/${did}/${cid}@webp`

/** The CID of a blob reference, in either the current or the pre-2023 legacy shape. */
export const blobCid = (blob: Blob | LegacyBlob) => (isLegacyBlob(blob) ? blob.cid : blob.ref.$link)

/** A raw blob, such as a video, straight from the repository's PDS. */
export const blobUrl = (pds: string, did: string, cid: string) =>
  `${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`

/** What a search box entry points at. The actor may be a handle, so a list still needs its DID resolved. */
export type Lookup = { kind: 'account'; actor: string } | { kind: 'list' | 'starter-pack'; actor: string; rkey: string }

/**
 * Reads a handle, DID, `@handle`, AT URI, or a link from bsky.app, its builds (Witchsky, Blacksky,
 * mu, Red Dwarf), parfait.social or pdsls. Lists and starter packs keep their record key; anything
 * else SkyTrace has no page for, such as a post, falls back to the account it belongs to. Anything
 * that does not name a valid handle or DID reads as nothing.
 */
export function parseLookup(input: string): Lookup | undefined {
  const text = input.trim().replace(/^@/, '').trim()
  if (!text) return undefined
  if (/^at:\/\//i.test(text)) return lookupFromAtUri(text.slice('at://'.length))
  // Handles and DIDs never contain a slash, so anything that does is a link.
  if (!text.includes('/')) return lookupFor(text, undefined, undefined)
  let url: URL
  let path: string[]
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    // A DID keeps its own percent escapes, as a did:web with a port does; other segments are decoded.
    path = url.pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => (isDid(segment) ? segment : decodeURIComponent(segment)))
  } catch {
    return undefined
  }
  // pdsls puts an AT URI after its host: pdsls.dev/at://did/collection/rkey.
  if (path[0] === 'at:') return lookupFromAtUri(path.slice(1).join('/'))
  // bsky.app shares starter packs as /start/…; every app routes them as /starter-pack/….
  if (path[0] === 'start' || path[0] === 'starter-pack') return lookupFor(path[1], 'starter-pack', path[2])
  // parfait drops the /profile prefix: /{actor}/lists/{rkey} rather than /profile/{actor}/lists/{rkey}.
  const [actor, section, rkey] = url.hostname === 'parfait.social' ? path : path[0] === 'profile' ? path.slice(1) : []
  return lookupFor(actor, section === 'lists' ? 'list' : undefined, rkey)
}

function lookupFromAtUri(rest: string) {
  const [actor, collection = '', rkey] = rest.split(/[/?#]/)
  return lookupFor(actor, kindByCollection[collection], rkey)
}

function lookupFor(
  actor: string | undefined,
  kind: Subject['kind'] | undefined,
  rkey: string | undefined,
): Lookup | undefined {
  if (!actor || !(isDid(actor) || isHandle(actor))) return undefined
  return rkey && isRecordKey(rkey) && (kind === 'list' || kind === 'starter-pack')
    ? { kind, actor, rkey }
    : { kind: 'account', actor }
}
