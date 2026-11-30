/**
 * Differential tests of verified scans: a page keeps an item only if every account and record it
 * refers to still stands, and a service outage fails the page instead of dropping rows. Each world
 * generates accounts (resolvable or not, deleted or deactivated, with or without a readable profile
 * that may ask not to be shown logged out) and records (intact, deleted, corrupted, unfetchable, or
 * behind an outage), served through fakes of Slingshot, PLC, did:web hosts and each account's PDS,
 * and the page is read through a real QueryClient.
 *
 * PROPTEST_RUNS scales the run count (default 100); PROPTEST_SEED replays one seed. PROPTEST_KNOWN_BUGS=1
 * also generates the DID-document outages that the `test.failing` regression below covers.
 */
import { encode } from '@atcute/cbor'
import { CODEC_DCBOR, create, toString } from '@atcute/cid'
import type { Did } from '@atcute/lexicons'
import { QueryClient } from '@tanstack/solid-query'
import { afterEach, describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'

const RUNS = Number(process.env.PROPTEST_RUNS) || 100
const SEED = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const STATS = Boolean(process.env.PROPTEST_STATS)
const KNOWN_BUGS = Boolean(process.env.PROPTEST_KNOWN_BUGS)

type Fetch = typeof fetch
const realFetch = globalThis.fetch
const { ServiceUnavailableError } = await import('./api/clients')
const { config } = await import('./config')
const { verifiedPagedQuery } = await import('./queries')

const respectNoUnauthenticated = config.respectNoUnauthenticated
afterEach(() => {
  globalThis.fetch = realFetch
  config.respectNoUnauthenticated = respectNoUnauthenticated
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

type Resolution =
  | 'verified'
  /** Slingshot refuses the DID (its handle fails verification); its DID document still names the PDS. */
  | 'unverified'
  /** Neither Slingshot nor the DID document knows it. */
  | 'unresolvable'
  | 'slingshot-outage'
  /** Slingshot refuses the DID and the DID document's host is down. */
  | 'document-outage'

type RepoStatus = 'active' | 'deleted' | 'deactivated' | 'takendown'

type Profile =
  | { kind: 'none' }
  | { kind: 'intact'; noUnauthenticated: boolean }
  /** Served with a CID that does not match: unverifiable, so it reads as no profile. */
  | { kind: 'corrupt'; noUnauthenticated: boolean }
  /** Slingshot answers 500 for it: unreadable, so its self-labels are unknown. */
  | { kind: 'unreadable' }
  | { kind: 'outage' }

type Account = { resolution: Resolution; status: RepoStatus; statusUnknown: boolean; profile: Profile }

type RecordFate = 'intact' | 'deleted' | 'corrupt' | 'unreadable' | 'outage'

const COLLECTIONS = ['app.bsky.feed.post', 'app.bsky.graph.block', 'app.bsky.graph.list'] as const
type Collection = (typeof COLLECTIONS)[number]

type World = {
  accounts: Account[]
  /** `fates[account][collection]` for the one record of that kind in each repository. */
  fates: Record<Collection, RecordFate>[]
  respectNoUnauthenticated: boolean
}

const accountArb = (outages: boolean): fc.Arbitrary<Account> =>
  fc.record({
    resolution: fc.oneof(
      { weight: 6, arbitrary: fc.constant<Resolution>('verified') },
      { weight: 2, arbitrary: fc.constant<Resolution>('unverified') },
      { weight: 1, arbitrary: fc.constant<Resolution>('unresolvable') },
      { weight: outages ? 1 : 0, arbitrary: fc.constant<Resolution>('slingshot-outage') },
      { weight: outages && KNOWN_BUGS ? 1 : 0, arbitrary: fc.constant<Resolution>('document-outage') },
    ),
    status: fc.oneof(
      { weight: 6, arbitrary: fc.constant<RepoStatus>('active') },
      { weight: 1, arbitrary: fc.constantFrom<RepoStatus>('deleted', 'deactivated', 'takendown') },
    ),
    statusUnknown: fc.boolean(),
    profile: fc.oneof(
      { weight: 2, arbitrary: fc.constant<Profile>({ kind: 'none' }) },
      {
        weight: 4,
        arbitrary: fc.boolean().map((noUnauthenticated) => ({ kind: 'intact' as const, noUnauthenticated })),
      },
      {
        weight: 1,
        arbitrary: fc.boolean().map((noUnauthenticated) => ({ kind: 'corrupt' as const, noUnauthenticated })),
      },
      { weight: 1, arbitrary: fc.constant<Profile>({ kind: 'unreadable' }) },
      { weight: outages ? 1 : 0, arbitrary: fc.constant<Profile>({ kind: 'outage' }) },
    ),
  })

const fateArb = (outages: boolean) =>
  fc.oneof(
    { weight: 5, arbitrary: fc.constant<RecordFate>('intact') },
    { weight: 2, arbitrary: fc.constantFrom<RecordFate>('deleted', 'corrupt', 'unreadable') },
    { weight: outages ? 1 : 0, arbitrary: fc.constant<RecordFate>('outage') },
  )

// Outages are possible in a third of worlds, so most pages get as far as filtering.
const worldWith = (outages: boolean): fc.Arbitrary<World> =>
  fc.record({
    accounts: fc.array(accountArb(outages), { minLength: DIDS.length, maxLength: DIDS.length }),
    fates: fc.array(
      fc.record({
        'app.bsky.feed.post': fateArb(outages),
        'app.bsky.graph.block': fateArb(outages),
        'app.bsky.graph.list': fateArb(outages),
      }),
      { minLength: DIDS.length, maxLength: DIDS.length },
    ),
    respectNoUnauthenticated: fc.boolean(),
  })

// Outages are possible in a third of worlds, so most pages get as far as filtering.
const worldArb: fc.Arbitrary<World> = fc
  .oneof({ weight: 2, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) })
  .chain(worldWith)

/** A ref names an account, one of its records, or nothing SkyTrace can parse. */
type Ref =
  { kind: 'account'; account: number } | { kind: 'record'; account: number; collection: Collection } | { kind: 'junk' }

const refArb: fc.Arbitrary<Ref> = fc.oneof(
  { weight: 4, arbitrary: fc.nat({ max: DIDS.length - 1 }).map((account) => ({ kind: 'account' as const, account })) },
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant('record' as const),
      account: fc.nat({ max: DIDS.length - 1 }),
      collection: fc.constantFrom(...COLLECTIONS),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'junk' as const }) },
)

