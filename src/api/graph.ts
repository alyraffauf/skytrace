import {
  AppBskyGraphBlock,
  AppBskyGraphList,
  AppBskyGraphListitem,
  AppBskyGraphStarterpack,
  AppBskyGraphVerification,
} from '@atcute/bluesky'
import type { BaseSchema } from '@atcute/lexicons/validations'
import { ok } from '@atcute/client'
import type { Did } from '@atcute/lexicons'
import { parseCanonicalResourceUri } from '@atcute/lexicons/syntax'
import { BlueMicrocosmLinksGetBacklinks, BlueMicrocosmLinksGetBacklinksCount } from '@atcute/microcosm'
import { LIST_KINDS } from '../lib/lists'
import { constellation, skipUnlessOutage, type Page } from './clients'
import { listRecords, readRecord } from './records'

/** Constellation link sources: a collection and the record field that points at the subject. */
export const LinkSource = {
  block: 'app.bsky.graph.block:subject',
  listBlock: 'app.bsky.graph.listblock:subject',
  listItemOfList: 'app.bsky.graph.listitem:list',
  listItemOfAccount: 'app.bsky.graph.listitem:subject',
  verification: 'app.bsky.graph.verification:subject',
} as const
type LinkSource = (typeof LinkSource)[keyof typeof LinkSource]

export type Backlink = { did: Did; uri: string }
type BacklinkPage = Page<Backlink> & { total: number }

type BacklinkQuery = { subject: string; source: LinkSource; fromRepos?: Did[]; cursor?: string; limit?: number }

export async function getBacklinks(query: BacklinkQuery): Promise<BacklinkPage> {
  const data = await ok(
    constellation.call(BlueMicrocosmLinksGetBacklinks, {
      params: {
        subject: query.subject as `${string}:${string}`,
        source: query.source,
        did: query.fromRepos,
        limit: query.limit ?? 50,
        cursor: query.cursor,
      },
    }),
  )
  const items = data.records.map((record) => ({
    did: record.did,
    uri: `at://${record.did}/${record.collection}/${record.rkey}`,
  }))
  return { items, total: data.total, cursor: data.cursor ?? undefined }
}

/**
 * Records that link to `query.subject`, fetched and checked. Constellation's index can trail a
 * rewritten record, so a record whose `field` no longer names the subject is left out, as is one
 * that is gone, fails its checks, or cannot be read. With `strict`, a record that cannot be read
 * fails the call instead.
 */
async function getLinkingRecords<S extends BaseSchema>(
  query: BacklinkQuery,
  schema: S,
  { field = 'subject', strict = false } = {},
) {
  const page = await getBacklinks(query)
  // In a scan, one record that cannot be read is left out like a missing one; an outage fails the page.
  const read = (uri: string) => (strict ? readRecord(uri, schema) : readRecord(uri, schema).catch(skipUnlessOutage))
  const records = await Promise.all(page.items.map((link) => read(link.uri)))
  const items = page.items.flatMap((link, index) => {
    const record = records[index]
    return (record as Record<string, unknown> | null)?.[field] === query.subject ? [{ ...link, record: record! }] : []
  })
  return { items, cursor: page.cursor }
}

/**
 * Whether `blocker` blocks `subject`, confirmed by fetching and checking the block record itself.
 * Profile visibility depends on it, so a block record that cannot be read fails the check rather
 * than counting as no block.
 */
export async function blocks(blocker: Did, subject: Did): Promise<boolean> {
  const query = { subject, source: LinkSource.block, fromRepos: [blocker], limit: 10 }
  return (await getLinkingRecords(query, AppBskyGraphBlock.mainSchema, { strict: true })).items.length > 0
}

/** Accounts that block `did`, each with its block record. */
export const getBlockers = (did: Did, cursor?: string): Promise<Page<Backlink>> =>
  getLinkingRecords({ subject: did, source: LinkSource.block, cursor }, AppBskyGraphBlock.mainSchema)

