/**
 * Differential tests of the social-graph reads against a generated world. Constellation's index is
 * built from the records as they were first written; since then some were rewritten to name someone
 * else, deleted, corrupted, lost with their repository, or became unreachable. Every read must return
 * exactly the linking records that still exist, pass their checks and still name the subject, and an
 * outage must fail the read rather than drop rows.
 *
 * PROPTEST_RUNS scales the run count (default 100); PROPTEST_SEED replays one seed.
 */
import { encode } from '@atcute/cbor'
import { CODEC_DCBOR, create, toString } from '@atcute/cid'
import type { Did } from '@atcute/lexicons'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'

const RUNS = Number(process.env.PROPTEST_RUNS) || 100
const SEED = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const STATS = Boolean(process.env.PROPTEST_STATS)

type Fetch = typeof fetch
const realFetch = globalThis.fetch
const { ServiceUnavailableError } = await import('./clients')
const { blocks, getBlockers, getListing, getListMembers, getVerifications, LinkSource } = await import('./graph')

afterEach(() => {
  globalThis.fetch = realFetch
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const cidOf = async (value: unknown) => toString(await create(CODEC_DCBOR, encode(value)))

// ---------------------------------------------------------------------------------------------------
// Worlds

const DIDS = [
  'did:plc:aliceaaaaaaaaaaaaaaaaaaa',
  'did:plc:bobbbbbbbbbbbbbbbbbbbbbb',
  'did:plc:carolccccccccccccccccccc',
  'did:web:dave.test',
] as Did[]
const CREATED = '2026-01-01T00:00:00.000Z'
const PURPOSES = ['app.bsky.graph.defs#modlist', 'app.bsky.graph.defs#curatelist', 'app.bsky.graph.defs#referencelist']

/** What became of a record after Constellation indexed it. */
type Fate =
  | { kind: 'current' }
  /** Rewritten so its linking field names someone (or some list) else. */
  | { kind: 'rewritten'; to: number }
  | { kind: 'deleted' }
  | { kind: 'repo-gone'; error: string; message?: string }
  | { kind: 'corrupt'; corruption: 'wrong-cid' | 'other-uri' | 'bad-schema' }
  /** Slingshot or the network is down: 502, 503, 504, or no answer. */
  | { kind: 'outage'; status?: number }
  /** An error response about this record alone, such as Slingshot's 500 for one it could not fetch. */
  | { kind: 'request-error'; status: number }

type StoredRecord = { uri: string; repo: Did; value: Record<string, unknown>; fate: Fate }
type Link = { did: Did; collection: string; rkey: string; subject: string; source: string }

type World = {
  records: Map<string, StoredRecord>
  /** Constellation's index, in the order it serves links. */
  index: Link[]
  constellationDown: boolean
  /** Constellation refuses the count with an error response that is not an outage. */
  countFails: boolean
  /** The most links Constellation returns per page, whatever limit is asked for. */
  pageSize: number
}

const fateArb = (rewrites: boolean, outages = true): fc.Arbitrary<Fate> =>
  fc.oneof(
    { weight: 6, arbitrary: fc.constant({ kind: 'current' as const }) },
    { weight: rewrites ? 2 : 0, arbitrary: fc.nat({ max: 7 }).map((to) => ({ kind: 'rewritten' as const, to })) },
    { weight: 1, arbitrary: fc.constant({ kind: 'deleted' as const }) },
    {
      weight: 1,
      arbitrary: fc.constantFrom<Fate>(
        { kind: 'repo-gone', error: 'RepoNotFound' },
        { kind: 'repo-gone', error: 'RepoDeactivated' },
        { kind: 'repo-gone', error: 'InvalidRequest', message: 'Could not find repo: did:plc:x' },
      ),
    },
    {
      weight: 1,
      arbitrary: fc
        .constantFrom('wrong-cid' as const, 'other-uri' as const, 'bad-schema' as const)
        .map((corruption) => ({ kind: 'corrupt' as const, corruption })),
    },
    {
      weight: outages ? 1 : 0,
      arbitrary: fc.constantFrom<Fate>(
        { kind: 'outage' },
        { kind: 'outage', status: 502 },
        { kind: 'outage', status: 504 },
      ),
    },
    {
      weight: 1,
      arbitrary: fc.constantFrom(500, 400).map((status) => ({ kind: 'request-error' as const, status })),
    },
  )

const did = fc.nat({ max: DIDS.length - 1 }).map((index) => DIDS[index]!)

type WorldSpec = {
  lists: { owner: Did; purpose: string; fate: Fate; blockers: number }[]
  blocks: { repo: Did; subject: Did; fate: Fate }[]
  verifications: { repo: Did; subject: Did; fate: Fate }[]
  items: { inOwnerRepo: boolean; other: Did; list: number; subject: Did; rewrite: 'list' | 'subject'; fate: Fate }[]
  phantoms: { repo: Did; subject: Did }[]
  constellationDown: boolean
  countFails: boolean
  pageSize: number
}

const worldSpecArb = (outages = true): fc.Arbitrary<WorldSpec> =>
  fc.record({
    lists: fc.array(
      fc.record({
        owner: did,
        // Moderation lists, the ones with a subscriber count, are the most involved; generate them most.
        purpose: fc.constantFrom(PURPOSES[0]!, ...PURPOSES),
        fate: fateArb(false, outages),
        blockers: fc.nat({ max: 3 }),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    blocks: fc.array(fc.record({ repo: did, subject: did, fate: fateArb(true, outages) }), { maxLength: 8 }),
    verifications: fc.array(fc.record({ repo: did, subject: did, fate: fateArb(true, outages) }), { maxLength: 6 }),
    items: fc.array(
      fc.record({
        inOwnerRepo: fc.boolean(),
        other: did,
        list: fc.nat({ max: 2 }),
        subject: did,
        rewrite: fc.constantFrom('list' as const, 'subject' as const),
        fate: fateArb(true, outages),
      }),
      { maxLength: 10 },
    ),
    // Index entries for records that never existed.
    phantoms: fc.array(fc.record({ repo: did, subject: did }), { maxLength: 2 }),
    constellationDown: fc.oneof(
      { weight: 12, arbitrary: fc.constant(false) },
      { weight: outages ? 1 : 0, arbitrary: fc.constant(true) },
    ),
    countFails: fc.oneof({ weight: 2, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
    pageSize: fc.integer({ min: 1, max: 5 }),
  })

const rewritten = (fate: Fate, original: string, pool: string[]) =>
  fate.kind === 'rewritten' ? pool[fate.to % pool.length]! : original

function buildWorld(spec: WorldSpec): World {
  const records = new Map<string, StoredRecord>()
  const index: Link[] = []
  const store = (repo: Did, collection: string, rkey: string, value: Record<string, unknown>, fate: Fate) => {
    const uri = `at://${repo}/${collection}/${rkey}`
    records.set(uri, { uri, repo, value, fate })
    return uri
  }
  const link = (repo: Did, collection: string, rkey: string, subject: string, field: string) =>
    index.push({ did: repo, collection, rkey, subject, source: `${collection}:${field}` })

  const listUris = spec.lists.map((list, i) => {
    const uri = store(
      list.owner,
      'app.bsky.graph.list',
      `l${i}`,
      { $type: 'app.bsky.graph.list', purpose: list.purpose, name: `List ${i}`, createdAt: CREATED },
      list.fate,
    )
    for (let n = 0; n < list.blockers; n++) link(DIDS[n]!, 'app.bsky.graph.listblock', `lb${i}x${n}`, uri, 'subject')
    return uri
  })

  spec.blocks.forEach((block, i) => {
    const subject = rewritten(block.fate, block.subject, DIDS)
    store(
      block.repo,
      'app.bsky.graph.block',
      `b${i}`,
      { $type: 'app.bsky.graph.block', subject, createdAt: CREATED },
      block.fate,
    )
    link(block.repo, 'app.bsky.graph.block', `b${i}`, block.subject, 'subject')
  })
  spec.verifications.forEach((verification, i) => {
    const subject = rewritten(verification.fate, verification.subject, DIDS)
    const value = {
      $type: 'app.bsky.graph.verification',
      subject,
      handle: 'someone.test',
      displayName: 'Someone',
      createdAt: CREATED,
    }
    store(verification.repo, 'app.bsky.graph.verification', `v${i}`, value, verification.fate)
    link(verification.repo, 'app.bsky.graph.verification', `v${i}`, verification.subject, 'subject')
  })
  spec.items.forEach((item, i) => {
    const list = listUris[item.list % listUris.length]!
    const owner = spec.lists[item.list % spec.lists.length]!.owner
    const repo = item.inOwnerRepo ? owner : item.other
    const value = {
      $type: 'app.bsky.graph.listitem',
      subject: item.rewrite === 'subject' ? rewritten(item.fate, item.subject, DIDS) : item.subject,
      list: item.rewrite === 'list' ? rewritten(item.fate, list, listUris) : list,
      createdAt: CREATED,
    }
    store(repo, 'app.bsky.graph.listitem', `i${i}`, value, item.fate)
    link(repo, 'app.bsky.graph.listitem', `i${i}`, list, 'list')
    link(repo, 'app.bsky.graph.listitem', `i${i}`, item.subject, 'subject')
  })
  spec.phantoms.forEach((phantom, i) => {
    link(phantom.repo, 'app.bsky.graph.block', `gone${i}`, phantom.subject, 'subject')
    link(phantom.repo, 'app.bsky.graph.verification', `gone${i}`, phantom.subject, 'subject')
  })
  return {
    records,
    index,
    constellationDown: spec.constellationDown,
    countFails: spec.countFails,
    pageSize: spec.pageSize,
  }
}

/** Any 5xx from Constellation is an outage; so are 502, 503 and 504 from Slingshot. */
const outageResponse = (status?: number) => {
  if (status === undefined) throw new TypeError('fetch failed')
  return json({ error: 'BadGateway' }, status)
}

async function slingshotAnswer(world: World, uri: string): Promise<Response> {
  const record = world.records.get(uri)
  if (!record) return json({ error: 'RecordNotFound', message: 'Could not locate record' }, 400)
  const { fate, value } = record
  switch (fate.kind) {
    case 'current':
    case 'rewritten':
      return json({ uri, cid: await cidOf(value), value })
    case 'deleted':
      return json({ error: 'RecordNotFound', message: 'Could not locate record' }, 404)
    case 'repo-gone':
      return json({ error: fate.error, message: fate.message }, 400)
    case 'outage':
      return outageResponse(fate.status)
    case 'request-error':
      return fate.status === 500
        ? json({ error: 'ServerError', message: 'failed to fetch record from its PDS' }, 500)
        : json({ error: 'InvalidRequest', message: 'something about this record' }, fate.status)
    case 'corrupt':
      switch (fate.corruption) {
        case 'wrong-cid':
          return json({ uri, cid: await cidOf({ ...value, tampered: true }), value })
        case 'other-uri':
          return json({ uri: `${uri}x`, cid: await cidOf(value), value })
        case 'bad-schema': {
          const { createdAt: _, ...bad } = value
          return json({ uri, cid: await cidOf(bad), value: bad })
        }
      }
  }
}

function constellationAnswer(world: World, url: URL): Response {
  if (world.constellationDown) return outageResponse(world.pageSize % 2 ? 500 : 503)
  const params = url.searchParams
  const matching = world.index.filter(
    (link) =>
      link.subject === params.get('subject') &&
      link.source === params.get('source') &&
      (!params.has('did') || params.getAll('did').includes(link.did)),
  )
  if (url.pathname === '/xrpc/blue.microcosm.links.getBacklinksCount') {
    return world.countFails
      ? json({ error: 'InvalidRequest', message: 'unsupported source' }, 400)
      : json({ total: matching.length })
  }
  expect(url.pathname).toBe('/xrpc/blue.microcosm.links.getBacklinks')
  const start = Number(params.get('cursor') ?? 0)
  const size = Math.min(Number(params.get('limit') ?? 16), world.pageSize)
  const page = matching.slice(start, start + size)
  return json({
    total: matching.length,
    records: page.map(({ did: repo, collection, rkey }) => ({ did: repo, collection, rkey })),
    cursor: start + size < matching.length ? String(start + size) : null,
  })
}

const requests = new Map<string, number>()

function useWorld(world: World) {
  const fake = async (input: Parameters<Fetch>[0]) => {
    const url = new URL(String(input))
    requests.set(url.host, (requests.get(url.host) ?? 0) + 1)
    if (url.host === 'slingshot.aly.town') {
      expect(url.pathname).toBe('/xrpc/blue.microcosm.repo.getRecordByUri')
      return slingshotAnswer(world, url.searchParams.get('at_uri')!)
    }
    if (url.host === 'constellation.microcosm.blue') return constellationAnswer(world, url)
    throw new Error(`unexpected request to ${url}`)
  }
  globalThis.fetch = fake as Fetch
}

// ---------------------------------------------------------------------------------------------------
// Model

/** What reading a record (with readRecord's leniency) gives, stated from the world rather than the code. */
type Read =
  { kind: 'value'; value: Record<string, unknown> } | { kind: 'gone' } | { kind: 'outage' } | { kind: 'error' }

function readModel(world: World, uri: string, collection: string): Read {
  const record = world.records.get(uri)
  if (!record || !uri.includes(`/${collection}/`)) return { kind: 'gone' }
  switch (record.fate.kind) {
    case 'current':
    case 'rewritten':
      return { kind: 'value', value: record.value }
    case 'outage':
      return { kind: 'outage' }
    case 'request-error':
      return { kind: 'error' }
    default:
      return { kind: 'gone' }
  }
}

/** Constellation's pages for a query, as the model walks them. */
function indexPages(world: World, subject: string, source: string, limit: number, repos?: Did[]) {
  const matching = world.index.filter(
    (link) => link.subject === subject && link.source === source && (!repos || repos.includes(link.did)),
  )
  const size = Math.min(limit, world.pageSize)
  const pages: Link[][] = []
  for (let start = 0; start < matching.length || start === 0; start += size)
    pages.push(matching.slice(start, start + size))
  return pages
}

type PageResult<T> = { kind: 'items'; items: T[] } | { kind: 'outage' }

/**
 * One page of linking records: the links whose records still exist, check out and still name the
 * subject in `field`. Any outage fails the page; a record that cannot be read for another reason
 * (a 500 for that record alone) is dropped like a missing one.
 */
function linkingPage(
  world: World,
  links: Link[],
  subject: string,
  field: string,
): PageResult<Link & { value: Record<string, unknown> }> {
  if (world.constellationDown) return { kind: 'outage' }
  const reads = links.map((link) =>
    readModel(world, `at://${link.did}/${link.collection}/${link.rkey}`, link.collection),
  )
  if (reads.some((read) => read.kind === 'outage')) return { kind: 'outage' }
  return {
    kind: 'items',
    items: links.flatMap((link, i) => {
      const read = reads[i]!
      return read.kind === 'value' && read.value[field] === subject ? [{ ...link, value: read.value }] : []
    }),
  }
}

async function outcome<T>(
  read: () => Promise<T>,
): Promise<{ kind: 'value'; value: T } | { kind: 'outage' } | { kind: 'error'; error: string }> {
  try {
    return { kind: 'value', value: await read() }
  } catch (error) {
    return error instanceof ServiceUnavailableError ? { kind: 'outage' } : { kind: 'error', error: String(error) }
  }
}

type Expectation = { kind: 'value'; value: unknown } | { kind: 'outage' } | { kind: 'error' }

/** A read that did not produce a value, as getListing reports it: gone is null, the rest fail. */
const unread = (read: Exclude<Read, { kind: 'value' }>): Expectation =>
  read.kind === 'gone' ? { kind: 'value', value: null } : { kind: read.kind }

/**
 * A list entry naming `member` resolves to its list only when the entry is live and intact, still
 * names the member, names a list in the entry's own repository, and that list is live and intact.
 * Moderation lists count their blocking subscribers.
 */
function expectedListing(world: World, link: Link, member: Did): Expectation {
  const item = readModel(world, `at://${link.did}/${link.collection}/${link.rkey}`, 'app.bsky.graph.listitem')
  if (item.kind !== 'value') return unread(item)
  const listUri = String(item.value.list)
  if (item.value.subject !== member || listUri.split('/')[2] !== link.did) return { kind: 'value', value: null }
  const list = readModel(world, listUri, 'app.bsky.graph.list')
  if (list.kind !== 'value') return unread(list)
  const { purpose } = list.value
  if (purpose !== PURPOSES[0]) return { kind: 'value', value: { listUri, purpose, subscribers: undefined } }
  if (world.constellationDown) return { kind: 'outage' }
  // A count that fails for another reason leaves the subscribers unknown rather than losing the listing.
  if (world.countFails) return { kind: 'value', value: { listUri, purpose, subscribers: undefined } }
  const subscribers = world.index.filter((l) => l.subject === listUri && l.source === LinkSource.listBlock).length
  return { kind: 'value', value: { listUri, purpose, subscribers } }
}

const coverage = new Map<string, number>()
const count = (event: string) => coverage.set(event, (coverage.get(event) ?? 0) + 1)
afterAll(() => {
  if (STATS) console.log('graph coverage', Object.fromEntries(coverage))
})

/** Walks a cursor-paginated read page by page, comparing each page with the model's. */
async function walk<T>(
  modelPages: PageResult<T>[],
  read: (cursor?: string) => Promise<{ items: unknown[]; cursor?: string }>,
  view: (item: unknown) => T,
) {
  let cursor: string | undefined
  for (const [index, expected] of modelPages.entries()) {
    const got = await outcome(() => read(cursor))
    if (expected.kind === 'outage') {
      count('page outage')
      return expect(got).toEqual({ kind: 'outage' })
    }
    expect(got.kind).toBe('value')
    if (got.kind !== 'value') return
    count(expected.items.length ? 'page with rows' : 'empty page')
    expect(got.value.items.map(view)).toEqual(expected.items)
    cursor = got.value.cursor
    if (index < modelPages.length - 1) expect(cursor).toBeDefined()
    else expect(cursor).toBeUndefined()
  }
}

describe('graph reads over a stale index', () => {
  test('getBlockers and getVerifications keep exactly the live, intact records still naming the account', async () => {
    await fc.assert(
      fc.asyncProperty(worldSpecArb(), did, async (spec, subject) => {
        const world = buildWorld(spec)
        useWorld(world)
        for (const [read, source] of [
          [getBlockers, LinkSource.block],
          [getVerifications, LinkSource.verification],
        ] as const) {
          const pages = indexPages(world, subject, source, 50).map((links) => {
            const page = linkingPage(world, links, subject, 'subject')
            if (page.kind === 'outage') return page
            return {
              kind: 'items' as const,
              items: page.items.map((link) => ({
                repo: link.did,
                uri: `at://${link.did}/${link.collection}/${link.rkey}`,
                record: link.value,
              })),
            }
          })
          await walk(
            pages,
            (cursor) => read(subject, cursor),
            (item) => {
              const { did: repo, uri, record } = item as { did: string; uri: string; record: unknown }
              return { repo, uri, record }
            },
          )
        }
      }),
      { numRuns: RUNS, seed: SEED },
    )
  })

  test('getListMembers keeps live items in the owner’s repository that still name the list, with the member they name', async () => {
    await fc.assert(
      fc.asyncProperty(worldSpecArb(), fc.nat({ max: 2 }), async (spec, which) => {
        const world = buildWorld(spec)
        useWorld(world)
        const list = spec.lists[which % spec.lists.length]!
        const listUri = `at://${list.owner}/app.bsky.graph.list/l${which % spec.lists.length}`
        const pages = indexPages(world, listUri, LinkSource.listItemOfList, 50, [list.owner]).map((links) => {
          const page = linkingPage(world, links, listUri, 'list')
          if (page.kind === 'outage') return page
          return {
            kind: 'items' as const,
            items: page.items
              .filter((item) => item.did === list.owner)
              .map((item) => ({ did: item.value.subject, uri: `at://${item.did}/${item.collection}/${item.rkey}` })),
          }
        })
        await walk(
          pages,
          (cursor) => getListMembers(listUri, cursor),
          (item) => item,
        )
      }),
      { numRuns: RUNS, seed: SEED },
    )
  })

  test('blocks is true exactly when an indexed block from the blocker still names the subject', async () => {
    await fc.assert(
      fc.asyncProperty(worldSpecArb(), did, did, async (spec, blocker, subject) => {
        const world = buildWorld(spec)
        useWorld(world)
        const [links] = indexPages(world, subject, LinkSource.block, 10, [blocker])
        const page = linkingPage(world, links!, subject, 'subject')
        const unreadable = links!.some(
          (link) =>
            readModel(world, `at://${link.did}/${link.collection}/${link.rkey}`, link.collection).kind === 'error',
        )
        // A block that cannot be read leaves the answer unknown; it fails rather than answer "no".
        const expected: Expectation =
          page.kind === 'outage'
            ? page
            : unreadable
              ? { kind: 'error' }
              : { kind: 'value', value: page.items.length > 0 }
        count(`blocks ${JSON.stringify(expected)}`)
        const got = await outcome(() => blocks(blocker, subject))
        if (expected.kind === 'error') expect(got.kind).toBe('error')
        else expect(got as unknown).toEqual(expected)
      }),
      { numRuns: RUNS, seed: SEED },
    )
  })

  test('getListing resolves an entry only when it, and the list it names in its own repository, check out', async () => {
    await fc.assert(
      fc.asyncProperty(worldSpecArb(), async (spec) => {
        const world = buildWorld(spec)
        useWorld(world)
        // Every entry naming any account, as each account's list memberships scan would read them.
        const links = world.index.filter((link) => link.source === LinkSource.listItemOfAccount)
        for (const link of links) {
          const member = link.subject as Did
          const uri = `at://${link.did}/${link.collection}/${link.rkey}`
          const got = await outcome(() => getListing({ did: link.did, uri }, member))
          const expected = expectedListing(world, link, member)
          count(`listing ${expected.kind === 'value' ? (expected.value ? 'found' : 'null') : expected.kind}`)
          // A record that cannot be read for a reason other than an outage fails this one entry; the
          // scan that calls getListing skips it.
          if (expected.kind === 'error') expect(got.kind).toBe('error')
          else expect(got as unknown).toEqual(expected)
        }
      }),
      { numRuns: RUNS, seed: SEED },
    )
  })
})

type Scan = {
  name: string
  read: (spec: WorldSpec, subject: Did, cursor?: string) => Promise<{ items: { uri: string }[]; cursor?: string }>
  /** The links the scan reads records for. */
  links: (world: World, spec: WorldSpec, subject: Did) => Link[]
}

const listUriOf = (spec: WorldSpec) => `at://${spec.lists[0]!.owner}/app.bsky.graph.list/l0`

const SCANS: Scan[] = [
  {
    name: 'getBlockers',
    read: (_, subject, cursor) => getBlockers(subject, cursor),
    links: (world, _, subject) => world.index.filter((l) => l.subject === subject && l.source === LinkSource.block),
  },
  {
    name: 'getVerifications',
    read: (_, subject, cursor) => getVerifications(subject, cursor),
    links: (world, _, subject) =>
      world.index.filter((l) => l.subject === subject && l.source === LinkSource.verification),
  },
  {
    name: 'getListMembers',
    read: (spec, _, cursor) => getListMembers(listUriOf(spec), cursor),
    links: (world, spec) =>
      world.index.filter(
        (l) =>
          l.subject === listUriOf(spec) && l.source === LinkSource.listItemOfList && l.did === spec.lists[0]!.owner,
      ),
  },
]

async function readAll(scan: Scan, spec: WorldSpec, subject: Did) {
  const items: { uri: string }[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < 100; pages++) {
    const page = await scan.read(spec, subject, cursor)
    items.push(...page.items)
    cursor = page.cursor
    if (cursor === undefined) break
  }
  return items
}

describe('one unreadable record in a scan', () => {
  // Metamorphic: making one linking record unreadable (for a reason other than an outage) removes
  // exactly that record's row; every other row, and the paging, stays as it was.
  test('drops only that row, and every other row still appears', async () => {
    await fc.assert(
      fc.asyncProperty(
        worldSpecArb(false),
        did,
        fc.constantFrom(...SCANS),
        fc.nat(),
        fc.constantFrom(500, 400),
        async (spec, subject, scan, pick, status) => {
          const world = buildWorld(spec)
          useWorld(world)
          const before = await readAll(scan, spec, subject)
          const readable = scan
            .links(world, spec, subject)
            .map((link) => `at://${link.did}/${link.collection}/${link.rkey}`)
            .filter((uri) => world.records.has(uri))
          if (!readable.length) return
          const broken = readable[pick % readable.length]!
          count(before.some((item) => item.uri === broken) ? 'broke a shown row' : 'broke a hidden row')
          world.records.get(broken)!.fate = { kind: 'request-error', status }
          const after = await readAll(scan, spec, subject)
          expect(after).toEqual(before.filter((item) => item.uri !== broken))
        },
      ),
      { numRuns: RUNS, seed: SEED },
    )
  })
})

describe('one record Slingshot cannot fetch', () => {
  const blocker = DIDS[1]!
  const subject = DIDS[0]!
  const world = buildWorld({
    lists: [{ owner: DIDS[2]!, purpose: PURPOSES[0]!, fate: { kind: 'current' }, blockers: 0 }],
    blocks: [
      { repo: blocker, subject, fate: { kind: 'current' } },
      { repo: DIDS[2]!, subject, fate: { kind: 'request-error', status: 500 } },
    ],
    verifications: [],
    items: [
      { inOwnerRepo: true, other: blocker, list: 0, subject: blocker, rewrite: 'list', fate: { kind: 'current' } },
      {
        inOwnerRepo: true,
        other: blocker,
        list: 0,
        subject: DIDS[3]!,
        rewrite: 'list',
        fate: { kind: 'request-error', status: 500 },
      },
    ],
    phantoms: [],
    constellationDown: false,
    countFails: false,
    pageSize: 50,
  })

  test('a blockers page still loads, without that record', async () => {
    useWorld(world)
    const page = await getBlockers(subject)
    expect(page.items.map((item) => item.did)).toEqual([blocker])
  })

  test('a list members page still loads, without that item', async () => {
    useWorld(world)
    const page = await getListMembers(`at://${DIDS[2]}/app.bsky.graph.list/l0`)
    expect(page.items.map((item) => item.did)).toEqual([blocker])
  })

  test('blocks fails rather than answer no when a candidate block cannot be read', async () => {
    useWorld(world)
    await expect(blocks(DIDS[2]!, subject)).rejects.toThrow()
    expect(await blocks(blocker, subject)).toBe(true)
  })
})
