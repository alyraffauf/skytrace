import { ActorAvatar, ActorHandle, actorLabel } from '../actors/ActorIdentity'
import { useActorProfile } from '../../hooks/useActorProfile'
import { RecordLinksMenu } from './RecordLinksMenu'
import { formatDate } from '../../lib/dates'
import { socialProfilePath } from '../../lib/links'
import type { ActorReference, RelationshipEntry, UnavailableItem } from '../../types'
import { compactRowClassName, UnavailableRow } from './RecordList'

export function RelationshipRow({ entry }: { entry: RelationshipEntry | UnavailableItem }) {
  if (entry.kind === 'unavailable') {
    return <UnavailableRow reason={entry.reason} />
  }
  return <ActorRecordRow reference={entry.actor} recordUri={entry.id} createdAt={entry.createdAt} />
}

export function ActorRecordRow({
  reference,
  recordUri,
  createdAt,
  status,
}: {
  reference: ActorReference
  recordUri: string
  createdAt?: string
  status?: string
}) {
  const actor = useActorProfile(reference.did).data ?? reference
  const date = formatDate(createdAt)
  const did = actor.kind === 'actorReference' ? actor.did : actor.identity.did
  return (
    <article
      className={`${compactRowClassName} grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 sm:grid-cols-[2rem_minmax(0,1fr)_8rem_2rem]`}
    >
      <ActorAvatar actor={actor} size="row" decorative />
      <ActorHandle actor={actor} />
      <p className="col-start-2 row-start-2 truncate text-xs text-zinc-500 dark:text-zinc-400 sm:col-start-3 sm:row-start-1 sm:text-right">
        {status && <span className="mr-2 capitalize">{status}</span>}
        {date ?? 'Date unknown'}
      </p>
      <div className="col-start-3 row-span-2 row-start-1 sm:col-start-4 sm:row-span-1">
        <RecordLinksMenu
          recordUri={recordUri}
          socialPath={socialProfilePath(did)}
          label={actor.kind === 'actorReference' ? actor.did : actorLabel(actor)}
        />
      </div>
    </article>
  )
}
