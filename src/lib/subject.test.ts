import type { Did } from '@atcute/lexicons'
import { isCanonicalResourceUri, isDid, isNsid, isRecordKey } from '@atcute/lexicons/syntax'
import { describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'
import {
  blobCid,
  describeSubject,
  openWithApps,
  parseLookup,
  parseSubject,
  recordLocation,
  type Lookup,
  type Subject,
} from './subject'

// PROPTEST_RUNS=20000 bun test src/lib/subject.test.ts for a long search.
const numRuns = Number(process.env.PROPTEST_RUNS) || 300

// The collections SkyTrace has pages for, written out from the Bluesky lexicons.
const RECORD_KINDS = {
  profile: 'app.bsky.actor.profile',
  post: 'app.bsky.feed.post',
  list: 'app.bsky.graph.list',
  'starter-pack': 'app.bsky.graph.starterpack',
} as const
type RecordKind = keyof typeof RECORD_KINDS

const RECORD_NAMES: Record<string, string> = {
  'app.bsky.actor.profile': 'Profile',
  'app.bsky.feed.post': 'Post',
  'app.bsky.graph.block': 'Block',
  'app.bsky.graph.list': 'List',
  'app.bsky.graph.listitem': 'List entry',
  'app.bsky.graph.starterpack': 'Starter pack',
  'app.bsky.graph.verification': 'Verification',
}

// ---------------------------------------------------------------------------------------------
// Generators

const chars = (alphabet: string, minLength: number, maxLength: number) =>
  fc.string({ unit: fc.constantFrom(...alphabet), minLength, maxLength })

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

/** A handle: dotted labels with an alphabetic TLD. */
/** A DNS label as handles allow it: letters, digits and inner hyphens, never a hyphen at either end. */
const label = fc
  .tuple(chars('abcdefghijklmnopqrstuvwxyz0123456789', 1, 1), chars('abcdefghijklmnopqrstuvwxyz0123456789-', 0, 8))
  .map(([first, rest]) => (first + rest).replace(/-+$/, ''))

/** Valid handles: one to three labels, then a top-level domain that starts with a letter. */
const handle = fc
  .tuple(fc.array(label, { minLength: 1, maxLength: 3 }), chars('abcdefghijklmnopqrstuvwxyz', 2, 6))
  .map(([labels, tld]) => [...labels, tld].join('.'))

/** DIDs as SkyTrace sees them: did:plc, did:web, and other methods within the DID grammar, without percent escapes. */
const did: fc.Arbitrary<Did> = fc
  .oneof(
    { weight: 4, arbitrary: chars('abcdefghijklmnopqrstuvwxyz234567', 24, 24).map((id) => `did:plc:${id}`) },
    { weight: 2, arbitrary: handle.map((host) => `did:web:${host}`) },
    {
      weight: 1,
      arbitrary: fc
        .tuple(chars('abcdefghijklmnopqrstuvwxyz', 1, 8), chars(`${ALNUM}._:-`, 0, 20), chars(`${ALNUM}._-`, 1, 1))
        .map(([method, body, last]) => `did:${method}:${body}${last}`),
    },
  )
  .filter((value): value is Did => isDid(value))

/** Record keys, weighted towards TIDs and `self` but covering the whole record-key alphabet. */
const rkey = fc
  .oneof(
    { weight: 3, arbitrary: chars('234567abcdefghijklmnopqrstuvwxyz', 13, 13) },
    { weight: 1, arbitrary: fc.constant('self') },
    { weight: 3, arbitrary: chars(`${ALNUM}._:~-`, 1, 20) },
  )
  .filter(isRecordKey)

const nsid = fc
  .oneof(
    fc.constantFrom(...Object.keys(RECORD_NAMES), 'app.bsky.feed.like', 'app.bsky.feed.repost', 'com.example.thing'),
    fc
      .tuple(fc.array(chars('abcdefghijklmnopqrstuvwxyz', 1, 8), { minLength: 2, maxLength: 3 }), chars(ALNUM, 1, 10))
      .map(([authority, name]) => `${authority.join('.')}.${name}`),
  )
  .filter(isNsid)

const recordKind = fc.constantFrom<RecordKind>('profile', 'post', 'list', 'starter-pack')

/** Every subject SkyTrace can open in another app: an account, or a profile, post, list or starter pack. */
const openableSubject = fc.oneof(
  did.map((value): Subject => ({ kind: 'account', did: value })),
  fc
    .tuple(recordKind, did, rkey)
    .map(([kind, repo, key]): Subject => parseSubject(`at://${repo}/${RECORD_KINDS[kind]}/${key}`)),
)

/** What the search box should make of a link to a subject: lists and starter packs keep their key, the rest is the account. */
const expectedLookup = (subject: Subject): Lookup => {
  if (subject.kind === 'other') throw new Error('not openable')
  return subject.kind === 'list' || subject.kind === 'starter-pack'
    ? { kind: subject.kind, actor: subject.did, rkey: subject.rkey }
    : { kind: 'account', actor: subject.did }
}

/** Ways people paste the same link that should not change what it names. */
const decorate = fc.constantFrom<[string, (url: string) => string]>(
  ['as is', (url) => url],
  ['surrounding whitespace', (url) => ` \t${url}\n `],
  ['trailing slash', (url) => `${url}/`],
  ['query string', (url) => `${url}?ref_src=embed&x=%2F`],
  ['fragment', (url) => `${url}#top`],
  ['trailing slash, query and fragment', (url) => `${url}/?a=b#c`],
  ['uppercase scheme and host', (url) => url.replace(/^https:\/\/[^/]+/, (origin) => origin.toUpperCase())],
  ['http', (url) => url.replace(/^https:/, 'http:')],
  ['no scheme', (url) => url.replace(/^https:\/\//, '')],
  [
    'escaped colons in the path, as some apps share DIDs',
    (url) => {
      const { origin, pathname } = new URL(url)
      return origin + pathname.replaceAll(':', '%3A')
    },
  ],
)

const WHITESPACE = ['', ' ', '  ', '\t', '\n', '\r\n', ' ', ' ', '　', '﻿']

/** Usually nothing, sometimes one of these. */
const sometimes = (...values: string[]) =>
  fc.oneof({ weight: 3, arbitrary: fc.constant('') }, { weight: 1, arbitrary: fc.constantFrom(...values) })

/** A path segment that is odd in some way: dot segments, escapes of slashes and whitespace, unicode. */
const oddSegment = fc.oneof(
  fc.constantFrom(
    '',
    '.',
    '..',
    '%2F',
    '%2f',
    '%20',
    '%09',
    '%E0',
    '%',
    '%40alice.test',
    '%2e%2e',
    'a%2Fb',
    'a b',
    'did%3Aplc%3Aabc',
    '%E3%80%80',
    'a\\b',
    'at:',
  ),
  fc.string({ unit: 'binary', maxLength: 6 }),
  fc.string({ unit: 'grapheme', maxLength: 4 }),
)

const segment = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom('profile', 'start', 'starter-pack', 'lists', 'post', 'feed') },
  { weight: 2, arbitrary: did },
  { weight: 2, arbitrary: handle },
  { weight: 2, arbitrary: rkey },
  { weight: 2, arbitrary: oddSegment },
)

/** The routes the parser knows, with each segment sometimes swapped for an odd one, and arbitrary paths. */
const path = fc.oneof(
  fc
    .constantFrom(
      ['profile', 'A', 'lists', 'K'],
      ['profile', 'A', 'post', 'K'],
      ['profile', 'A'],
      ['start', 'A', 'K'],
      ['starter-pack', 'A', 'K'],
      ['A', 'lists', 'K'],
      ['A'],
      ['app.bsky.graph.list', 'K'],
      ['app.bsky.graph.starterpack', 'K'],
    )
    .chain((template) =>
      fc.tuple(
        ...template.map((part) =>
          fc.oneof(
            { weight: 6, arbitrary: part === 'A' ? fc.oneof(did, handle) : part === 'K' ? rkey : fc.constant(part) },
            { weight: 1, arbitrary: oddSegment },
          ),
        ),
      ),
    ),
  fc.array(segment, { maxLength: 5 }),
)

/** Search box input shaped like a handle, DID, AT URI or app link, with the usual and unusual decoration. */
const urlShaped = fc
  .tuple(
    sometimes(...WHITESPACE),
    sometimes('@', '@@', '@ ', '＠'),
    fc.oneof(
      { weight: 4, arbitrary: fc.constantFrom('', 'https://', 'at://') },
      {
        weight: 1,
        arbitrary: fc.constantFrom('http://', 'HTTPS://', 'HtTp://', 'AT://', '//', 'ftp://', 'https:/', 'at:/'),
      },
    ),
    fc.oneof(
      fc.constantFrom(
        'bsky.app',
        'BSKY.APP',
        'witchsky.app',
        'blacksky.community',
        'mu.social',
        'reddwarf.app',
        'parfait.social',
        'PARFAIT.SOCIAL',
        'pdsls.dev',
        'example.com',
        'www.bsky.app',
        'user@bsky.app',
        'bsky.app:443',
        'bsky.app:99999',
        '[::1]',
        '',
      ),
      did,
      handle,
    ),
    path,
    sometimes('/', '//'),
    sometimes('?', '?a=b', '?x=%2F', '#', '#frag', '?q#f', '#/x/y'),
    sometimes(...WHITESPACE),
  )
  .map(
    ([lead, at, scheme, host, segments, trailing, query, tail]) =>
      `${lead}${at}${scheme}${host}${segments.length ? '/' : ''}${segments.join('/')}${trailing}${query}${tail}`,
  )

const anyInput = fc.oneof(
  { weight: 6, arbitrary: urlShaped },
  { weight: 1, arbitrary: fc.string() },
  { weight: 1, arbitrary: fc.string({ unit: 'binary' }) },
  { weight: 1, arbitrary: fc.webUrl({ withQueryParameters: true, withFragments: true }) },
  { weight: 1, arbitrary: fc.string({ unit: fc.constantFrom(...'@/:%?#. \tab2F'), maxLength: 30 }) },
)

const isWellFormed = (lookup: Lookup) => lookup.actor !== '' && ('rkey' in lookup ? lookup.rkey !== '' : true)

const hasSlashOrWhitespace = (lookup: Lookup) =>
  /[\s/]/u.test(lookup.actor) || ('rkey' in lookup && /[\s/]/u.test(lookup.rkey))

// ---------------------------------------------------------------------------------------------

describe('generators', () => {
  test('produce syntactically valid identifiers and every openable subject kind', () => {
    const kinds = new Set<string>()
    fc.assert(
      fc.property(openableSubject, (subject) => {
        kinds.add(subject.kind)
        expect(subject.kind).not.toBe('other')
        if (subject.kind !== 'other') expect(isDid(subject.did)).toBe(true)
      }),
      { numRuns: 200 },
    )
    expect([...kinds].toSorted()).toEqual(['account', 'list', 'post', 'profile', 'starter-pack'])
  })
})

/** Bluesky's routes, written out from bsky.app; parfait serves them without the /profile prefix. */
const bluesky = (origin: string, profiles = '/profile') => ({
  account: (repo: string) => `${origin}${profiles}/${repo}`,
  profile: (repo: string) => `${origin}${profiles}/${repo}`,
  post: (repo: string, key: string) => `${origin}${profiles}/${repo}/post/${key}`,
  list: (repo: string, key: string) => `${origin}${profiles}/${repo}/lists/${key}`,
  'starter-pack': (repo: string, key: string) => `${origin}/starter-pack/${repo}/${key}`,
})

describe('openWithApps', () => {
  test('a link from every app opens the same actor, and for lists and starter packs the same record', () => {
    fc.assert(
      fc.property(openableSubject, decorate, (subject, [pasted, decoration]) => {
        for (const app of openWithApps) {
          const url = app.url(subject)
          expect(url).toBeString()
          const lookup = parseLookup(decoration(url!))
          // The search box does not read pdsls links, but it must never read one as something else.
          if (new URL(url!).hostname === 'pdsls.dev' && lookup === undefined) continue
          expect({ url, pasted, lookup }).toEqual({ url, pasted, lookup: expectedLookup(subject) })
        }
      }),
      { numRuns },
    )
  })

  // Each app's routes, as those apps serve them. A wrong route still names the actor, so the round trip above misses it.
  test('every link follows its app’s routes', () => {
    const routes: Record<string, ReturnType<typeof bluesky>> = {
      'bsky.app': bluesky('https://bsky.app'),
      'witchsky.app': bluesky('https://witchsky.app'),
      'blacksky.community': bluesky('https://blacksky.community'),
      'mu.social': bluesky('https://mu.social'),
      'parfait.social': bluesky('https://parfait.social', ''),
    }
    fc.assert(
      fc.property(openableSubject, (subject) => {
        if (subject.kind === 'other') return
        const key = 'rkey' in subject ? subject.rkey : ''
        const uri = 'uri' in subject ? subject.uri : `at://${subject.did}`
        for (const app of openWithApps) {
          const url = app.url(subject)!
          const host = new URL(url).hostname
          const expected =
            host === 'pdsls.dev' ? `https://pdsls.dev/${uri}` : routes[host]?.[subject.kind](subject.did, key)
          expect(url).toBe(expected!)
        }
      }),
      { numRuns },
    )
  })

  test('only pdsls can open a record SkyTrace has no kind for', () => {
    fc.assert(
      fc.property(did, nsid, rkey, (repo, collection, key) => {
        const subject = parseSubject(`at://${repo}/${collection}/${key}`)
        fc.pre(subject.kind === 'other')
        const linked = openWithApps.filter((app) => app.url(subject) !== undefined)
        expect(linked.map((app) => new URL(app.url(subject)!).hostname)).toEqual(['pdsls.dev'])
        expect(linked[0]!.url(subject)).toBe(`https://pdsls.dev/at://${repo}/${collection}/${key}`)
      }),
      { numRuns },
    )
  })
})

describe('parseLookup', () => {
  test('reads the AT URI of a subject the same way as an app link to it', () => {
    fc.assert(
      fc.property(
        fc.tuple(recordKind, did, rkey),
        fc.constantFrom('', '?x=1', '#frag', '/', '/extra'),
        (tuple, tail) => {
          const [kind, repo, key] = tuple
          const subject = parseSubject(`at://${repo}/${RECORD_KINDS[kind]}/${key}`)
          expect(parseLookup(`at://${repo}/${RECORD_KINDS[kind]}/${key}${tail}`)).toEqual(expectedLookup(subject))
        },
      ),
      { numRuns },
    )
  })

  test('reads handle links from any Bluesky build like DID links', () => {
    const app = fc.constantFrom(
      'https://bsky.app/profile/',
      'https://witchsky.app/profile/',
      'https://blacksky.community/profile/',
      'https://mu.social/profile/',
      'https://reddwarf.app/profile/',
      'https://parfait.social/',
    )
    fc.assert(
      fc.property(app, handle, rkey, decorate, (base, actor, key, [, decoration]) => {
        expect(parseLookup(decoration(`${base}${actor}`))).toEqual({ kind: 'account', actor })
        expect(parseLookup(decoration(`${base}${actor}/post/${key}`))).toEqual({ kind: 'account', actor })
        expect(parseLookup(decoration(`${base}${actor}/lists/${key}`))).toEqual({ kind: 'list', actor, rkey: key })
        const origin = new URL(base).origin
        for (const route of ['start', 'starter-pack'])
          expect(parseLookup(decoration(`${origin}/${route}/${actor}/${key}`))).toEqual({
            kind: 'starter-pack',
            actor,
            rkey: key,
          })
      }),
      { numRuns },
    )
  })

  test('a bare handle or DID, with or without @ and surrounding whitespace, is that account', () => {
    fc.assert(
      fc.property(
        fc.oneof(handle, did),
        fc.constantFrom('', '@'),
        fc.constantFrom(...WHITESPACE),
        fc.constantFrom(...WHITESPACE),
        (actor, at, lead, tail) => {
          expect(parseLookup(`${lead}${at}${actor}${tail}`)).toEqual({ kind: 'account', actor })
        },
      ),
      { numRuns },
    )
  })

  test('never throws, and any lookup names a non-empty actor and record key', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const lookup = parseLookup(input)
        if (lookup) expect({ input, lookup, wellFormed: isWellFormed(lookup) }).toMatchObject({ wellFormed: true })
      }),
      { numRuns: numRuns * 3 },
    )
  })

  test('input with no inner whitespace or percent escapes never yields a slash or whitespace', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        fc.pre(!/[\s%]/u.test(input.trim().replace(/^@/, '')))
        const lookup = parseLookup(input)
        if (lookup) expect({ input, lookup, bad: hasSlashOrWhitespace(lookup) }).toMatchObject({ bad: false })
      }),
      { numRuns: numRuns * 3 },
    )
  })

  // Contract: an actor or record key never contains a slash or whitespace. Fails through the families below.
  test('no input yields an actor or record key with a slash or whitespace', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const lookup = parseLookup(input)
        if (lookup) expect(hasSlashOrWhitespace(lookup)).toBe(false)
      }),
      { numRuns: Math.max(numRuns * 3, 1000), seed: 1 },
    )
  })

  // Contract: actors never contain whitespace. Text with inner whitespace is taken whole as a handle.
  test('inner whitespace is not an actor', () => {
    expect(parseLookup('alice bob')?.actor ?? '').not.toMatch(/\s/)
  })

  // Contract: actors never contain whitespace. Only the input is trimmed, not what follows its @.
  test('whitespace after @ is not part of the actor', () => {
    expect(parseLookup('@ alice.test')?.actor ?? '').not.toMatch(/\s/)
  })

  // Contract: actors never contain whitespace. Percent-decoding a link path can produce it.
  test('a percent-encoded space in a link is not an actor', () => {
    expect(parseLookup('https://bsky.app/profile/%20')?.actor ?? '').not.toMatch(/\s/)
  })

  // Contract: actors and record keys never contain a slash. Percent-decoding %2F produces one.
  test('a percent-encoded slash in a link does not reach the actor', () => {
    expect(parseLookup('https://bsky.app/profile/a%2Fb')?.actor ?? '').not.toContain('/')
  })

  // Contract: record keys never contain a slash. Percent-decoding %2F produces one.
  test('a percent-encoded slash in a link does not reach the record key', () => {
    const list = parseLookup('https://bsky.app/profile/alice.test/lists/a%2Fb')
    expect(list && 'rkey' in list ? list.rkey : '').not.toContain('/')
  })

  // Contract: an Open with link fed back to the search box names the same actor. A DID's own
  // percent escapes (did:web with a port) are decoded away, naming a different DID.
  test('a did:web with an escaped port round-trips through a Bluesky link', () => {
    const subject: Subject = { kind: 'account', did: 'did:web:localhost%3A2583' }
    expect(parseLookup(openWithApps[0]!.url(subject)!)).toEqual({ kind: 'account', actor: subject.did })
  })
})