export async function countBacklinks(subject: string, source: LinkSource): Promise<number> {
  const data = await ok(
    constellation.call(BlueMicrocosmLinksGetBacklinksCount, {
      params: { subject: subject as `${string}:${string}`, source },
    }),
  )
  return data.total
}

const repoOf = (uri: string) => parseCanonicalResourceUri(uri).repo

/** A verification of `did`: the issuing account (`did` of the link), its record, and the record's URI. */
export type Verification = Backlink & { record: AppBskyGraphVerification.Main }

export const getVerifications = (did: Did, cursor?: string): Promise<Page<Verification>> =>
  getLinkingRecords({ subject: did, source: LinkSource.verification, cursor }, AppBskyGraphVerification.mainSchema)

/**
 * Accounts on a list, each with the list item that names it. Only list items stored in the list
 * owner's repository count, and the member is read from the list item itself.
 */
export async function getListMembers(listUri: string, cursor?: string): Promise<Page<Backlink>> {
  const query = { subject: listUri, source: LinkSource.listItemOfList, fromRepos: [repoOf(listUri)], cursor }
  const page = await getLinkingRecords(query, AppBskyGraphListitem.mainSchema, { field: 'list' })
  return { items: page.items.map(({ uri, record }) => ({ did: record.subject, uri })), cursor: page.cursor }
}

export async function countListMembers(listUri: string): Promise<number> {
  const page = await getBacklinks({
    subject: listUri,
    source: LinkSource.listItemOfList,
    fromRepos: [repoOf(listUri)],
    limit: 1,
  })
  return page.total
}

/** What a list entry naming an account puts it on. Subscribers are counted for moderation lists only. */
export type Listing = { listUri: string; purpose: string; subscribers?: number }

/**
 * Resolves one list entry naming the account: the list it names, that list's purpose, and its
 * blocking subscribers if it is a moderation list and the count can be read. Null when the entry is
 * gone, names someone else, or lives outside the repository of the list it names.
 */
export async function getListing(link: Backlink, did: Did): Promise<Listing | null> {
  const item = await readRecord(link.uri, AppBskyGraphListitem.mainSchema)
  if (item?.subject !== did || !isInRepo(item.list, link.did)) return null
  const list = await readRecord(item.list, AppBskyGraphList.mainSchema)
  if (!list) return null
  // The count is a detail: when it cannot be read, the list still shows, with its count unknown.
  const subscribers =
    list.purpose === LIST_KINDS.moderation.purpose
      ? ((await countBacklinks(item.list, LinkSource.listBlock).catch(skipUnlessOutage)) ?? undefined)
      : undefined
  return { listUri: item.list, purpose: list.purpose, subscribers }
}

function isInRepo(uri: string, repo: Did) {
  try {
    return parseCanonicalResourceUri(uri).repo === repo
  } catch {
    return false
  }
}

type PublishedList = { uri: string; createdAt: string }

/** One page of the lists of one purpose, or the starter packs, an account published, read from its PDS. */
export async function getPublishedLists(
  repo: { pds: string; did: Did },
  kind: { starterPacks: true } | { purpose: string },
  cursor?: string,
): Promise<Page<PublishedList>> {
  if ('starterPacks' in kind) {
    const page = await listRecords({
      ...repo,
      collection: 'app.bsky.graph.starterpack',
      schema: AppBskyGraphStarterpack.mainSchema,
      cursor,
    })
    return {
      items: page.items.map((pack) => ({ uri: pack.uri, createdAt: pack.value.createdAt })),
      cursor: page.cursor,
    }
  }
  const page = await listRecords({
    ...repo,
    collection: 'app.bsky.graph.list',
    schema: AppBskyGraphList.mainSchema,
    cursor,
  })
  const items = page.items
    .filter((list) => list.value.purpose === kind.purpose)
    .map((list) => ({ uri: list.uri, createdAt: list.value.createdAt }))
  return { items, cursor: page.cursor }
}
