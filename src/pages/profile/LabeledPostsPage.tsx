import type { LabelviewClient } from '../../data/api/labelview'
import { useOutletContext } from 'react-router-dom'
import { LabeledPostRow } from '../../components/labels/LabeledPostRow'
import { useLabelDisplayNames } from '../../hooks/useLabelDisplayNames'
import { RecordList } from '../../components/records/RecordList'
import { EmptyState } from '../../components/ui/States'
import { PagedQueryView } from '../../components/pagination/PagedQuery'
import { shouldHideProfilePosts } from '../../config/privacy'
import { queryKeys } from '../../data/queryKeys'
import { mergeLabeledPosts } from '../../lib/posts/labeledPosts'
import { usePagedRecords } from '../../hooks/usePagedRecords'
import type { LabeledPost } from '../../types'
import type { ProfileOutletContext } from '../../layouts/profileContext'
import { UnavailablePostsNotice } from '../../components/profile/UnavailablePostsNotice'

export function LabeledPostsPage() {
  const { profile, service } = useOutletContext<ProfileOutletContext>()
  if (shouldHideProfilePosts(profile)) return <UnavailablePostsNotice />
  return service.labelview ? <LabeledPostsQuery index={service.labelview} /> : null
}

function LabeledPostsQuery({ index }: { index: LabelviewClient }) {
  const { profile, service } = useOutletContext<ProfileOutletContext>()
  const key = queryKeys.labeledPosts(profile.identity.did)
  const query = usePagedRecords<LabeledPost>([...key, index.origin], (cursor, signal) =>
    service.labeledPosts.indexedPage(index, profile.identity, cursor, signal),
  )
  const loaded = query.data?.pages.flatMap((page) => page.items) ?? []
  const items = mergeLabeledPosts(loaded)
  const isSearching = items.length === 0 && query.hasNextPage
  const showEmptyState = items.length === 0 && !query.hasNextPage
  return (
    <PagedQueryView
      query={query}
      resourceLabel="labeled posts"
      loadingCount={4}
      paginationClassName={isSearching ? 'py-3' : undefined}
    >
      {items.length > 0 && (
        <RecordList>
          <ResolvedLabeledPostRows items={items} service={service} />
        </RecordList>
      )}
      {showEmptyState && <EmptyState title="No indexed labeled posts found" />}
    </PagedQueryView>
  )
}

function ResolvedLabeledPostRows({
  items,
  service,
}: {
  items: LabeledPost[]
  service: ProfileOutletContext['service']
}) {
  const labels = items.flatMap((item) => item.labels)
  const displayNames = useLabelDisplayNames(labels, service)
  return items.map((item) => (
    <LabeledPostRow key={item.post.uri} item={item} displayNames={displayNames} service={service} />
  ))
}
