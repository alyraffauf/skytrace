import { ActorAvatar, ActorHandle, ActorIdentityText } from '../../components/actors/ActorIdentity'
import { LabelActivitySubject } from '../../components/labels/LabelActivitySubject'
import { useOutletContext } from 'react-router-dom'
import { PagedQueryView } from '../../components/pagination/PagedQuery'
import { usePagedRecords } from '../../hooks/usePagedRecords'
import { EmptyState } from '../../components/ui/States'
import { dedupeBy } from '../../lib/collections'
import { RecordList, UnavailableRow } from '../../components/records/RecordList'
import { useLabelDisplayNames } from '../../hooks/useLabelDisplayNames'
import { LabelDetails, LabelDetail } from '../../components/labels/LabelDetails'
import { activityTarget } from '../../lib/labels/activityTarget'
import { queryKeys } from '../../data/queryKeys'
import type { ProfileOutletContext } from '../../layouts/profileContext'
import { useLabelState } from '../../hooks/useLabelState'
import type { LabelEvent } from '../../types'
import { formatDateTime } from '../../lib/dates'

export function LabelingActivityPage() {
  const { profile, service } = useOutletContext<ProfileOutletContext>()
  const { did } = profile.identity
  const index = service.labelview!
  const query = usePagedRecords(
    [...queryKeys.profileTab(did, 'labeling-activity'), index.origin],
    (cursor: string | undefined, signal) => index.activity(did, cursor, signal),
  )
  const items = dedupeBy(query.data?.pages.flatMap((page) => page.items) ?? [], (item) => item.id)
  const visible = items.flatMap((item) => {
    const target = item.kind === 'labelEvent' ? activityTarget(item.subject) : undefined
    return item.kind === 'unavailable' || target ? [{ item, target }] : []
  })
  const names = useLabelDisplayNames(
    visible.map(({ item }) => item).filter((item) => item.kind === 'labelEvent'),
    service,
  )
  return (
    <PagedQueryView
      query={query}
      resourceLabel="labeling activity"
      paginationClassName={visible.length ? undefined : 'py-3'}
    >
      {visible.length === 0 && !query.hasNextPage ? (
        <EmptyState title="No labeling activity found" />
      ) : (
        <RecordList>
          {visible.map(({ item, target }) => {
            if (item.kind === 'unavailable') return <UnavailableRow key={item.id} reason={item.reason} />
            const title =
              target?.kind === 'list' ? 'List labels' : target?.kind === 'post' ? 'Post labels' : 'Account labels'
            return (
              <LabelActivitySubject
                key={item.id}
                subject={item.subject}
                subjectCid={item.subjectCid}
                service={service}
                footer={
                  <LabelDetails title={title}>
                    <LabelDetail label={item} displayName={names.get(item.id)} showTime>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 text-zinc-500 dark:text-zinc-400">
                          {item.negated ? 'Removed by' : 'Applied by'}
                        </span>
                        <ActorAvatar actor={profile} size="small" decorative />
                        {profile.displayName ? (
                          <ActorIdentityText profile={profile} compact />
                        ) : (
                          <ActorHandle actor={profile} compact />
                        )}
                      </div>
                      {!item.negated && item.expiresAt && <ActivityExpiry event={item} />}
                    </LabelDetail>
                  </LabelDetails>
                }
              />
            )
          })}
        </RecordList>
      )}
    </PagedQueryView>
  )
}

function ActivityExpiry({ event }: { event: LabelEvent }) {
  const state = useLabelState(event)
  return (
    <span className="text-zinc-500 dark:text-zinc-400">
      {state === 'Expired' ? 'Expired' : 'Expires'}{' '}
      <time dateTime={event.expiresAt}>{formatDateTime(event.expiresAt) ?? event.expiresAt}</time>
    </span>
  )
}