describe('parseSubject and recordLocation', () => {
  test('a DID is its account', () => {
    fc.assert(
      fc.property(did, (value) => {
        expect(parseSubject(value)).toEqual({ kind: 'account', did: value })
        expect(recordLocation(value)).toBeUndefined()
      }),
      { numRuns },
    )
  })

  test('a canonical record URI keeps its repository, key and URI, and its kind follows its collection', () => {
    fc.assert(
      fc.property(did, nsid, rkey, (repo, collection, key) => {
        const uri = `at://${repo}/${collection}/${key}`
        const kind = (Object.keys(RECORD_KINDS) as RecordKind[]).find((name) => RECORD_KINDS[name] === collection)
        expect(parseSubject(uri)).toEqual(kind ? { kind, did: repo, rkey: key, uri } : { kind: 'other', uri })
        expect(recordLocation(uri)).toEqual(kind ? { did: repo, rkey: key } : undefined)
      }),
      { numRuns },
    )
  })

  test('anything else is an other subject carrying its input, and has no location', () => {
    const nearValid = fc.tuple(did, handle, recordKind, rkey).chain(([repo, name, kind, key]) => {
      const uri = `at://${repo}/${RECORD_KINDS[kind]}/${key}`
      return fc.constantFrom(
        `at://${name}/${RECORD_KINDS[kind]}/${key}`,
        `${uri}?x=1`,
        `${uri}#frag`,
        `${uri}/`,
        `${uri}/extra`,
        `AT://${repo}/${RECORD_KINDS[kind]}/${key}`,
        `at://${repo}/${RECORD_KINDS[kind]}`,
        `at://${repo}`,
        ` ${uri}`,
        `${repo} `,
        `https://bsky.app/profile/${repo}`,
      )
    })
    fc.assert(
      fc.property(fc.oneof(nearValid, anyInput), (input) => {
        fc.pre(!isDid(input) && !isCanonicalResourceUri(input))
        expect(parseSubject(input)).toEqual({ kind: 'other', uri: input })
        expect(recordLocation(input)).toBeUndefined()
      }),
      { numRuns },
    )
  })
})

