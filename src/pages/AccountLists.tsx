import { useQueryClient } from '@tanstack/solid-query'
import { Show } from 'solid-js'
import { getBacklinks, getPublishedLists, LinkSource, type Backlink, type Listing } from '../api/graph'
import type { Account } from '../api/identity'
import { config } from '../config'
import type { ListType } from '../../runtime-config'
import { formatCount, formatDate, plural } from '../lib/format'
import { LIST_KINDS } from '../lib/lists'
import { skipUnlessOutage, type Page } from '../api/clients'
import { listingQuery, pagedQuery, useInfiniteQuery } from '../queries'
import { Paged } from '../ui/Paged'
import { ListLink, Row, StarterPackLink } from '../ui/rows'

/** The subscriber threshold for moderation lists on Listed on, or 0 for other kinds and when none is set. */
const thresholdFor = (type: ListType) => (type === 'moderation' ? config.modlistThreshold : 0)

function isKind(listing: Listing | null, type: ListType) {
  return listing?.purpose === LIST_KINDS[type].purpose && (listing.subscribers ?? 0) >= thresholdFor(type)
}

/** List entries checked per batch: small enough that results arrive steadily. */
const LISTING_BATCH = 25

type Membership = { link: Backlink; listing: Listing }
type MembershipPage = Page<Membership> & { scanned: number; total: number }

/**
 * Lists of one kind that the account is on. Nothing indexes lists by kind or subscribers, so list
 * entries naming the account are checked newest first, a batch at a time: each entry and its list
 * are fetched and CID-checked, and only verified lists of this kind are shown. The Listed on tabs
 * of every kind share these per-entry checks through the query cache.
 */
export function Memberships(props: { account: Account; type: ListType }) {
  const queryClient = useQueryClient()
  const did = () => props.account.did
  const threshold = () => thresholdFor(props.type)
  const query = useInfiniteQuery(() =>
    pagedQuery(
      ['memberships', did(), props.type, threshold()],
      async (cursor): Promise<MembershipPage> => {
        const page = await getBacklinks({
          subject: did(),
          source: LinkSource.listItemOfAccount,
          cursor,
          limit: LISTING_BATCH,
        })
        const listings = await Promise.all(
          page.items.map((link) => queryClient.fetchQuery(listingQuery(link, did())).catch(skipUnlessOutage)),
        )
        const items = page.items.flatMap((link, index) => {
          const listing = listings[index]!
          return isKind(listing, props.type) ? [{ link, listing }] : []
        })
        return { items, cursor: page.cursor, scanned: page.items.length, total: page.total }
      },
      (membership) => membership.listing.listUri,
    ),
  )
  const progress = (pages: MembershipPage[]) => {
    const total = pages[0]?.total ?? 0
    if (total === 0) return undefined
    const checked = pages.reduce((sum, page) => sum + page.scanned, 0)
    return query.hasNextPage
      ? `Checked ${formatCount(checked)} of ${formatCount(total)} lists this account is on.`
      : `Checked all ${formatCount(total)} lists this account is on.`
  }
  const atLeast = () => `with at least ${plural(threshold(), 'subscriber')}`
  return (
    <>
      <Show when={threshold() > 0}>
        <p class="mb-4 border-b border-line pb-4 text-muted">Moderation lists {atLeast()}.</p>
      </Show>
      <Paged
        query={query}
        empty={`Not on any ${LIST_KINDS[props.type].title.toLowerCase()}${threshold() > 0 ? ` ${atLeast()}` : ''}.`}
        progress={progress}
      >
        {(membership) => (
          <Row
            meta={membership.listing.subscribers !== undefined && plural(membership.listing.subscribers, 'subscriber')}
            subject={membership.link.uri}
            centered
          >
            <ListLink uri={membership.listing.listUri} />
          </Row>
        )}
      </Paged>
    </>
  )
}

/** Lists of one kind, or starter packs, that the account published. */
export function Published(props: { account: Account; type: ListType }) {
  const query = useInfiniteQuery(() =>
    pagedQuery(['published', props.account.did, props.type], (cursor) =>
      getPublishedLists(
        { pds: props.account.pds, did: props.account.did },
        props.type === 'starter-pack' ? { starterPacks: true } : { purpose: LIST_KINDS[props.type].purpose },
        cursor,
      ),
    ),
  )
  return (
    <Paged query={query} empty={`No ${LIST_KINDS[props.type].title.toLowerCase()}.`}>
      {(item) => (
        <Row subject={item.uri} meta={formatDate(item.createdAt)}>
          {props.type === 'starter-pack' ? (
            <StarterPackLink uri={item.uri} showOwner={false} />
          ) : (
            <ListLink uri={item.uri} showOwner={false} />
          )}
        </Row>
      )}
    </Paged>
  )
}
