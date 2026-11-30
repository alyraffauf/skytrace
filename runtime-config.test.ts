/**
 * Property tests for the serve-time configuration: `parseConfig` reads untrusted environment strings,
 * `renderConfigScript` serves the result as `/config.js`, and `renderIndexHtml` writes request paths
 * into `index.html`.
 *
 * Defaults run quickly. For a long search:
 *   PROPTEST_RUNS=200000 bun test runtime-config.test.ts
 * Reproduce a failure with the seed and path fast-check prints: PROPTEST_SEED=<seed> (and the same runs).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as fc from 'fast-check'
import {
  LIST_TYPES,
  legacySettingWarnings,
  parseConfig,
  renderConfigScript,
  renderIndexHtml,
  type RuntimeConfig,
} from './runtime-config'

const RUNS = Number(process.env.PROPTEST_RUNS) || 300
const SEED = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const TIMEOUT = 10_000 + RUNS * 20

const check = <T>(arbitrary: fc.Arbitrary<T>, predicate: (value: T) => void) =>
  fc.assert(fc.property(arbitrary, predicate), { numRuns: RUNS, seed: SEED })

const env = (key: string, value: string | undefined) => parseConfig(value === undefined ? {} : { [key]: value })
const DEFAULTS = parseConfig({})

// ---------------------------------------------------------------------------------------------------------------
// Independent oracles

/** The atproto DID syntax, written from the spec rather than taken from the library the code uses. */
function isSpecDid(value: string) {
  if (value.length > 2048 || !value.startsWith('did:')) return false
  const rest = value.slice(4)
  const colon = rest.indexOf(':')
  if (colon < 1) return false
  const method = rest.slice(0, colon)
  const identifier = rest.slice(colon + 1)
  return (
    [...method].every((char) => char >= 'a' && char <= 'z') &&
    identifier.length > 0 &&
    [...identifier].every((char) => /[a-zA-Z0-9._:%-]/.test(char)) &&
    !identifier.endsWith(':') &&
    !identifier.endsWith('%')
  )
}

const isHttp = (url: URL) => url.protocol === 'http:' || url.protocol === 'https:'

const parseUrl = (value: string) => {
  try {
    return new URL(value)
  } catch {
    return undefined
  }
}

/** Paths the app appends to a base URL: a CDN image path, an XRPC call, and a share-image path. */
const APPENDED_PATHS = ['/x', '/img/avatar/plain/did:plc:abc/bafk@webp', '/xrpc/com.atproto.repo.getRecord', '/og.png']

/** A base URL the app can append paths to: a canonical http(s) origin, with nothing after the host and port. */
function expectBaseUrl(value: string) {
  const url = parseUrl(value)
  expect(url).toBeDefined()
  if (!url) return
  expect(isHttp(url)).toBe(true)
  expect(value).toBe(url.origin)
  for (const path of APPENDED_PATHS) {
    const joined = new URL(value + path)
    expect(joined.origin).toBe(url.origin)
    expect(joined.pathname).toBe(path)
  }
}

/** An http(s) URL that names only an origin: a root path, no query or fragment (an empty `?` or `#` names nothing), and no credentials. */
function acceptableBase(value: string) {
  const url = parseUrl(value.trim())
  return (
    !!value.trim() &&
    !!url &&
    isHttp(url) &&
    url.pathname === '/' &&
    !url.search &&
    !url.hash &&
    !url.username &&
    !url.password
  )
}