const refString = (ref: Ref) =>
  ref.kind === 'account'
    ? DIDS[ref.account]!
    : ref.kind === 'record'
      ? recordUri(ref.account, ref.collection)
      : 'not a ref'

const RKEYS: Record<Collection, string> = {
  'app.bsky.feed.post': '3lpost',
  'app.bsky.graph.block': '3lblock',
  'app.bsky.graph.list': '3llist',
}
const recordUri = (account: number, collection: Collection) =>
  `at://${DIDS[account]}/${collection}/${RKEYS[collection]}`
const pdsOf = (account: number) => `https://pds${account}.test`
const handleOf = (account: number) => `user${account}.test`

function recordValue(account: number, collection: Collection): Record<string, unknown> {
  switch (collection) {
    case 'app.bsky.feed.post':
      return { $type: collection, text: `post by ${account}`, createdAt: CREATED }
    case 'app.bsky.graph.block':
      return { $type: collection, subject: DIDS[(account + 1) % DIDS.length], createdAt: CREATED }
    case 'app.bsky.graph.list':
      return { $type: collection, purpose: 'app.bsky.graph.defs#modlist', name: 'List', createdAt: CREATED }
  }
}

const profileValue = (noUnauthenticated: boolean) => ({
  $type: 'app.bsky.actor.profile',
  displayName: 'Someone',
  ...(noUnauthenticated && {
    labels: { $type: 'com.atproto.label.defs#selfLabels', values: [{ val: '!no-unauthenticated' }] },
  }),
})

const outage = () => json({ error: 'ServiceUnavailable' }, 503)
const requestError = () => json({ error: 'ServerError', message: 'failed to fetch record from its PDS' }, 500)

