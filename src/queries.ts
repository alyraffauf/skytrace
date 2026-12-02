import {
  AppBskyActorProfile,
  AppBskyFeedPost,
  AppBskyGraphBlock,
  AppBskyGraphList,
  AppBskyGraphListitem,
  AppBskyGraphStarterpack,
  AppBskyGraphVerification,
  AppBskyLabelerService,
} from '@atcute/bluesky'
import { isDid, parseCanonicalResourceUri } from '@atcute/lexicons/syntax'
import type { Did } from '@atcute/lexicons'
import type { BaseSchema } from '@atcute/lexicons/validations'
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery as useSuspendingInfiniteQuery,
  useQuery as useSuspendingQuery,
  type QueryClient,
} from '@tanstack/solid-query'
import { runWithOwner } from 'solid-js'
import { skipUnlessOutage, type Page } from './api/clients'
import { blocks, getBlockers, getListing, getListMembers, getVerifications, type Backlink } from './api/graph'
import { config } from './config'
import { getAccount, type Account } from './api/identity'
import { getSubjectEvents } from './api/labels'
import { getRecord } from './api/records'

/**
 * Solid Query's `data` is a resource read, which suspends the nearest Suspense boundary while the
 * query loads, and again on each later update of a query once read. Suspending takes the whole
 * page out of the document and puts it back, which blanks it and drops focus from any input. These
 * hooks read `data` outside every boundary, so every component shows its own loading state
 * instead. Import them, not Solid Query's.
 */
const withoutSuspense = <Q extends { dataUpdatedAt: number }>(query: Q): Q =>
  new Proxy(query, {
    get: (target, key, receiver) => {
      if (key !== 'data') return Reflect.get(target, key, receiver)
      // New data always brings a new `dataUpdatedAt`, so tracking it keeps the untracked read current.
      void target.dataUpdatedAt
      return runWithOwner(null, () => Reflect.get(target, key, receiver))
    },
  })

export const useQuery = ((...args: Parameters<typeof useSuspendingQuery>) =>
  withoutSuspense(useSuspendingQuery(...args))) as typeof useSuspendingQuery

export const useInfiniteQuery = ((...args: Parameters<typeof useSuspendingInfiniteQuery>) =>
  withoutSuspense(useSuspendingInfiniteQuery(...args))) as typeof useSuspendingInfiniteQuery

/**
 * Whether this instance keeps an account's posts out of view: the instance respects the request not
 * to be shown to logged-out viewers, and the account makes it or its profile could not be read to tell.
 */
export const hidesPosts = (account: Account) => config.respectNoUnauthenticated && account.noUnauthenticated !== false

export type ProfileVisibility = 'visible' | 'hidden' | 'opted-out' | 'blocked'

/**
 * Whether this instance shows an account's profile. The operator can hide accounts outright; with a
 * block target set, an account that blocks it has opted out, and one it blocks is blocked. Hiding
 * wins over blocking, which wins over opting out.
 */
export const profileVisibilityQuery = (did: Did) =>
  queryOptions({
    queryKey: ['profile-visibility', did],
    queryFn: async (): Promise<ProfileVisibility> => {
      if (config.hiddenDids.includes(did)) return 'hidden'
      const target = config.blockTargetDid as Did | undefined
      if (!target || target === did) return 'visible'
      const [blocked, optedOut] = await Promise.all([blocks(target, did), blocks(did, target)])
      if (blocked) return 'blocked'
      return optedOut ? 'opted-out' : 'visible'
    },
  })

/** Accounts and records change rarely, but a deletion or a new self-label should show within minutes. */
const RECORD_STALE_MS = 5 * 60_000

export const accountQuery = (actor: string) =>
  queryOptions({ queryKey: ['account', actor], queryFn: () => getAccount(actor), staleTime: RECORD_STALE_MS })

/** A record URI always names the same collection, so the URI alone keys the cache. */
export const recordQuery = <S extends BaseSchema>(uri: string, schema: S) =>
  queryOptions({ queryKey: ['record', uri], queryFn: () => getRecord(uri, schema), staleTime: RECORD_STALE_MS })

/** An account's labeler declaration, or null when the account is not a labeler. */
export const labelerQuery = (did: string) =>
  recordQuery(`at://${did}/app.bsky.labeler.service/self`, AppBskyLabelerService.mainSchema)

/** A list entry's list, keyed by the entry and the account it must name, so every list tab shares one check per entry. */
export const listingQuery = (link: Backlink, did: Did) =>
  queryOptions({
    queryKey: ['listing', link.uri, did],
    queryFn: () => getListing(link, did),
    staleTime: RECORD_STALE_MS,
  })

