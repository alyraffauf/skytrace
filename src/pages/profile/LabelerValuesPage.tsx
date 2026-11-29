import { useQuery } from '@tanstack/react-query'
import { useOutletContext } from 'react-router-dom'
import { LabelValue } from '../../components/labels/LabelValue'
import { PagedQueryView } from '../../components/pagination/PagedQuery'
import { compactRowClassName, RecordList } from '../../components/records/RecordList'
import { EmptyState } from '../../components/ui/States'
import { usePagedRecords } from '../../hooks/usePagedRecords'
import { usePreferredLanguages } from '../../hooks/usePreferredLanguages'
import type { ProfileOutletContext } from '../../layouts/profileContext'
import { dedupeBy } from '../../lib/collections'
import { formatDateTime } from '../../lib/dates'
import { labelDisplayName } from '../../lib/labels/names'

export function LabelerValuesPage() {
  const { profile, service } = useOutletContext<ProfileOutletContext>()
  const { did } = profile.identity
  const index = service.labelview!
  const definitions = useQuery(service.labelers.definitionsQueryOptions(did))
  const languages = usePreferredLanguages()
  const query = usePagedRecords(['labelerValues', index.origin, did], (cursor: string | undefined, signal) =>
    index.labelerValues(did, cursor, signal),
  )
  const values = dedupeBy(query.data?.pages.flatMap((page) => page.items) ?? [], (item) => item.value)
  return (
    <PagedQueryView
      query={query}
      resourceLabel="label catalog"
      paginationClassName={values.length ? undefined : 'py-3'}
    >
      {values.length === 0 && !query.hasNextPage ? (
        <EmptyState title="No indexed labels found" />
      ) : (
        <RecordList>
          {values.map(({ value, appliedCount, negatedCount, latestActivityAt }) => (
            <div key={value} className={compactRowClassName}>
              <LabelValue
                issuer={did}
                value={value}
                displayName={labelDisplayName(value, definitions.data, languages)}
                className="wrap-anywhere text-sm font-semibold"
              />
              <div className="flex flex-wrap gap-x-3 text-xs text-zinc-500 dark:text-zinc-400">
                {appliedCount !== undefined && <span>{appliedCount.toLocaleString()} indexed applications</span>}
                {negatedCount !== undefined && <span>{negatedCount.toLocaleString()} indexed removals</span>}
                <span>
                  Latest activity <time dateTime={latestActivityAt}>{formatDateTime(latestActivityAt)}</time>
                </span>
              </div>
            </div>
          ))}
        </RecordList>
      )}
    </PagedQueryView>
  )
}