/** Slingshot's answer for a record in `account`'s repository, served from the world. */
async function serveRecord(world: World, uri: string): Promise<Response> {
  const account = DIDS.findIndex((did) => uri.startsWith(`at://${did}/`))
  const { status, profile } = world.accounts[account]!
  if (status !== 'active') {
    const error = { deleted: 'RepoNotFound', deactivated: 'RepoDeactivated', takendown: 'RepoTakendown' }[status]
    return json({ error, message: `Could not find repo: ${DIDS[account]}` }, 400)
  }
  const collection = COLLECTIONS.find((c) => uri.includes(`/${c}/`))
  let fate: RecordFate
  let value: Record<string, unknown>
  if (uri.includes('/app.bsky.actor.profile/')) {
    if (profile.kind === 'none') fate = 'deleted'
    else fate = profile.kind === 'unreadable' ? 'unreadable' : profile.kind
    value = profileValue('noUnauthenticated' in profile && profile.noUnauthenticated)
  } else if (collection && uri === recordUri(account, collection)) {
    fate = world.fates[account]![collection]
    value = recordValue(account, collection)
  } else fate = 'deleted'
  switch (fate) {
    case 'intact':
      return json({ uri, cid: await cidOf(value!), value: value! })
    case 'corrupt':
      return json({ uri, cid: await cidOf({ ...value!, tampered: true }), value: value! })
    case 'deleted':
      return json({ error: 'RecordNotFound', message: 'Could not locate record' }, 400)
    case 'unreadable':
      return requestError()
    case 'outage':
      return outage()
  }
}

function didDocument(account: number) {
  return {
    id: DIDS[account],
    alsoKnownAs: [`at://${handleOf(account)}`],
    service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pdsOf(account) }],
  }
}

function useWorld(world: World) {
  const fake = async (input: Parameters<Fetch>[0]) => {
    const url = new URL(String(input))
    if (url.host === 'slingshot.aly.town') {
      if (url.pathname === '/xrpc/blue.microcosm.repo.getRecordByUri') {
        return serveRecord(world, url.searchParams.get('at_uri')!)
      }
      expect(url.pathname).toBe('/xrpc/blue.microcosm.identity.resolveMiniDoc')
      const account = DIDS.indexOf(url.searchParams.get('identifier') as Did)
      const { resolution } = world.accounts[account]!
      if (resolution === 'slingshot-outage') return outage()
      if (resolution !== 'verified') return json({ error: 'InvalidRequest', message: 'handle did not verify' }, 400)
      return json({ did: DIDS[account], handle: handleOf(account), pds: pdsOf(account), signing_key: 'zQ3sh' })
    }
    const documentFor =
      url.host === 'plc.directory'
        ? DIDS.indexOf(decodeURIComponent(url.pathname.slice(1)) as Did)
        : url.host === 'dave.test' && url.pathname === '/.well-known/did.json'
          ? DIDS.indexOf('did:web:dave.test' as Did)
          : undefined
    if (documentFor !== undefined) {
      const { resolution } = world.accounts[documentFor]!
      if (resolution === 'document-outage') return outage()
      if (resolution === 'unresolvable') return json({ message: 'DID not registered' }, 404)
      return json(didDocument(documentFor))
    }
    const pds = [...DIDS.keys()].find((account) => url.origin === pdsOf(account))
    if (pds !== undefined) {
      expect(url.pathname).toBe('/xrpc/com.atproto.sync.getRepoStatus')
      const { status, statusUnknown } = world.accounts[pds]!
      if (statusUnknown) return outage()
      if (status === 'deleted') return json({ error: 'RepoNotFound', message: 'Could not find repo' }, 400)
      return json(status === 'active' ? { did: DIDS[pds], active: true } : { did: DIDS[pds], active: false, status })
    }
    throw new Error(`unexpected request to ${url}`)
  }
  globalThis.fetch = fake as Fetch
}

// ---------------------------------------------------------------------------------------------------
// Model

type Verdict = 'stands' | 'gone' | 'outage'

