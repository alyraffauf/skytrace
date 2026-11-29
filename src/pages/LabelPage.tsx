import { isDid, isHandle, type Did } from '@atcute/lexicons/syntax'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { MiniActor } from '../components/actors/ActorIdentity'
import { PagedQueryView } from '../components/pagination/PagedQuery'
import { RecordList } from '../components/records/RecordList'
import { LabelActivitySubject } from '../components/labels/LabelActivitySubject'
import { isProfileTabEnabled } from '../routes/profileTabs'
import { profileTabPath } from '../routes/paths'
import { EmptyState, LoadingRows, ErrorState } from '../components/ui/States'
import { publicDataServiceFor, type PublicDataService } from '../data/publicData'
import type { LabelviewClient } from '../data/api/labelview'
import { actorReference } from '../data/recordResults'
import { usePagedRecords } from '../hooks/usePagedRecords'
import { usePreferredLanguages } from '../hooks/usePreferredLanguages'
import { useRouteActor } from '../hooks/useRouteActor'
import { labelDisplayName } from '../lib/labels/names'
import { activityTarget } from '../lib/labels/activityTarget'
import { formatDateTime } from '../lib/dates'
import { dedupeBy } from '../lib/collections'

export function LabelPage() {
  const issuer = useRouteActor()
  const [params] = useSearchParams()
  const value = params.get('value')
  const service = publicDataServiceFor(useQueryClient())
  const identity = useQuery({
    ...service.actors.identityQueryOptions(issuer),
    enabled: Boolean(service.labelview && value && isHandle(issuer)),
  })
  const did = isDid(issuer) ? issuer : identity.data?.did
  if (service.labelview && value && did)
    return <Recipients issuer={did} value={value} index={service.labelview} service={service} />
  let content
  if (!service.labelview || !value || !isHandle(issuer)) {
    const reason = !service.labelview
      ? 'This instance has no label index.'
      : !value
        ? 'The link is missing a label value.'
        : 'The link needs a labeler handle or DID.'
    content = <EmptyState title="Label unavailable">{reason}</EmptyState>
  } else if (identity.isError) {
    content = <ErrorState resourceLabel="labeler" error={identity.error} retry={() => void identity.refetch()} />
  } else content = <LoadingRows />
  return (
    <>
      <title>Label — SkyTrace</title>
      {content}
    </>
  )
}

function Recipients({
  issuer,
  value,
  index,
  service,
}: {
  issuer: Did
  value: string
  index: LabelviewClient
  service: PublicDataService
}) {
  const definitions = useQuery(service.labelers.definitionsQueryOptions(issuer))
  const title = labelDisplayName(value, definitions.data, usePreferredLanguages()) ?? value
  const query = usePagedRecords(
    ['activeLabelTargets', index.origin, issuer, value],
    (cursor: string | undefined, signal) =>
      index.labelTargets(
        {
          labeler: issuer,
          value,
          cursor,
          type: ['account'],
          collection: ['app.bsky.feed.post', 'app.bsky.graph.list'],
        },
        signal,
      ),
  )
  const targets = dedupeBy(
    query.data?.pages.flatMap((page) => page.items.filter(({ subject }) => activityTarget(subject))) ?? [],
    (target) => JSON.stringify([target.subject, target.subjectCid]),
  )
  return (
    <article className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      <title>{`${title} — SkyTrace`}</title>
      <header className="border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="wrap-anywhere text-xl font-semibold sm:text-2xl">{title}</h1>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MiniActor actor={actorReference(issuer)} label="By" />
          {isProfileTabEnabled('label-values') && (
            <Link
              className="text-sm text-violet-700 hover:underline dark:text-violet-300"
              to={profileTabPath(issuer, 'label-values')}
            >
              Label catalog
            </Link>
          )}
        </div>
      </header>
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200 py-3 dark:border-zinc-800">
        <h2 className="text-sm font-semibold">Accounts, posts, and lists with this label</h2>
      </div>
      <PagedQueryView
        query={query}
        resourceLabel="active labels"
        paginationClassName={targets.length ? undefined : 'py-3'}
      >
        {targets.length ? (
          <RecordList>
            {targets.map((target) => (
              <LabelActivitySubject
                key={JSON.stringify([target.subject, target.subjectCid])}
                subject={target.subject}
                subjectCid={target.subjectCid}
                service={service}
                footer={
                  isDid(target.subject) ? (
                    isProfileTabEnabled('labels') && (
                      <Link
                        className="mt-1 inline-block text-xs text-violet-700 hover:underline dark:text-violet-300"
                        to={profileTabPath(target.subject, 'labels')}
                      >
                        Account label history
                      </Link>
                    )
                  ) : (
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      Label applied{' '}
                      <time dateTime={target.latestActivityAt}>{formatDateTime(target.latestActivityAt)}</time>
                    </p>
                  )
                }
              />
            ))}
          </RecordList>
        ) : (
          !query.hasNextPage && <EmptyState title="No active labels found" />
        )}
      </PagedQueryView>
    </article>
  )
}