export const subjectEventsQuery = (subject: string) =>
  queryOptions({ queryKey: ['subject-events', subject], queryFn: () => getSubjectEvents(subject) })

type ItemKey<P extends Page<unknown>> = (item: P['items'][number]) => string

/**
 * A cursor-paginated query. With `uniqueBy`, an item whose key an earlier item already had is left
 * out, across pages: repositories can hold two records for one relationship, such as an account
 * added to the same list twice, and that is still one row.
 */
export const pagedQuery = <P extends Page<unknown>>(
  queryKey: unknown[],
  fetchPage: (cursor?: string) => Promise<P>,
  uniqueBy?: ItemKey<P>,
) =>
  infiniteQueryOptions({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.cursor || undefined,
    select: (data) => (uniqueBy ? { ...data, pages: uniqueAcrossPages(data.pages, uniqueBy) } : data),
  })

function uniqueAcrossPages<P extends Page<unknown>>(pages: P[], keyOf: ItemKey<P>): P[] {
  const seen = new Set<string>()
  return pages.map((page) => ({
    ...page,
    items: page.items.filter((item) => {
      const key = keyOf(item)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }),
  }))
}

/** Record kinds SkyTrace shows, with the schema each is checked against. */
const recordSchemas: Record<string, BaseSchema> = {
  'app.bsky.actor.profile': AppBskyActorProfile.mainSchema,
  'app.bsky.feed.post': AppBskyFeedPost.mainSchema,
  'app.bsky.graph.block': AppBskyGraphBlock.mainSchema,
  'app.bsky.graph.list': AppBskyGraphList.mainSchema,
  'app.bsky.graph.listitem': AppBskyGraphListitem.mainSchema,
  'app.bsky.graph.starterpack': AppBskyGraphStarterpack.mainSchema,
  'app.bsky.graph.verification': AppBskyGraphVerification.mainSchema,
}

/**
 * Whether a record or account still stands. A record must load and match its CID and schema; an
 * account must resolve and not be deleted. A service outage fails the page so it can be retried;
 * any other failure counts as gone. Both checks fill the same cache the rows read from, so showing
 * what passes costs nothing more.
 */
async function stillExists(queryClient: QueryClient, ref: string): Promise<boolean> {
  try {
    if (isDid(ref)) return (await queryClient.fetchQuery(accountQuery(ref))).status !== 'deleted'
    const { repo, collection } = parseCanonicalResourceUri(ref)
    const schema = recordSchemas[collection]
    if (schema && (await queryClient.fetchQuery(recordQuery(ref, schema))) === null) return false
    return collection !== 'app.bsky.feed.post' || !hidesPosts(await queryClient.fetchQuery(accountQuery(repo)))
  } catch (error) {
    return skipUnlessOutage(error) ?? false
  }
}

/**
 * A paged query that keeps only the items whose records and accounts (`refsOf`) still exist and
 * check out. Each page is checked as a whole before it shows, so nothing deleted or unverifiable
 * appears, and nothing appears only to disappear.
 */
export const verifiedPagedQuery = <P extends Page<unknown>>(
  queryClient: QueryClient,
  queryKey: unknown[],
  fetchPage: (cursor?: string) => Promise<P>,
  refsOf: (item: P['items'][number]) => string[],
  uniqueBy?: ItemKey<P>,
) =>
  pagedQuery(
    queryKey,
    async (cursor): Promise<P> => {
      const page = await fetchPage(cursor)
      const keep = await Promise.all(
        page.items.map(async (item) =>
          (await Promise.all(refsOf(item).map((ref) => stillExists(queryClient, ref)))).every(Boolean),
        ),
      )
      return { ...page, items: page.items.filter((_, index) => keep[index]) }
    },
    uniqueBy,
  )

/** Accounts that verified `did`. */
export const verificationsQuery = (queryClient: QueryClient, did: Did) =>
  verifiedPagedQuery(
    queryClient,
    ['verified-by', did],
    (cursor) => getVerifications(did, cursor),
    (link) => [link.did],
    (link) => link.did,
  )

/** Accounts that block `did`. */
export const blockersQuery = (queryClient: QueryClient, did: Did) =>
  verifiedPagedQuery(
    queryClient,
    ['blocked-by', did],
    (cursor) => getBlockers(did, cursor),
    (link) => [link.did],
    (link) => link.did,
  )

/** Accounts on a list. */
export const listMembersQuery = (queryClient: QueryClient, uri: string) =>
  verifiedPagedQuery(
    queryClient,
    ['list-members', uri],
    (cursor) => getListMembers(uri, cursor),
    (entry) => [entry.did],
    (entry) => entry.did,
  )