describe('describeSubject', () => {
  test('names accounts, the records SkyTrace knows, and otherwise the collection', () => {
    fc.assert(
      fc.property(did, nsid, rkey, (repo, collection, key) => {
        expect(describeSubject(repo)).toBe('Account')
        expect(describeSubject(`at://${repo}/${collection}/${key}`)).toBe(RECORD_NAMES[collection] ?? collection)
      }),
      { numRuns },
    )
  })

  test('never throws or comes back empty, and calls what it cannot read a record', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const description = describeSubject(input)
        expect(description).not.toBe('')
        if (!isDid(input) && !isCanonicalResourceUri(input)) expect(description).toBe('Record')
      }),
      { numRuns },
    )
  })
})

describe('blobCid', () => {
  test('reads the CID from current and legacy blob references', () => {
    const cid = chars('abcdefghijklmnopqrstuvwxyz234567', 20, 59).map((rest) => `baf${rest}`)
    const mimeType = fc.constantFrom('image/jpeg', 'image/png', 'video/mp4', 'text/vtt')
    fc.assert(
      fc.property(cid, mimeType, fc.nat(), (value, type, size) => {
        expect(blobCid({ $type: 'blob', ref: { $link: value }, mimeType: type, size })).toBe(value)
        expect(blobCid({ cid: value, mimeType: type })).toBe(value)
      }),
      { numRuns },
    )
  })
})
