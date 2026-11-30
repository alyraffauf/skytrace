import { AppBskyGraphList } from '@atcute/bluesky'
import type { Did } from '@atcute/lexicons'
import { useQueryClient } from '@tanstack/solid-query'
import { Show } from 'solid-js'
import { countBacklinks, countListMembers, LinkSource } from '../api/graph'
import { formatCount, formatDate } from '../lib/format'
import { LIST_KINDS, listKindOf } from '../lib/lists'
import { blobCid, cdnImageUrl } from '../lib/subject'
import { listMembersQuery, recordQuery, useInfiniteQuery, useQuery } from '../queries'
import { TabbedPage, EntityHeader, Fact, Facts, HeaderGlyph } from '../ui/TabbedPage'
import { LabelHistory } from '../ui/LabelHistory'
import { OpenWithButton } from '../ui/OpenWith'
import { FacetedText } from '../ui/RichText'
import { Loaded, Paged, useSettledCount } from '../ui/Paged'
import { AccountName, AccountRow, Avatar, Badge } from '../ui/rows'
import { usePageTitle } from '../ui/pageTitle'

export function ListPage(props: { did: Did; rkey: string; section?: string }) {
  const queryClient = useQueryClient()
  const uri = () => `at://${props.did}/app.bsky.graph.list/${props.rkey}`
  const list = useQuery(() => recordQuery(uri(), AppBskyGraphList.mainSchema))
  usePageTitle(() => list.data?.name)
  const memberCount = useQuery(() => ({
    queryKey: ['count', 'members', uri()],
    queryFn: () => countListMembers(uri()),
  }))
  const isModerationList = () => list.data?.purpose === LIST_KINDS.moderation.purpose
  const memberTotal = useSettledCount(
    () => listMembersQuery(queryClient, uri()),
    () => memberCount.data,
  )
  const subscriberCount = useQuery(() => ({
    queryKey: ['count', 'list-blocks', uri()],
    queryFn: () => countBacklinks(uri(), LinkSource.listBlock),
    enabled: isModerationList(),
  }))

  return (
    <Loaded query={list}>
      {(maybeRecord) => (
        <Show when={maybeRecord()} fallback={<p class="text-muted">This list does not exist or was deleted.</p>}>
          {(record) => (
            <TabbedPage
              section={props.section}
              header={
                <EntityHeader
                  banner={record().avatar && cdnImageUrl('avatar', props.did, blobCid(record().avatar!))}
                  glowOnly
                  avatar={
                    <Show when={record().avatar} fallback={<ListGlyph />}>
                      {(avatar) => (
                        <Avatar
                          did={props.did}
                          cid={blobCid(avatar())}
                          name={record().name}
                          size="large"
                          shape="square"
                        />
                      )}
                    </Show>
                  }
                  title={record().name}
                  details={
                    <>
                      <Badge>{listKindOf(record().purpose)?.name ?? 'List'}</Badge>
                      <span class="inline-flex min-w-0 items-center gap-2">
                        by <AccountName did={props.did} />
                      </span>
                    </>
                  }
                  body={
                    <Show when={record().description}>
                      {(description) => (
                        <p>
                          <FacetedText text={description()} facets={record().descriptionFacets} />
                        </p>
                      )}
                    </Show>
                  }
                  action={<OpenWithButton subject={uri()} />}
                />
              }
              groups={[
                {
                  sections: [
                    {
                      id: 'members',
                      title: 'Members',
                      count: memberTotal,
                      render: () => <Members uri={uri()} />,
                    },
                    { id: 'labels', title: 'Labels', render: () => <LabelHistory subject={uri()} /> },
                    {
                      id: 'info',
                      title: 'Info',
                      render: () => (
                        <Facts>
                          <Show when={isModerationList()}>
                            <Fact term="Subscribers">
                              {subscriberCount.data === undefined ? '…' : formatCount(subscriberCount.data)}
                            </Fact>
                          </Show>
                          <Fact term="Created">{formatDate(record().createdAt)}</Fact>
                        </Facts>
                      ),
                    },
                  ],
                },
              ]}
            />
          )}
        </Show>
      )}
    </Loaded>
  )
}

function Members(props: { uri: string }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() => listMembersQuery(queryClient, props.uri))
  return (
    <Paged query={query} empty="This list is empty.">
      {(entry) => <AccountRow did={entry.did} record={entry.uri} />}
    </Paged>
  )
}

/** Stands in for a list with no avatar of its own, so the header never shows a bare initial. */
function ListGlyph() {
  return (
    <HeaderGlyph>
      <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" stroke-linecap="round" />
    </HeaderGlyph>
  )
}
