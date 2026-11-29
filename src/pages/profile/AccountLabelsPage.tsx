import type { LabelviewClient } from '../../data/api/labelview'
import type { Did } from '@atcute/lexicons/syntax'
import type { LabelEvent } from '../../types'
import { usePagedRecords } from '../../hooks/usePagedRecords'
import { queryKeys } from '../../data/queryKeys'
import { useOutletContext } from 'react-router-dom'
import { PagedQueryView } from '../../components/pagination/PagedQuery'
import { LabelRow } from '../../components/labels/LabelRow'
import { groupLabelHistory, type LabelHistoryEvent } from '../../lib/labels/history'
import { useLabelDisplayNames } from '../../hooks/useLabelDisplayNames'
import { RecordList } from '../../components/records/RecordList'
import { EmptyState } from '../../components/ui/States'
import type { UnavailableItem } from '../../types'
import type { ProfileOutletContext } from '../../layouts/profileContext'

export function AccountLabelsPage() {
  const { profile, service } = useOutletContext<ProfileOutletContext>()
  return service.labelview ? (
    <AccountLabels index={service.labelview} did={profile.identity.did} service={service} />
  ) : null
}

function AccountLabels({
  index,
  did,
  service,
}: {
  index: LabelviewClient
  did: Did
  service: ProfileOutletContext['service']
}) {
  const query = usePagedRecords<LabelEvent | UnavailableItem>(
    [...queryKeys.profileTab(did, 'labels'), index.origin],
    (cursor, signal) => index.subjectEvents(did, cursor, signal),
  )
  const entriesById = new Map((query.data?.pages.flatMap((page) => page.items) ?? []).map((entry) => [entry.id, entry]))
  const items = groupLabelHistory(Array.from(entriesById.values()), 'newest-first')
  return (
    <PagedQueryView query={query} resourceLabel="account labels">
      {items.length > 0 ? (
        <RecordList>
          <ResolvedLabelRows items={items} service={service} />
        </RecordList>
      ) : (
        !query.hasNextPage && <EmptyState title="No indexed account labels found" />
      )}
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
