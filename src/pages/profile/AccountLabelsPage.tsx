import { useOutletContext } from 'react-router-dom'
import { PagedQueryView } from '../../components/pagination/PagedQuery'
import { LabelRow } from '../../components/labels/LabelRow'
import { groupLabelHistory, type LabelHistoryEvent } from '../../lib/labels/history'
import { useLabelDisplayNames } from '../../hooks/useLabelDisplayNames'
import { RecordList } from '../../components/records/RecordList'
import { SourceIssues } from '../../components/labels/SourceIssues'
import { EmptyState } from '../../components/ui/States'
import { useAccountLabels } from './useAccountLabels'
import type { UnavailableItem } from '../../types'
import type { ProfileOutletContext } from '../../layouts/profileContext'

export function AccountLabelsPage() {
  const { profile, service } = useOutletContext<ProfileOutletContext>()
  const query = useAccountLabels(profile.identity.did, service)
  const entriesById = new Map((query.data?.pages.flatMap((page) => page.items) ?? []).map((entry) => [entry.id, entry]))
  const items = groupLabelHistory(Array.from(entriesById.values()), service.labelview ? 'newest-first' : 'unsorted')
  const issues = query.data?.pages.at(-1)?.issues ?? []
  const hasMore = query.hasNextPage && issues.length === 0
  return (
    <PagedQueryView query={query} resourceLabel="account labels" hasMore={hasMore}>
      {items.length > 0 ? (
        <RecordList>
          <ResolvedLabelRows items={items} service={service} />
        </RecordList>
      ) : (
        !query.hasNextPage &&
        issues.length === 0 && (
          <EmptyState title={service.labelview ? 'No indexed account labels found' : 'No account labels found'} />
        )
      )}
      {issues.length > 0 && <SourceIssues issues={issues} retry={() => void query.fetchNextPage()} />}
    </PagedQueryView>
  )
}

function ResolvedLabelRows({
  items,
  service,
}: {
  items: Array<LabelHistoryEvent | UnavailableItem>
  service: ProfileOutletContext['service']
}) {
  const labels = items.filter((item): item is LabelHistoryEvent => item.kind === 'labelEvent')
  const displayNames = useLabelDisplayNames(labels, service)
  return items.map((item) => (
    <LabelRow
      key={item.id}
      label={item}
      displayName={item.kind === 'labelEvent' ? displayNames.get(item.id) : undefined}
    />
  ))
}
