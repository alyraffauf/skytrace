import { isDid, type CanonicalResourceUri } from '@atcute/lexicons/syntax'
import { activityTarget } from '../../lib/labels/activityTarget'
import { ListRow } from '../lists/ListRow'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { PublicDataService } from '../../data/publicData'
import { RequestScheduler } from '../../data/runtime/requestScheduler'
import { RecordLinksMenu } from '../records/RecordLinksMenu'
import { pdslsRecordUrl } from '../../lib/links'
import { profilePath } from '../../routes/paths'
import { ActorAvatar, ActorIdentityText, ActorReferenceText } from '../actors/ActorIdentity'
import { PostRow } from '../feed/FeedRow'
import { actorReference } from '../../data/recordResults'
import type { ActorProfile, ActorReference } from '../../types'
import type { ReactNode } from 'react'

// Visibility checks can start two backlink reads per actor. Admit a few
// subjects at a time, before their individual request deadlines start.
const visibilityRequests = new RequestScheduler(2)

interface SubjectProps {
  footer?: ReactNode
  subject: string
  subjectCid?: string
  service: PublicDataService
}

export function LabelActivitySubject(props: SubjectProps) {
  const target = activityTarget(props.subject)
  if (!target) return null
  // A historical handle may have moved to a different repository.
  if (!isDid(target.actor) && !(props.subjectCid && target.kind !== 'account'))
    return <SubjectRow subject={props.subject} footer={props.footer} />
  return <ResolvedSubject {...props} target={target} />
}

function ResolvedSubject({
  target,
  footer,
  subject,
  subjectCid,
  service,
}: SubjectProps & { target: NonNullable<ReturnType<typeof activityTarget>> }) {
  const { actor } = target
  const options = service.profileVisibility.queryOptions(actor)
  const { data, isError, isPending } = useQuery({
    ...options,
    queryFn: ({ signal }) => visibilityRequests.run(() => options.queryFn({ signal }), signal),
  })
  if (isError || !data?.visible)
    return (
      <SubjectRow
        subject={subject}
        reference={isDid(actor) ? actorReference(actor) : undefined}
        status={
          isPending
            ? 'Loading profile…'
            : target.kind === 'list'
              ? 'List unavailable'
              : target.kind === 'post'
                ? 'Post unavailable'
                : 'Profile unavailable'
        }
        footer={footer}
      />
    )
  const profile = data.profile
  const fallback = (status?: string) => (
    <SubjectRow subject={subject} profile={isDid(actor) ? profile : undefined} status={status} footer={footer} />
  )
  if (target.kind === 'account') return fallback()
  if (target.kind === 'list')
    return (
      <ActivityList
        uri={`at://${profile.identity.did}/app.bsky.graph.list/${target.rkey}`}
        service={service}
        subjectCid={subjectCid}
        fallback={fallback}
        footer={footer}
      />
    )
  return (
    <ActivityPost
      uri={`at://${profile.identity.did}/app.bsky.feed.post/${target.rkey}`}
      subjectCid={subjectCid}
      service={service}
      fallback={fallback}
      footer={footer}
    />
  )
}

function ActivityList({
  uri,
  service,
  subjectCid,
  fallback,
  footer,
}: {
  uri: CanonicalResourceUri
  service: PublicDataService
  subjectCid?: string
  fallback: (status?: string) => ReactNode
  footer?: ReactNode
}) {
  const { data, isPending } = useQuery(service.lists.listSummaryQueryOptions(uri))
  if (isPending) return fallback('Loading list…')
  if (data?.kind !== 'list') return fallback('List unavailable')
  if (subjectCid && data.cid !== subjectCid) return fallback('Labeled version unavailable')
  return <ListRow list={data} footer={footer} />
}

function ActivityPost({
  uri,
  subjectCid,
  service,
  fallback,
  footer,
}: {
  uri: CanonicalResourceUri
  subjectCid?: string
  service: PublicDataService
  footer?: ReactNode
  fallback: (status?: string) => ReactNode
}) {
  const { data, isPending } = useQuery(service.posts.feedPostQueryOptions(uri))
  if (data?.kind === 'post' && (!subjectCid || data.cid === subjectCid))
    return <PostRow post={data} service={service} footer={footer} />
  if (isPending) return fallback('Loading post…')
  return fallback(data?.kind === 'post' ? 'Labeled version unavailable' : 'Post unavailable')
}

function SubjectRow({
  subject,
  profile,
  reference,
  status,
  footer,
}: {
  subject: string
  profile?: ActorProfile
  reference?: ActorReference
  status?: string
  footer?: ReactNode
}) {
  const actor = profile ?? reference
  const recordUri = isDid(subject) ? `at://${subject}/app.bsky.actor.profile/self` : subject
  return (
    <article className="flex gap-3 py-2.5">
      {actor && <ActorAvatar actor={actor} size="row" decorative />}
      <div className="min-w-0 flex-1">
        <div className="relative flex min-h-8 items-center pr-10">
          <div className="min-w-0">
            {profile && <ActorIdentityText profile={profile} />}
            {reference && <ActorReferenceText actor={reference} />}
            {status && <p className="text-xs text-zinc-500 dark:text-zinc-400">{status}</p>}
            {subject !== (profile?.identity.did ?? reference?.did) && (
              <div className="text-xs text-zinc-600 dark:text-zinc-400">
                <SubjectLink uri={subject} />
              </div>
            )}
          </div>
          <div className="absolute right-0 top-1/2 -translate-y-1/2">
            <RecordLinksMenu recordUri={recordUri} label={subject} />
          </div>
        </div>
        {footer}
      </div>
    </article>
  )
}

function SubjectLink({ uri }: { uri: string }) {
  const recordUrl = pdslsRecordUrl(uri)
  if (isDid(uri))
    return (
      <Link className="wrap-anywhere underline" to={profilePath(uri)}>
        {uri}
      </Link>
    )
  return (
    <div className="wrap-anywhere">
      {recordUrl ? (
        <a className="underline underline-offset-2" target="_blank" rel="noreferrer" href={recordUrl}>
          {uri}
        </a>
      ) : (
        uri
      )}
    </div>
  )
}
