/**
 * Differential tests of record reads against a fake repository. Each generated world serves records
 * through a fake Slingshot and a fake PDS, some of them corrupted in one specific way (a wrong or
 * missing CID, another URI, a schema violation, a foreign repository, a look-alike collection), and
 * the reads must keep exactly what a simple model of "this record, intact, in this repository and
 * collection" keeps.
 *
 * PROPTEST_RUNS scales the run count (default 100); PROPTEST_SEED replays one seed.
 */
import { AppBskyGraphBlock, AppBskyGraphListitem } from '@atcute/bluesky'
import { encode } from '@atcute/cbor'
import { CODEC_DCBOR, create, toString } from '@atcute/cid'
import type { Did, Nsid } from '@atcute/lexicons'
import type { BaseSchema } from '@atcute/lexicons/validations'
import { afterEach, describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'

const RUNS = Number(process.env.PROPTEST_RUNS) || 100
const SEED = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const STATS = Boolean(process.env.PROPTEST_STATS)

type Fetch = typeof fetch
const realFetch = globalThis.fetch
const { ServiceUnavailableError } = await import('./clients')
const { getRecord, listRecords, readRecord } = await import('./records')

type Route = (url: URL) => Response | Promise<Response>

function useNetwork(route: Route) {
  const fake = async (input: Parameters<Fetch>[0]) => route(new URL(String(input)))
  globalThis.fetch = fake as Fetch
}

afterEach(() => {
  globalThis.fetch = realFetch
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const cidOf = async (value: unknown) => toString(await create(CODEC_DCBOR, encode(value)))

// ---------------------------------------------------------------------------------------------------
// Worlds

const ALICE = 'did:plc:aliceaaaaaaaaaaaaaaaaaaa' as Did
const BOB = 'did:plc:bobbbbbbbbbbbbbbbbbbbbbb' as Did
const DIDS = [ALICE, BOB, 'did:web:carol.test' as Did]

type Kind = {
  collection: Nsid
  schema: BaseSchema
  valid: fc.Arbitrary<Record<string, unknown>>
  /** Values that break the schema in one way each. */
  invalid: fc.Arbitrary<Record<string, unknown>>
}

const createdAt = fc.constantFrom('2026-01-01T00:00:00.000Z', '2025-06-30T23:59:59Z')
// Records may carry fields their lexicon does not name, including keys that sort differently as UTF-8.
const extra = fc.option(fc.record({ ñote: fc.string({ maxLength: 4 }) }), { nil: undefined })

const KINDS: Kind[] = [
  {
    collection: 'app.bsky.graph.block' as Nsid,
    schema: AppBskyGraphBlock.mainSchema,
    valid: fc
      .record({ subject: fc.constantFrom(...DIDS), createdAt, extra })
      .map(({ extra: more, ...value }) => ({ $type: 'app.bsky.graph.block', ...value, ...more })),
    invalid: fc.constantFrom(
      { $type: 'app.bsky.graph.block', subject: 'not a did', createdAt: '2026-01-01T00:00:00.000Z' },
      { $type: 'app.bsky.graph.block', subject: ALICE },
      { $type: 'app.bsky.graph.listitem', subject: ALICE, createdAt: '2026-01-01T00:00:00.000Z' },
    ),
  },
  {
    collection: 'app.bsky.graph.listitem' as Nsid,
    schema: AppBskyGraphListitem.mainSchema,
    valid: fc
      .record({
        subject: fc.constantFrom(...DIDS),
        list: fc.constantFrom(...DIDS).map((did) => `at://${did}/app.bsky.graph.list/3lmodlist`),
        createdAt,
        extra,
      })
      .map(({ extra: more, ...value }) => ({ $type: 'app.bsky.graph.listitem', ...value, ...more })),
    invalid: fc.constantFrom(
      {
        $type: 'app.bsky.graph.listitem',
        subject: ALICE,
        list: 'https://example.com',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      { $type: 'app.bsky.graph.listitem', subject: 7, list: `at://${ALICE}/app.bsky.graph.list/l`, createdAt: 'x' },
    ),
  },
]

/** How Slingshot answers for a record that is not served intact. */
type Absence =
  | { kind: 'record-not-found'; status: number }
  | { kind: 'repo-gone'; error: string; message?: string }
  /** 502, 503, 504 or a dropped connection: the service is down. */
  | { kind: 'outage'; status?: number }
  /** An error response about this request alone, such as Slingshot's 500 for a record it could not fetch. */
  | { kind: 'request-error'; status: number; error: string; message?: string }

/** One way a served record can be wrong. */
type Corruption = 'wrong-cid' | 'missing-cid' | 'other-uri' | 'foreign-uri' | 'bad-schema'

type SlingshotRecord =
  | { kind: 'intact'; value: Record<string, unknown> }
  | { kind: 'corrupt'; corruption: Corruption; value: Record<string, unknown>; bad: Record<string, unknown> }
  | { kind: 'absent'; absence: Absence }

const absenceArb: fc.Arbitrary<Absence> = fc.oneof(
  fc.constantFrom(400, 404).map((status) => ({ kind: 'record-not-found' as const, status })),
  fc.constantFrom(
    { kind: 'repo-gone' as const, error: 'RepoNotFound' },
    { kind: 'repo-gone' as const, error: 'RepoTakendown' },
    { kind: 'repo-gone' as const, error: 'RepoDeactivated' },
    { kind: 'repo-gone' as const, error: 'RepoSuspended' },
    // Slingshot names a missing repository only in the message of a bad request.
    { kind: 'repo-gone' as const, error: 'InvalidRequest', message: `Could not find repo: ${ALICE}` },
    { kind: 'repo-gone' as const, error: 'InvalidRequest', message: 'could not find repo for did' },
  ),
  fc.constantFrom<Absence>(
    { kind: 'outage' },
    { kind: 'outage', status: 502 },
    { kind: 'outage', status: 503 },
    { kind: 'outage', status: 504 },
  ),
  fc.constantFrom<Absence>(
    { kind: 'request-error', status: 500, error: 'ServerError', message: 'failed to fetch record from its PDS' },
    { kind: 'request-error', status: 400, error: 'InvalidRequest', message: 'bad at_uri' },
    { kind: 'request-error', status: 401, error: 'AuthMissing' },
  ),
)

const slingshotRecordArb = (kind: Kind): fc.Arbitrary<SlingshotRecord> =>
  fc.oneof(
    { weight: 3, arbitrary: kind.valid.map((value) => ({ kind: 'intact' as const, value })) },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant('corrupt' as const),
        corruption: fc.constantFrom<Corruption>('wrong-cid', 'missing-cid', 'other-uri', 'foreign-uri', 'bad-schema'),
        value: kind.valid,
        bad: kind.invalid,
      }),
    },
    { weight: 3, arbitrary: absenceArb.map((absence) => ({ kind: 'absent' as const, absence })) },
  )

function absenceResponse(absence: Absence): Response {
  switch (absence.kind) {
    case 'record-not-found':
      return json({ error: 'RecordNotFound', message: 'Could not locate record' }, absence.status)
    case 'repo-gone':
      return json({ error: absence.error, message: absence.message }, 400)
    case 'outage':
      if (absence.status === undefined) throw new TypeError('fetch failed')
      return json({ error: 'BadGateway' }, absence.status)
    case 'request-error':
      return json({ error: absence.error, message: absence.message }, absence.status)
  }
}

/** Slingshot's answer for `uri`, built from the world's record. */
async function slingshotAnswer(uri: string, record: SlingshotRecord): Promise<Response> {
  if (record.kind === 'absent') return absenceResponse(record.absence)
  const { value } = record
  if (record.kind === 'intact') return json({ uri, cid: await cidOf(value), value })
  switch (record.corruption) {
    case 'wrong-cid':
      return json({ uri, cid: await cidOf({ ...value, tampered: true }), value })
    case 'missing-cid':
      return json({ uri, value })
    case 'other-uri':
      return json({ uri: `${uri}x`, cid: await cidOf(value), value })
    case 'foreign-uri':
      return json({ uri: uri.replace(ALICE, BOB), cid: await cidOf(value), value })
    case 'bad-schema':
      return json({ uri, cid: await cidOf(record.bad), value: record.bad })
  }
}

type Expected = { kind: 'value'; value: unknown } | { kind: 'null' } | { kind: 'invalid' } | { kind: 'outage' }
type Observed = Expected | { kind: 'error'; error: string }

/**
 * What `getRecord` promises for a record: its value when intact, null when it or its repository is
 * gone, a failure when it fails a check, and an outage only when the service is down. Other error
 * responses fail the read without being an outage.
 */
function expectedGetRecord(record: SlingshotRecord): Expected | { kind: 'error' } {
  if (record.kind === 'intact') return { kind: 'value', value: record.value }
  if (record.kind === 'corrupt') return { kind: 'invalid' }
  switch (record.absence.kind) {
    case 'record-not-found':
    case 'repo-gone':
      return { kind: 'null' }
    case 'outage':
      return { kind: 'outage' }
    case 'request-error':
      return { kind: 'error' }
  }
}

async function observe(read: () => Promise<unknown>): Promise<Observed> {
  try {
    const value = await read()
    return value === null ? { kind: 'null' } : { kind: 'value', value }
  } catch (error) {
    if (error instanceof ServiceUnavailableError) return { kind: 'outage' }
    return { kind: 'error', error: String(error) }
  }
}

const coverage = new Map<string, number>()
const count = (event: string) => coverage.set(event, (coverage.get(event) ?? 0) + 1)

describe('getRecord and readRecord', () => {
  const worldArb = fc.constantFrom(...KINDS).chain((kind) =>
    fc.record({
      kind: fc.constant(kind),
      records: fc.array(slingshotRecordArb(kind), { minLength: 1, maxLength: 6 }),
    }),
  )

  test('agree with a model of the record each URI names', async () => {
    await fc.assert(
      fc.asyncProperty(worldArb, async ({ kind, records }) => {
        const uris = records.map((_, index) => `at://${ALICE}/${kind.collection}/3lrecord${index}`)
        const byUri = new Map(uris.map((uri, index) => [uri, records[index]!]))
        useNetwork((url) => {
          expect(url.host).toBe('slingshot.aly.town')
          expect(url.pathname).toBe('/xrpc/blue.microcosm.repo.getRecordByUri')
          const uri = url.searchParams.get('at_uri')!
          return slingshotAnswer(uri, byUri.get(uri)!)
        })
        for (const [index, uri] of uris.entries()) {
          const record = records[index]!
          const expected = expectedGetRecord(record)
          count(
            record.kind === 'corrupt' ? record.corruption : record.kind === 'absent' ? record.absence.kind : 'intact',
          )

          const got = await observe(() => getRecord(uri, kind.schema))
          const read = await observe(() => readRecord(uri, kind.schema))
          switch (expected.kind) {
            case 'value':
            case 'null':
            case 'outage':
              expect(got).toEqual(expected)
              expect(read).toEqual(expected)
              break
            case 'invalid':
              // A record that fails its checks is an error to getRecord and missing to readRecord.
              expect(got.kind).toBe('error')
              expect(read).toEqual({ kind: 'null' })
              break
            case 'error':
              expect(got.kind).toBe('error')
              expect(read.kind).toBe('error')
          }
        }
      }),
      { numRuns: RUNS, seed: SEED },
    )
    if (STATS) console.log('getRecord coverage', Object.fromEntries(coverage))
  })

  // Contract (readRecord): "a record that fails its checks reads as missing". A CID that is not even
  // a CID fails the check too, but atcute's output validation rejects the response first and the
  // ClientValidationError escapes readRecord, failing every scan that reads this record.
  test('a record served with a malformed CID reads as missing', async () => {
    const uri = `at://${ALICE}/app.bsky.graph.block/3lblock`
    const value = { $type: 'app.bsky.graph.block', subject: BOB, createdAt: '2026-01-01T00:00:00.000Z' }
    useNetwork(() => json({ uri, cid: 'not-a-cid', value }))
    expect(await readRecord(uri, AppBskyGraphBlock.mainSchema)).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------------
// listRecords

/** Where a listed entry claims to live, relative to the requested repository and collection. */
type Placement = 'own' | 'foreign-repo' | 'look-alike-collection' | 'other-collection' | 'handle-repo'
type Integrity = 'intact' | 'wrong-cid' | 'bad-schema'
type Entry = { placement: Placement; integrity: Integrity; rkey: string; value: Record<string, unknown> }

const PDS = 'https://pds.alice.test'
const REPO = ALICE

function entryUri(entry: Entry, collection: Nsid) {
  switch (entry.placement) {
    case 'own':
      return `at://${REPO}/${collection}/${entry.rkey}`
    case 'foreign-repo':
      return `at://${BOB}/${collection}/${entry.rkey}`
    case 'look-alike-collection':
      return `at://${REPO}/${collection}X/${entry.rkey}`
    case 'other-collection':
      return `at://${REPO}/app.bsky.feed.like/${entry.rkey}`
    case 'handle-repo':
      return `at://alice.test/${collection}/${entry.rkey}`
  }
}

/** Whether `uri` names a record in `repo`'s `collection`, read independently of the implementation's prefix test. */
function namesRecordIn(uri: string, repo: string, collection: string) {
  const parts = uri.split('/')
  return parts.length === 5 && parts[0] === 'at:' && parts[1] === '' && parts[2] === repo && parts[3] === collection
}

type Listing =
  | { kind: 'served'; entries: Entry[]; pageSize: number }
  | { kind: 'gone'; error: string; message?: string }
  | { kind: 'outage'; status?: number }

const entryArb = (kind: Kind): fc.Arbitrary<Entry> =>
  fc
    .record({
      placement: fc.oneof(
        { weight: 4, arbitrary: fc.constant<Placement>('own') },
        {
          weight: 2,
          arbitrary: fc.constantFrom<Placement>(
            'foreign-repo',
            'look-alike-collection',
            'other-collection',
            'handle-repo',
          ),
        },
      ),
      integrity: fc.oneof(
        { weight: 3, arbitrary: fc.constant<Integrity>('intact') },
        { weight: 2, arbitrary: fc.constantFrom<Integrity>('wrong-cid', 'bad-schema') },
      ),
      rkey: fc.constantFrom('3la', '3lb', '3lc', 'self', 'a-b_c.d:e~f'),
      valid: kind.valid,
      invalid: kind.invalid,
    })
    .map(({ placement, integrity, rkey, valid, invalid }) => ({
      placement,
      integrity,
      rkey,
      value: integrity === 'bad-schema' ? invalid : valid,
    }))

const listingArb = (kind: Kind): fc.Arbitrary<Listing> =>
  fc.oneof(
    {
      weight: 6,
      arbitrary: fc.record({
        kind: fc.constant('served' as const),
        entries: fc.array(entryArb(kind), { maxLength: 9 }),
        pageSize: fc.integer({ min: 1, max: 4 }),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.constantFrom<Listing>(
        { kind: 'gone', error: 'RepoNotFound' },
        { kind: 'gone', error: 'RepoTakendown' },
        { kind: 'gone', error: 'RepoDeactivated' },
        { kind: 'gone', error: 'RepoSuspended' },
        { kind: 'gone', error: 'InvalidRequest', message: `Could not find repo: ${REPO}` },
      ),
    },
    {
      weight: 1,
      // Unlike Slingshot, a PDS answering 500 is down.
      arbitrary: fc.constantFrom<Listing>(
        { kind: 'outage' },
        { kind: 'outage', status: 500 },
        { kind: 'outage', status: 502 },
        { kind: 'outage', status: 503 },
      ),
    },
  )

async function servePage(url: URL, kind: Kind, listing: Listing): Promise<Response> {
  expect(url.origin).toBe(PDS)
  expect(url.pathname).toBe('/xrpc/com.atproto.repo.listRecords')
  expect(url.searchParams.get('repo')).toBe(REPO)
  expect(url.searchParams.get('collection')).toBe(kind.collection)
  if (listing.kind === 'gone') return json({ error: listing.error, message: listing.message }, 400)
  if (listing.kind === 'outage') {
    if (listing.status === undefined) throw new TypeError('fetch failed')
    return json({ error: 'BadGateway' }, listing.status)
  }
  const start = Number(url.searchParams.get('cursor') ?? 0)
  const page = listing.entries.slice(start, start + listing.pageSize)
  const records = await Promise.all(
    page.map(async (entry) => ({
      uri: entryUri(entry, kind.collection),
      cid: await cidOf(entry.integrity === 'wrong-cid' ? { ...entry.value, tampered: true } : entry.value),
      value: entry.value,
    })),
  )
  const next = start + listing.pageSize
  return json({ records, cursor: next < listing.entries.length ? String(next) : undefined })
}

describe('listRecords', () => {
  const worldArb = fc
    .constantFrom(...KINDS)
    .chain((kind) => fc.record({ kind: fc.constant(kind), listing: listingArb(kind) }))

  test('keeps exactly the intact records of the requested repository and collection, page by page', async () => {
    await fc.assert(
      fc.asyncProperty(worldArb, async ({ kind, listing }) => {
        useNetwork((url) => servePage(url, kind, listing))
        const read = (cursor?: string) =>
          listRecords({ pds: PDS, did: REPO, collection: kind.collection, schema: kind.schema, cursor })

        if (listing.kind === 'outage') return expect(read()).rejects.toBeInstanceOf(ServiceUnavailableError)
        // A repository that is gone has nothing left to list.
        if (listing.kind === 'gone') return expect(await read()).toEqual({ items: [] })

        const pages: { uri: string; value: unknown }[][] = []
        let cursor: string | undefined
        do {
          const page = await read(cursor)
          pages.push(page.items)
          cursor = page.cursor
        } while (cursor !== undefined && pages.length <= listing.entries.length)

        const expectedPages: { uri: string; value: unknown }[][] = []
        for (let start = 0; start < Math.max(listing.entries.length, 1); start += listing.pageSize) {
          expectedPages.push(
            listing.entries
              .slice(start, start + listing.pageSize)
              .filter((entry) => {
                count(`${entry.placement}/${entry.integrity}`)
                const uri = entryUri(entry, kind.collection)
                return namesRecordIn(uri, REPO, kind.collection) && entry.integrity === 'intact'
              })
              .map((entry) => ({ uri: entryUri(entry, kind.collection), value: entry.value })),
          )
        }
        expect(pages).toEqual(expectedPages)
      }),
      { numRuns: RUNS, seed: SEED },
    )
    if (STATS) console.log('listRecords coverage', Object.fromEntries(coverage))
  })

  // Contract (listRecords): records "not in the requested repository and collection or that fail
  // their CID or schema check" are skipped. One entry whose URI or CID is malformed fails atcute's
  // output validation and throws for the whole page instead, hiding every good record on it.
  test('one malformed entry is skipped, not fatal to the page', async () => {
    const collection = 'app.bsky.graph.block' as Nsid
    const value = { $type: 'app.bsky.graph.block' as const, subject: BOB, createdAt: '2026-01-01T00:00:00.000Z' }
    const good = { uri: `at://${REPO}/${collection}/3lgood`, cid: await cidOf(value), value }
    useNetwork(() => json({ records: [good, { uri: `at://${REPO}/${collection}/3lbad`, cid: 'not-a-cid', value }] }))
    const page = await listRecords({ pds: PDS, did: REPO, collection, schema: AppBskyGraphBlock.mainSchema })
    expect(page.items).toEqual([{ uri: good.uri, value }])
  })
})