function expectValidConfig(config: RuntimeConfig) {
  for (const [value, max] of [
    [config.modlistThreshold, Number.MAX_SAFE_INTEGER],
    [config.donateReminderDays, 400],
  ] as const) {
    expect(Number.isSafeInteger(value)).toBe(true)
    expect(value).toBeGreaterThanOrEqual(0)
    expect(value).toBeLessThanOrEqual(max)
    expect(Object.is(value, -0)).toBe(false)
  }
  expect(typeof config.respectNoUnauthenticated).toBe('boolean')
  if (config.blockTargetDid !== undefined) expect(isSpecDid(config.blockTargetDid)).toBe(true)
  expect(config.hiddenDids.every(isSpecDid)).toBe(true)
  expect(new Set(config.hiddenDids).size).toBe(config.hiddenDids.length)
  // A subsequence of LIST_TYPES: known types only, each once, in canonical order.
  const indexes = config.listTypes.map((type) => LIST_TYPES.indexOf(type))
  expect(indexes.every((index, i) => index >= 0 && (i === 0 || index > (indexes[i - 1] ?? -1)))).toBe(true)
  for (const service of Object.values(config.services)) expectBaseUrl(service)
  if (config.siteUrl !== undefined) expectBaseUrl(config.siteUrl)
  if (config.donateUrl !== undefined) {
    const url = parseUrl(config.donateUrl)
    expect(url && isHttp(url)).toBe(true)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Generators

const whitespace = fc.constantFrom('', '', ' ', '  ', '\t', '\n', '\r\n', '\u00a0', '\ufeff', '\u2028', '\u3000')
const padded = (arbitrary: fc.Arbitrary<string>) =>
  fc.tuple(whitespace, arbitrary, whitespace).map(([before, value, after]) => before + value + after)
const anyText = fc.oneof(
  fc.string(),
  fc.string({ unit: 'binary', maxLength: 12 }),
  fc.string({ unit: 'grapheme', maxLength: 8 }),
)
const hostile = fc.constantFrom('</script>', '\u2028', '\u2029', '"', "'", '\\', '`', '${x}', '<!--', '\0', '🦋')

// Counts --------------------------------------------------------------------------------------------------------

type CountCase = { text: string; expected?: number }

const digits = (value: bigint | number) => String(value)
const countCase = (max: number): fc.Arbitrary<CountCase> =>
  fc
    .oneof(
      // Plain decimal integers in range read as themselves, with or without leading zeros.
      fc
        .tuple(
          fc.oneof(fc.integer({ min: 0, max: Math.min(max, 2 ** 31) }), fc.constantFrom(0, 1, max - 1, max)),
          fc.constantFrom('', '0', '00'),
        )
        .map(([value, zeros]) => ({ text: zeros + digits(value), expected: value })),
      // Out of range, negative, fractional, words and non-ASCII digits read as 0.
      fc.bigInt({ min: BigInt(max) + 1n, max: 10n ** 30n }).map((value) => ({ text: digits(value), expected: 0 })),
      fc.bigInt({ min: 1n, max: 10n ** 20n }).map((value) => ({ text: `-${value}`, expected: 0 })),
      fc
        .tuple(fc.integer({ min: 0, max: 500 }), fc.stringMatching(/^[0-9]{0,5}[1-9]$/))
        .map(([whole, fraction]) => ({ text: `${whole}.${fraction}`, expected: 0 })),
      fc
        .constantFrom(
          '',
          'Infinity',
          '-Infinity',
          'NaN',
          'true',
          'one',
          '1,000',
          '1_000',
          '1 000',
          '٣',
          '５',
          '१२',
          '1e400',
          '0x',
          '--1',
          '1-',
          'null',
          '[]',
          '{}',
        )
        .map((text) => ({ text, expected: 0 })),
      // Non-canonical spellings whose reading the contract leaves open; only the invariants apply.
      fc.constantFrom(
        '+5',
        '5.0',
        '1e2',
        '4e2',
        '0x10',
        '0b101',
        '0o17',
        '.5e1',
        '-0',
        '-0.0',
        '1.0000000000000000001',
      ),
      anyText,
    )
    .map((value) => (typeof value === 'string' ? { text: value } : value))

// DIDs ----------------------------------------------------------------------------------------------------------

const validDid = fc.oneof(
  fc
    .tuple(fc.stringMatching(/^[a-z]{1,6}$/), fc.stringMatching(/^[a-zA-Z0-9._:%-]{0,20}[a-zA-Z0-9._-]$/))
    .map(([method, id]) => `did:${method}:${id}`),
  fc.constantFrom('did:plc:z72i7hdynmk6r22z27h6tvur', 'did:web:example.com', 'did:web:localhost%3A8080'),
)
const nearDid = fc.oneof(
  fc.constantFrom(
    'did:PLC:abc',
    'DID:plc:abc',
    'did::abc',
    'did:plc:',
    'did:plc',
    'did:plc:abc:',
    'did:plc:abc%',
    'did:plc:a b',
    'did:plc:é',
    'did:pl c:abc',
    'did:1:abc',
    `did:plc:${'a'.repeat(2040)}`,
    `did:plc:${'a'.repeat(2041)}`,
  ),
  // One stray character inserted into a valid DID.
  fc
    .tuple(validDid, fc.nat(), fc.constantFrom(' ', '/', '#', '?', '@', 'é', '\n', ',', ':', '%'))
    .map(([did, at, char]) => did.slice(0, at % did.length) + char + did.slice(at % did.length)),
)
const didLike = fc.oneof(validDid, nearDid, anyText)

/** Comma-separated items with empties, duplicates and padding, as an operator might type them. */
const commaList = (item: fc.Arbitrary<string>) =>
  fc
    .array(fc.oneof(padded(item), fc.constant('')), { maxLength: 6 })
    .chain((items) =>
      fc.tuple(fc.constant(items), fc.subarray(items)).map(([all, repeats]) => [...all, ...repeats].join(',')),
    )

// URLs ----------------------------------------------------------------------------------------------------------

type UrlCase = { text: string; expected?: string }

const cleanHost = fc.oneof(
  fc.mixedCase(fc.domain()).filter((host) => !/(^|\.)xn--/i.test(host) && !/(^|\.)(\d+|0x[0-9a-f]*)\.?$/i.test(host)),
  fc.constantFrom('localhost', '127.0.0.1', '[::1]'),
)
const cleanSegment = fc.stringMatching(/^[a-zA-Z0-9_~-]{1,6}$/)
/** Mostly none or one; two or more make an empty path segment, which is not an origin. */
const trailingSlashes = fc.oneof(
  { arbitrary: fc.constantFrom(0, 1), weight: 6 },
  { arbitrary: fc.constantFrom(2, 3), weight: 1 },
)

/** Valid base URLs built from parts, with the canonical form worked out from the same parts. */
const cleanUrl: fc.Arbitrary<UrlCase> = fc
  .record({
    scheme: fc.constantFrom('http', 'https', 'HTTP', 'Https'),
    host: cleanHost,
    port: fc.option(fc.oneof(fc.constantFrom(80, 443), fc.integer({ min: 0, max: 65535 })), { nil: undefined }),
    segments: fc.array(cleanSegment, { maxLength: 3 }),
    trailing: trailingSlashes,
  })
  .map(({ scheme, host, port, segments, trailing }) => {
    const lower = scheme.toLowerCase()
    const defaultPort = lower === 'http' ? 80 : 443
    const portText = port === undefined ? '' : `:${port}`
    const path = segments.map((segment) => `/${segment}`).join('')
    return {
      text: `${scheme}://${host}${portText}${path}${'/'.repeat(trailing)}`,
      // Only an origin is kept: a bare host, with at most the root slash after it.
      expected:
        path === '' && trailing <= 1
          ? `${lower}://${host.toLowerCase()}${port === undefined || port === defaultPort ? '' : portText}`
          : undefined,
    }
  })

/** Each part is usually well formed, so a case tends to break one or two constraints rather than all of them. */
const part = (clean: fc.Arbitrary<string>, broken: fc.Arbitrary<string>) =>
  fc.oneof({ arbitrary: clean, weight: 3 }, { arbitrary: broken, weight: 1 })

const dirtyUrl: fc.Arbitrary<UrlCase> = fc
  .tuple(
    part(
      fc.constantFrom('http', 'https', 'HTTP', 'hTTps'),
      fc.constantFrom('ftp', 'ws', 'wss', 'file', 'javascript', 'data', 'mailto', 'blob:https', ''),
    ),
    part(fc.constant('://'), fc.constantFrom(':', ':/', ':\\\\', ':///', '//')),
    part(fc.constant(''), fc.constantFrom('user@', 'user:pass@', ':@', '@', 'a%40b:c@')),
    part(
      cleanHost,
      fc.constantFrom(
        '',
        'exa mple.com',
        'bücher.de',
        'xn--bcher-kva.de',
        '0x7f.1',
        '999.1.1.1',
        '[::1',
        'a<b',
        'EXAMPLE.COM.',
        '%41.com',
        'a\u3002example.com',
      ),
    ),
    part(fc.constantFrom('', ':8080'), fc.constantFrom(':', ':0', ':80', ':443', ':65535', ':65536', ':-1', ':08')),
    fc.array(
      part(
        cleanSegment,
        fc.oneof(
          fc.constantFrom('', '.', '..', '%2e', '%2E%2e', 'a b', '"', "'", '<', '>', '`', '{', '\\', '%', '%zz'),
          fc.constantFrom('é', '🦋', '&', '$&', ';', '@', ':', '</script>', '\u2028'),
          fc.string({ maxLength: 4 }),
        ),
      ),
      { maxLength: 4 },
    ),
    trailingSlashes,
    part(fc.constant(''), fc.constantFrom('?', '?a=1', '?a=/', '?/', '?#', '?a=1&b=2/', '?q="</script>"')),
    part(fc.constant(''), fc.constantFrom('#', '#top', '#/', '#a/', '#?x', "#'")),
  )
  .map(([scheme, separator, userinfo, host, port, segments, trailing, query, fragment]) => ({
    text: `${scheme}${separator}${userinfo}${host}${port}${segments.map((segment) => `/${segment}`).join('')}${'/'.repeat(trailing)}${query}${fragment}`,
  }))

const urlCase: fc.Arbitrary<UrlCase> = fc.oneof(
  { arbitrary: cleanUrl, weight: 3 },
  { arbitrary: dirtyUrl, weight: 4 },
  { arbitrary: anyText.map((text) => ({ text })), weight: 1 },
)
const urlText = fc.oneof(padded(urlCase.map((url) => url.text)), hostile)

// A whole environment -------------------------------------------------------------------------------------------

const SERVICE_KEYS = {
  labelview: 'SKYTRACE_LABELVIEW',
  constellation: 'SKYTRACE_CONSTELLATION',
  slingshot: 'SKYTRACE_SLINGSHOT',
  cdn: 'SKYTRACE_CDN',
  typeahead: 'SKYTRACE_TYPEAHEAD',
  ufos: 'SKYTRACE_UFOS',
} as const

const listTypeToken = fc.oneof(fc.constantFrom(...LIST_TYPES), fc.mixedCase(fc.constantFrom(...LIST_TYPES)), anyText)
const maybe = (arbitrary: fc.Arbitrary<string>) => fc.option(arbitrary, { nil: undefined, freq: 3 })

const anyEnvironment = fc.record({
  SKYTRACE_MODLIST_THRESHOLD: maybe(padded(countCase(Number.MAX_SAFE_INTEGER).map((count) => count.text))),
  SKYTRACE_RESPECT_NO_UNAUTHENTICATED: maybe(padded(fc.oneof(fc.constantFrom('true', 'TRUE', '1', 'yes'), anyText))),
  SKYTRACE_BLOCK_TARGET_DID: maybe(padded(didLike)),
  SKYTRACE_HIDDEN_DIDS: maybe(commaList(didLike)),
  SKYTRACE_LIST_TYPES: maybe(commaList(listTypeToken)),
  SKYTRACE_LABELVIEW: maybe(urlText),
  SKYTRACE_CONSTELLATION: maybe(urlText),
  SKYTRACE_SLINGSHOT: maybe(urlText),
  SKYTRACE_CDN: maybe(urlText),
  SKYTRACE_TYPEAHEAD: maybe(urlText),
  SKYTRACE_UFOS: maybe(urlText),
  SKYTRACE_DONATE_URL: maybe(fc.oneof(urlText, whitespace)),
  SKYTRACE_DONATE_REMINDER: maybe(padded(countCase(400).map((count) => count.text))),
  SKYTRACE_SITE_URL: maybe(urlText),
})

// ---------------------------------------------------------------------------------------------------------------

describe('parseConfig', () => {
  test('an empty environment uses the documented defaults', () => {
    expect(parseConfig({})).toEqual({
      modlistThreshold: 0,
      respectNoUnauthenticated: false,
      hiddenDids: [],
      listTypes: ['moderation', 'starter-pack', 'curation'],
      services: {
        labelview: 'https://labelview.cute.haus',
        constellation: 'https://constellation.microcosm.blue',
        slingshot: 'https://slingshot.aly.town',
        cdn: 'https://cdn.bsky.app',
        typeahead: 'https://typeahead.waow.tech',
        ufos: 'https://ufos-api.microcosm.blue',
      },
      donateUrl: 'https://ko-fi.com/alyraffauf',
      donateReminderDays: 0,
    })
  })

  test(
    'any environment parses without throwing into a configuration that meets every invariant',
    () => {
      check(anyEnvironment, (values) => {
        expectValidConfig(parseConfig(values))
      })
    },
    TIMEOUT,
  )

  test(
    'parsing is stable: a parsed configuration written back to the environment parses to itself',
    () => {
      check(anyEnvironment, (values) => {
        const config = parseConfig(values)
        const written: Record<string, string> = {
          SKYTRACE_MODLIST_THRESHOLD: String(config.modlistThreshold),
          SKYTRACE_RESPECT_NO_UNAUTHENTICATED: String(config.respectNoUnauthenticated),
          SKYTRACE_HIDDEN_DIDS: config.hiddenDids.join(','),
          // An empty list has to be written as a value with no known types.
          SKYTRACE_LIST_TYPES: config.listTypes.join(',') || 'none',
          SKYTRACE_DONATE_URL: config.donateUrl ?? '',
          SKYTRACE_DONATE_REMINDER: String(config.donateReminderDays),
        }
        if (config.blockTargetDid) written.SKYTRACE_BLOCK_TARGET_DID = config.blockTargetDid
        if (config.siteUrl) written.SKYTRACE_SITE_URL = config.siteUrl
        for (const [service, key] of Object.entries(SERVICE_KEYS)) {
          written[key] = config.services[service as keyof typeof SERVICE_KEYS]
        }
        expect(parseConfig(written)).toEqual(config)
      })
    },
    TIMEOUT,
  )

  test(
    'counts read plain decimal integers in range, padded or not, and everything invalid as 0',
    () => {
      for (const [key, max] of [
        ['SKYTRACE_MODLIST_THRESHOLD', Number.MAX_SAFE_INTEGER],
        ['SKYTRACE_DONATE_REMINDER', 400],
      ] as const) {
        check(fc.tuple(countCase(max), whitespace, whitespace), ([count, before, after]) => {
          const config = env(key, before + count.text + after)
          const value = key === 'SKYTRACE_DONATE_REMINDER' ? config.donateReminderDays : config.modlistThreshold
          expect(Number.isSafeInteger(value) && value >= 0 && value <= max).toBe(true)
          if (count.expected !== undefined) expect(value).toBe(count.expected)
        })
      }
    },
    TIMEOUT,
  )

  test('only the value true, ignoring surrounding whitespace, respects the no-unauthenticated request', () => {
    check(
      fc.tuple(
        whitespace,
        fc.oneof(fc.constantFrom('true', 'TRUE', 'True', '1', 'yes', 'on', 'false'), anyText),
        whitespace,
      ),
      ([before, value, after]) => {
        const respected = env('SKYTRACE_RESPECT_NO_UNAUTHENTICATED', before + value + after).respectNoUnauthenticated
        expect(respected).toBe(value === 'true')
      },
    )
  })

  test('the block target is the trimmed value when it is a DID, and unset otherwise', () => {
    check(fc.tuple(whitespace, didLike, whitespace), ([before, did, after]) => {
      const expected = isSpecDid(did.trim()) ? did.trim() : undefined
      expect(env('SKYTRACE_BLOCK_TARGET_DID', before + did + after).blockTargetDid).toBe(expected)
    })
  })

  test('hidden DIDs are exactly the valid DIDs in the comma-separated list, each once', () => {
    check(commaList(didLike), (text) => {
      const { hiddenDids } = env('SKYTRACE_HIDDEN_DIDS', text)
      const valid = new Set(
        text
          .split(',')
          .map((item) => item.trim())
          .filter(isSpecDid),
      )
      expect(new Set(hiddenDids)).toEqual(valid)
      expect(hiddenDids).toHaveLength(valid.size)
    })
  })

  test('list types keep the known values in canonical order; a blank value means all of them', () => {
    check(fc.oneof(commaList(listTypeToken), whitespace), (text) => {
      const named = new Set(text.split(',').map((item) => item.trim()))
      const expected = text.trim() ? LIST_TYPES.filter((type) => named.has(type)) : [...LIST_TYPES]
      expect(env('SKYTRACE_LIST_TYPES', text).listTypes).toEqual(expected)
    })
  })

  test(
    'service and site URLs keep a valid http(s) base and fall back for anything else',
    () => {
      const keys = [...Object.entries(SERVICE_KEYS), ['siteUrl', 'SKYTRACE_SITE_URL'] as const]
      check(
        fc.tuple(fc.constantFrom(...keys), urlCase, whitespace, whitespace),
        ([[field, key], url, before, after]) => {
          const text = before + url.text + after
          const config = env(key, text)
          const fallback = field === 'siteUrl' ? undefined : DEFAULTS.services[field as keyof typeof SERVICE_KEYS]
          const value = field === 'siteUrl' ? config.siteUrl : config.services[field as keyof typeof SERVICE_KEYS]
          if (url.expected !== undefined) expect(value).toBe(url.expected)
          if (!acceptableBase(text)) {
            expect(value).toBe(fallback)
            return
          }
          expect(value).toBeDefined()
          if (value === undefined) return
          expectBaseUrl(value)
          expect(value).toBe(new URL(text.trim()).origin)
        },
      )
    },
    TIMEOUT,
  )

  test(
    'the donate URL is the default when unset, off when blank or invalid, and otherwise the same address',
    () => {
      check(
        fc.oneof(
          urlCase.map((url) => url.text),
          whitespace,
          hostile,
        ),
        (url) => {
          expect(env('SKYTRACE_DONATE_URL', undefined).donateUrl).toBe('https://ko-fi.com/alyraffauf')
          const { donateUrl } = env('SKYTRACE_DONATE_URL', url)
          const input = parseUrl(url.trim())
          if (!url.trim() || !input || !isHttp(input)) {
            expect(donateUrl).toBeUndefined()
            return
          }
          expect(donateUrl).toBeDefined()
          // Same destination as the operator wrote, query and fragment included.
          expect(new URL(donateUrl ?? '').href).toBe(input.href)
        },
      )
    },
    TIMEOUT,
  )
})

describe('renderConfigScript', () => {
  const PREFIX = 'window.SKYTRACE_CONFIG = '

  test(
    'the script evaluates to the parsed configuration, whatever the environment holds',
    () => {
      const withHostileValues = fc.tuple(anyEnvironment, fc.constantFrom(...Object.keys(SERVICE_KEYS)), hostile)
      check(withHostileValues, ([values, field, text]) => {
        // Smuggle a hostile string into one variable as well as the generated ones.
        const all = { ...values, [SERVICE_KEYS[field as keyof typeof SERVICE_KEYS]]: `https://x.example/${text}` }
        const script = renderConfigScript(all)
        const expected = parseConfig(all)
        expect(script.startsWith(PREFIX)).toBe(true)
        expect(JSON.parse(script.slice(PREFIX.length))).toEqual(expected)
        const window: { SKYTRACE_CONFIG?: unknown } = {}
        // oxlint-disable-next-line no-new-func -- running the served script is the property under test
        new Function('window', script)(window)
        expect(window.SKYTRACE_CONFIG).toEqual(expected)
      })
    },
    TIMEOUT,
  )
})

// ---------------------------------------------------------------------------------------------------------------
// renderIndexHtml: a tiny tokenizer reads the page back the way a browser would split it into tags.

type Tag = { name: string; closing: boolean; attributes: [string, string][] }
type Token = Tag | string

const TOKEN =
  /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/gi
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const NAMED: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'" }

/** Decodes character references, refusing any `&` whose meaning would depend on the full HTML entity table. */
function unescapeAttribute(value: string) {
  return value.replace(/&([^;&]*)(;?)/g, (_, name: string, semicolon: string) => {
    const numeric = /^#(?:x([0-9a-f]+)|([0-9]+))$/i.exec(name)
    if (semicolon && numeric)
      return String.fromCodePoint(Number.parseInt(numeric[1] ?? numeric[2] ?? '', numeric[1] ? 16 : 10))
    const named = semicolon ? NAMED[name] : undefined
    if (named !== undefined) return named
    throw new Error(`unescaped & in attribute value: ${JSON.stringify(value)}`)
  })
}

function tokenize(html: string): Token[] {
  const tokens: Token[] = []
  let last = 0
  const text = (end: number) => {
    const chunk = html.slice(last, end).trim()
    if (chunk) tokens.push(chunk)
  }
  for (const match of html.matchAll(TOKEN)) {
    text(match.index)
    last = match.index + match[0].length
    const [raw, slash, name, attributeText] = match
    if (name === undefined) {
      tokens.push(raw)
      continue
    }
    const attributes = [...(attributeText ?? '').matchAll(ATTRIBUTE)]
      .map(([, key = '', double, single, bare]): [string, string] => [
        key.toLowerCase(),
        unescapeAttribute(double ?? single ?? bare ?? ''),
      ])
      .toSorted(([a], [b]) => a.localeCompare(b))
    tokens.push({ name: name.toLowerCase(), closing: slash === '/', attributes })
  }
  text(html.length)
  return tokens
}

const attribute = (token: Token, key: string) =>
  typeof token === 'string' ? undefined : token.attributes.find(([name]) => name === key)?.[1]
const isOgUrl = (token: Token) =>
  typeof token !== 'string' && token.name === 'meta' && attribute(token, 'property') === 'og:url'
const isCanonical = (token: Token) =>
  typeof token !== 'string' && token.name === 'link' && attribute(token, 'rel') === 'canonical'
const headIndex = (tokens: Token[], closing: boolean) =>
  tokens.findIndex((token) => typeof token !== 'string' && token.name === 'head' && token.closing === closing)

const INDEX_HTML = readFileSync(join(import.meta.dir, 'index.html'), 'utf8')

const safeText = fc.stringMatching(/^[a-zA-Z0-9 ./:_-]{0,12}$/)
const generatedPage = fc
  .tuple(
    fc.array(
      fc.oneof(
        fc
          .tuple(fc.constantFrom('og:image', 'twitter:image', 'og:title'), fc.oneof(fc.constant('/og.png'), safeText))
          .map(([property, content]) => `<meta property="${property}" content="${content}" />`),
        safeText.map((content) => `<meta name="description" content="${content}">`),
        fc.constant('<title>SkyTrace</title>'),
        fc.constant('<!-- a comment -->'),
      ),
      { maxLength: 6 },
    ),
    safeText,
  )
  .map(
    ([head, body]) =>
      `<!doctype html>\n<html>\n  <head>\n    ${head.join('\n    ')}\n  </head>\n  <body>${body}</body>\n</html>\n`,
  )
const page = fc.oneof({ arbitrary: fc.constant(INDEX_HTML), weight: 3 }, { arbitrary: generatedPage, weight: 1 })

const pathPiece = fc.oneof(
  fc.constantFrom('"', "'", '<', '>', '&', '&amp;', '&quot;', '&#34;', '&copy', '$&', "$'", '$`', '$$', '$1', '$<x>'),
  fc.constantFrom('..', '//', '/', '</head>', '<script>', 'content="/og.png"', '\u2028', '%22', '%3C', '🦋', 'é', ' '),
  fc.constantFrom('\n', '\0', 'profile', 'did:plc:abc', '?q=1', '#top'),
  fc.string({ maxLength: 6 }),
  fc.string({ unit: 'binary', maxLength: 4 }),
)
const rawPath = fc.array(pathPiece, { maxLength: 8 }).map((pieces) => `/${pieces.join('')}`)
/** Paths as the server sees them, after the URL parser has percent-encoded the request target. */
const servedPath = rawPath.map((path) => parseUrl(`http://localhost${path}`)?.pathname ?? '/')
const pathname = fc.oneof(rawPath, servedPath)

const siteUrl = fc.oneof(
  urlCase.map((url) => parseConfig({ SKYTRACE_SITE_URL: url.text }).siteUrl ?? 'https://skytrace.example'),
  fc.constantFrom(
    'https://skytrace.example',
    'http://127.0.0.1:8080',
    "https://x.example/a&b'c$&",
    'https://x.example/%22',
  ),
)

describe('renderIndexHtml', () => {
  test('without a site URL the page is served unchanged', () => {
    check(fc.tuple(page, pathname), ([html, path]) => {
      expect(renderIndexHtml(html, undefined, path)).toBe(html)
    })
  })

  test(
    'with a site URL, one canonical link and one og:url name the page, share images become absolute, and nothing else changes',
    () => {
      check(fc.tuple(page, siteUrl, pathname), ([html, site, path]) => {
        const output = renderIndexHtml(html, site, path)
        const before = tokenize(html)
        const after = tokenize(output)
        const address = site + path

        const ogUrls = after.filter(isOgUrl)
        const canonicals = after.filter(isCanonical)
        expect(ogUrls).toEqual([
          {
            name: 'meta',
            closing: false,
            attributes: [
              ['content', address],
              ['property', 'og:url'],
            ],
          },
        ])
        expect(canonicals).toEqual([
          {
            name: 'link',
            closing: false,
            attributes: [
              ['href', address],
              ['rel', 'canonical'],
            ],
          },
        ])
        // Both sit inside the head.
        for (const tag of [...ogUrls, ...canonicals]) {
          const at = after.indexOf(tag)
          expect(at).toBeGreaterThan(headIndex(after, false))
          expect(at).toBeLessThan(headIndex(after, true))
        }

        const absolute = (token: Token): Token =>
          typeof token === 'string'
            ? token
            : {
                ...token,
                attributes: token.attributes.map(([key, value]) =>
                  key === 'content' && value === '/og.png' ? [key, `${site}/og.png`] : [key, value],
                ),
              }
        expect(after.filter((token) => !isOgUrl(token) && !isCanonical(token))).toEqual(before.map(absolute))
        // The body is byte-for-byte the same. Added tags come before the real </head>, so it is the last one.
        expect(output.slice(output.lastIndexOf('</head>'))).toBe(html.slice(html.lastIndexOf('</head>')))
      })
    },
    TIMEOUT,
  )
})

// ---------------------------------------------------------------------------------------------------------------
// Regressions for contract violations found by the properties above. Each still fails; drop `.failing` once fixed.

describe('regressions', () => {
  // Contract: service and site URLs have no trailing slash, so appending "/path" never yields "//path".
  test('a service URL with a path, even an empty one like a double slash, falls back to the default', () => {
    expect(parseConfig({ SKYTRACE_CDN: 'https://cdn.example//' }).services.cdn).toBe(parseConfig({}).services.cdn)
    expect(parseConfig({ SKYTRACE_CDN: 'https://cdn.example/' }).services.cdn).toBe('https://cdn.example')
  })

  test('a service or site URL with credentials or a path is refused', () => {
    expect(parseConfig({ SKYTRACE_SLINGSHOT: 'https://u:p@slingshot.example' }).services.slingshot).toBe(
      parseConfig({}).services.slingshot,
    )
    expect(parseConfig({ SKYTRACE_SITE_URL: 'https://skytrace.example/app' }).siteUrl).toBeUndefined()
  })

  test('counts accept only plain digits', () => {
    for (const value of ['+5', '5.0', '1e2', '0x10', '.5e1', '1.0000000000000000001'])
      expect(parseConfig({ SKYTRACE_MODLIST_THRESHOLD: value }).modlistThreshold).toBe(0)
    expect(parseConfig({ SKYTRACE_MODLIST_THRESHOLD: ' 12 ' }).modlistThreshold).toBe(12)
  })

  // Contract: the donate URL is the operator's destination; only base URLs drop a trailing slash.
  test('a donate URL whose query ends in a slash keeps its query', () => {
    expect(parseConfig({ SKYTRACE_DONATE_URL: 'https://ko-fi.com/x?ref=a/' }).donateUrl).toBe(
      'https://ko-fi.com/x?ref=a/',
    )
  })

  // Contract: the donate URL is the operator's destination; only base URLs drop a trailing slash.
  test('a donate URL whose path ends in a slash keeps it', () => {
    expect(parseConfig({ SKYTRACE_DONATE_URL: 'https://example.com/donate/' }).donateUrl).toBe(
      'https://example.com/donate/',
    )
  })

  // Contract: renderConfigScript output evaluates back to parseConfig output; JSON turns -0 into 0.
  test('a count of -0 is read as plain 0', () => {
    expect(Object.is(parseConfig({ SKYTRACE_MODLIST_THRESHOLD: '-0' }).modlistThreshold, 0)).toBe(true)
  })
})

describe('settings from the previous SkyTrace', () => {
  const renamed = [
    ['SKYTRACE_MIN_LIST_BLOCKING', 'SKYTRACE_MODLIST_THRESHOLD'],
    ['SKYTRACE_DONATE_REMINDER_DAYS', 'SKYTRACE_DONATE_REMINDER'],
    ['SKYTRACE_LABELVIEW_URL', 'SKYTRACE_LABELVIEW'],
  ] as const
  const values = fc.oneof(
    fc.string({ maxLength: 12 }),
    fc.constantFrom('0', '7', '400', '401', 'https://lv.example', ''),
  )

  test('an old name alone works exactly like its new name, and the new name wins when both are set', () => {
    fc.assert(
      fc.property(fc.constantFrom(...renamed), values, values, ([old, current], value, other) => {
        expect(parseConfig({ [old]: value })).toEqual(parseConfig({ [current]: value }))
        expect(parseConfig({ [old]: other, [current]: value })).toEqual(parseConfig({ [current]: value }))
      }),
      { numRuns: RUNS, ...(SEED !== undefined && { seed: SEED }) },
    )
  })

  test('the old ignore setting means the opposite of the new respect setting', () => {
    expect(parseConfig({ SKYTRACE_IGNORE_NO_UNAUTHENTICATED: 'true' }).respectNoUnauthenticated).toBe(false)
    expect(parseConfig({ SKYTRACE_IGNORE_NO_UNAUTHENTICATED: 'false' }).respectNoUnauthenticated).toBe(true)
    expect(parseConfig({}).respectNoUnauthenticated).toBe(false)
    expect(
      parseConfig({ SKYTRACE_IGNORE_NO_UNAUTHENTICATED: 'false', SKYTRACE_RESPECT_NO_UNAUTHENTICATED: 'no' })
        .respectNoUnauthenticated,
    ).toBe(false)
  })

  test('every old or removed name that is set gets one warning, and current names get none', () => {
    expect(legacySettingWarnings({ SKYTRACE_MODLIST_THRESHOLD: '3', SKYTRACE_LABELVIEW: 'https://x.example' })).toEqual(
      [],
    )
    const warnings = legacySettingWarnings({
      SKYTRACE_MIN_LIST_BLOCKING: '3',
      SKYTRACE_IGNORE_NO_UNAUTHENTICATED: 'true',
      SKYTRACE_DISABLED_TABS: 'feed',
    })
    expect(warnings).toHaveLength(3)
    expect(warnings.join(' ')).toContain('SKYTRACE_MODLIST_THRESHOLD')
    expect(warnings.join(' ')).toContain('opposite meaning')
    expect(warnings.join(' ')).toContain('SKYTRACE_DISABLED_TABS')
  })
})
