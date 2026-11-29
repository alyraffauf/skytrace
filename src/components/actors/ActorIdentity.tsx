import { ImageWithFallback } from '../ui/ImageWithFallback'
import { cdnImageUrl } from '../../lib/cdn'
import { profilePath } from '../../routes/paths'
import type { Actor, ActorIdentity, ActorProfile, ActorReference } from '../../types'
import { Link } from 'react-router-dom'
import { useActorProfile } from '../../hooks/useActorProfile'

export function actorLabel(profile: ActorProfile): string {
  if (profile.displayName) return profile.displayName
  return actorHandle(profile.identity)
}

export function actorHandle(identity: ActorIdentity): string {
  return identity.handle === 'handle.invalid' ? identity.did : `@${identity.handle}`
}

type ActorAvatarSize = 'small' | 'row' | 'profile'

const actorAvatarSizeClass: Record<ActorAvatarSize, string> = {
  small: 'size-6',
  row: 'size-8',
  profile: 'size-20',
}

export function ActorIdentityText({ profile, compact = false }: { profile: ActorProfile; compact?: boolean }) {
  const handle = actorHandle(profile.identity)
  return (
    <Link
      to={profilePath(profile.identity.did)}
      className={`group/actor flex min-w-0 items-baseline rounded-sm ${compact ? 'gap-1.5 text-xs leading-4' : 'gap-2 text-sm'}`}
    >
      <p
        className={`truncate tracking-[-0.01em] text-zinc-950 dark:text-zinc-100 ${compact ? 'font-medium' : 'font-semibold'}`}
      >
        {actorLabel(profile)}
      </p>
      <p
        className={`truncate text-zinc-500 group-hover/actor:text-violet-700 dark:text-zinc-400 dark:group-hover/actor:text-violet-300 ${compact ? '' : 'text-xs sm:text-sm'}`}
      >
        {handle}
      </p>
    </Link>
  )
}

export function ActorAvatar({
  actor,
  size,
  decorative = false,
}: {
  actor: Actor
  size: ActorAvatarSize
  decorative?: boolean
}) {
  const sizeClass = actorAvatarSizeClass[size]
  const profile = actor.kind === 'actorProfile' ? actor : undefined
  return (
    <ImageWithFallback
      src={profile?.avatarCid ? cdnImageUrl('avatar', profile.identity.did, profile.avatarCid) : undefined}
      alt={decorative || !profile ? '' : `${actorLabel(profile)}'s avatar`}
      title={actor.kind === 'actorReference' ? actor.did : undefined}
      fallback="avatar"
      className={`${sizeClass} shrink-0 rounded-full bg-zinc-100 object-cover dark:bg-zinc-900`}
      loading={size === 'profile' ? 'eager' : 'lazy'}
    />
  )
}

export function ActorReferenceText({ actor }: { actor: ActorReference }) {
  return (
    <Link
      to={profilePath(actor.did)}
      className="truncate rounded-sm font-mono text-xs text-zinc-700 hover:text-violet-700 hover:underline dark:text-zinc-300 dark:hover:text-violet-300"
    >
      {actor.did}
    </Link>
  )
}

export function ActorHandle({ actor, compact = false }: { actor: Actor; compact?: boolean }) {
  if (actor.kind === 'actorReference') {
    return <ActorReferenceText actor={actor} />
  }
  const handle = actorHandle(actor.identity)
  return (
    <Link
      to={profilePath(actor.identity.did)}
      className={`truncate rounded-sm hover:text-violet-700 hover:underline dark:hover:text-violet-300 ${compact ? 'text-xs font-normal text-zinc-600 dark:text-zinc-400' : 'text-sm font-medium text-zinc-800 dark:text-zinc-200'}`}
    >
      {handle}
    </Link>
  )
}

export function MiniActor({ actor, label }: { actor: ActorReference; label?: string }) {
  const hydratedActor = useActorProfile(actor.did).data ?? actor
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
      {label && <span>{label}</span>}
      <ActorAvatar actor={hydratedActor} size="small" decorative />
      <ActorHandle actor={hydratedActor} compact />
    </span>
  )
}