/**
 * Whether an account stands, stated from the world: it must resolve and not be deleted. An outage
 * of Slingshot, of the DID document's host, or of its profile record leaves the answer unknown.
 * `hidesPosts` says whether this instance keeps its posts out of view.
 */
function accountModel(world: World, account: number): { verdict: Verdict; hidesPosts: boolean } {
  const { resolution, status, profile } = world.accounts[account]!
  const gone = { verdict: 'gone' as const, hidesPosts: true }
  if (resolution === 'slingshot-outage' || resolution === 'document-outage')
    return { verdict: 'outage', hidesPosts: true }
  if (resolution === 'unresolvable') return gone
  // A repository that is gone has no profile; an active one serves whatever its profile is.
  const served = status === 'active' ? profile : { kind: 'none' as const }
  if (served.kind === 'outage') return { verdict: 'outage', hidesPosts: true }
  // Only a readable, intact profile settles the self-label; an unreadable one leaves it unknown,
  // which counts as asking to be hidden. A missing or unverifiable profile asks for nothing.
  const asksHidden = served.kind === 'intact' ? served.noUnauthenticated : served.kind === 'unreadable'
  return {
    verdict: status === 'deleted' && !world.accounts[account]!.statusUnknown ? 'gone' : 'stands',
    hidesPosts: world.respectNoUnauthenticated && asksHidden,
  }
}

function refModel(world: World, ref: Ref): Verdict {
  if (ref.kind === 'junk') return 'gone'
  if (ref.kind === 'account') return accountModel(world, ref.account).verdict
  const { status } = world.accounts[ref.account]!
  const fate = status === 'active' ? world.fates[ref.account]![ref.collection] : 'deleted'
  if (fate === 'outage') return 'outage'
  if (fate !== 'intact') return 'gone'
  if (ref.collection !== 'app.bsky.feed.post') return 'stands'
  const author = accountModel(world, ref.account)
  if (author.verdict !== 'stands') return author.verdict
  return author.hidesPosts ? 'gone' : 'stands'
}

type Item = { id: number; refs: Ref[] }

const coverage = new Map<string, number>()
const count = (event: string) => coverage.set(event, (coverage.get(event) ?? 0) + 1)

describe('verifiedPagedQuery', () => {
  test('keeps exactly the items whose every ref still stands, and fails the page on an outage', async () => {
    const itemsArb = fc
      .array(fc.array(refArb, { minLength: 1, maxLength: 3 }), { maxLength: 6 })
      .map((refs) => refs.map((itemRefs, id): Item => ({ id, refs: itemRefs })))
    await fc.assert(
      fc.asyncProperty(
        worldArb,
        itemsArb,
        fc.option(fc.constantFrom('next', ''), { nil: undefined }),
        async (world, items, cursor) => {
          useWorld(world)
          config.respectNoUnauthenticated = world.respectNoUnauthenticated
          const queryClient = new QueryClient()
          try {
            const options = verifiedPagedQuery(
              queryClient,
              ['scan'],
              async (pageCursor?: string) => {
                expect(pageCursor).toBeUndefined()
                return { items, cursor }
              },
              (item) => item.refs.map(refString),
            )
            const verdicts = items.map((item) => item.refs.map((ref) => refModel(world, ref)))
            for (const verdict of verdicts.flat()) count(verdict)
            let got: unknown
            try {
              const data = await queryClient.fetchInfiniteQuery(options)
              got = data.pages[0]
            } catch (error) {
              got = error instanceof ServiceUnavailableError ? 'outage' : `error: ${error}`
            }
            if (verdicts.flat().includes('outage')) return expect(got).toBe('outage')
            const kept = items.filter((_, index) => verdicts[index]!.every((verdict) => verdict === 'stands'))
            count(kept.length === items.length ? 'page kept whole' : kept.length ? 'page partly kept' : 'page emptied')
            expect(got).toEqual({ items: kept, cursor })
          } finally {
            queryClient.clear()
          }
        },
      ),
      { numRuns: RUNS, seed: SEED },
    )
    if (STATS) console.log('verifiedPagedQuery coverage', Object.fromEntries(coverage))
  })
})

describe('one unreadable record in a verified scan', () => {
  // Metamorphic: making one record a page refers to unreadable (Slingshot's 500 for it) drops exactly
  // the items that refer to it; every other item still appears.
  test('drops only the items that refer to it', async () => {
    const itemsArb = fc
      .array(fc.array(refArb, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 6 })
      .map((refs) => refs.map((itemRefs, id): Item => ({ id, refs: itemRefs })))
    await fc.assert(
      fc.asyncProperty(worldWith(false), itemsArb, fc.nat(), async (world, items, pick) => {
        const read = async () => {
          useWorld(world)
          config.respectNoUnauthenticated = world.respectNoUnauthenticated
          const queryClient = new QueryClient()
          const options = verifiedPagedQuery(
            queryClient,
            ['scan'],
            async () => ({ items }),
            (item) => item.refs.map(refString),
          )
          return (await queryClient.fetchInfiniteQuery(options)).pages[0]!.items.map((item) => item.id)
        }
        const records = items.flatMap((item) => item.refs.flatMap((ref) => (ref.kind === 'record' ? [ref] : [])))
        if (!records.length) return
        const before = await read()
        const broken = records[pick % records.length]!
        count(`broke ${broken.collection}`)
        world.fates[broken.account]![broken.collection] = 'unreadable'
        const refersToBroken = (item: Item) =>
          item.refs.some((ref) => ref.kind === 'record' && refString(ref) === refString(broken))
        expect(await read()).toEqual(before.filter((id) => !refersToBroken(items[id]!)))
      }),
      { numRuns: RUNS, seed: SEED },
    )
  })
})

const allIntact = (): World => ({
  accounts: DIDS.map(() => ({
    resolution: 'verified',
    status: 'active',
    statusUnknown: false,
    profile: { kind: 'none' },
  })),
  fates: DIDS.map(() => ({
    'app.bsky.feed.post': 'intact',
    'app.bsky.graph.block': 'intact',
    'app.bsky.graph.list': 'intact',
  })),
  respectNoUnauthenticated: false,
})

const scan = async (world: World, refs: string[][]) => {
  useWorld(world)
  config.respectNoUnauthenticated = world.respectNoUnauthenticated
  const queryClient = new QueryClient()
  const items = refs.map((itemRefs, id) => ({ id, refs: itemRefs }))
  const options = verifiedPagedQuery(
    queryClient,
    ['scan'],
    async () => ({ items }),
    (item) => item.refs,
  )
  return (await queryClient.fetchInfiniteQuery(options)).pages[0]!.items.map((item) => item.id)
}

describe('scans around one unfetchable record', () => {
  test('a record Slingshot answers 500 for drops its row and the page still loads', async () => {
    const world = allIntact()
    world.fates[1]!['app.bsky.feed.post'] = 'unreadable'
    const ids = await scan(world, [
      [recordUri(0, 'app.bsky.feed.post')],
      [recordUri(1, 'app.bsky.feed.post')],
      [DIDS[2]!],
    ])
    expect(ids).toEqual([0, 2])
  })

  test('with the instance respecting it, posts by an account whose profile cannot be read are hidden', async () => {
    const world = allIntact()
    world.respectNoUnauthenticated = true
    world.accounts[1]!.profile = { kind: 'unreadable' }
    const ids = await scan(world, [
      [recordUri(0, 'app.bsky.feed.post')],
      [recordUri(1, 'app.bsky.feed.post')],
      [DIDS[1]!],
    ])
    expect(ids).toEqual([0, 2])
  })

  // Contract (stillExists): "A service outage fails the page so it can be retried; any other failure
  // counts as gone." When Slingshot refuses a DID, getAccount reads its DID document with a bare
  // fetch, so plc.directory being down throws a plain Error and the account's row silently vanishes.
  test('an account whose DID document host is down fails the page instead of vanishing', async () => {
    const world = allIntact()
    world.accounts[1]!.resolution = 'document-outage'
    await scan(world, [[DIDS[0]!], [DIDS[1]!]]).then(
      () => {
        throw new Error('the page loaded')
      },
      (error: unknown) => expect(error).toBeInstanceOf(ServiceUnavailableError),
    )
  })
})
