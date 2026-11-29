import { useRouteMetadata } from '../routes/metadata'
import { visibleProfileTabs, isLabelerTab, isProfileTabEnabled, PROFILE_TABS } from '../routes/profileTabs'
import type { ProfileOutletContext } from './profileContext'
import { AccountDetails } from '../components/profile/AccountDetails'
import { ProfileTabsNav } from '../components/profile/ProfileTabsNav'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense } from 'react'
import { Link, Navigate, Outlet } from 'react-router-dom'
import { LinkifiedText } from '../components/ui/LinkifiedText'
import { RecordLinksMenu } from '../components/records/RecordLinksMenu'
import { ActorAvatar, actorHandle, actorLabel } from '../components/actors/ActorIdentity'
import { LoadingRows, ErrorState } from '../components/ui/States'
import { publicDataServiceFor, type PublicDataService } from '../data/publicData'
import { socialProfilePath } from '../lib/links'
import type { ActorProfile } from '../types'
import type { ProfileHiddenReason } from '../data/actors/profileVisibility'
import { profilePath, profileTabPath } from '../routes/paths'
import { useRouteActor } from '../hooks/useRouteActor'

export function ProfileLayout() {
  const actor = useRouteActor()
  const service = publicDataServiceFor(useQueryClient())
  const { profileTab = PROFILE_TABS[0] } = useRouteMetadata()
  const visibilityQuery = useQuery(service.profileVisibility.queryOptions(actor))
  const visibleIdentity =
    visibilityQuery.isSuccess && visibilityQuery.data.visible ? visibilityQuery.data.profile.identity : undefined
  const enabledTabs = PROFILE_TABS.filter(({ id }) => isProfileTabEnabled(id))
  const hasLabelerTabs = enabledTabs.some(({ id }) => isLabelerTab(id))
  const labeler = useQuery(service.labelers.statusQueryOptions(hasLabelerTabs ? visibleIdentity?.did : undefined))
  // Count scans are only needed for visible tabs; profile privacy checks remain independent.
  const blockedCountQuery = useQuery(
    service.blocks.blockedCountQueryOptions(isProfileTabEnabled('blocking') ? visibleIdentity : undefined),
  )
  const blockedByCountQuery = useQuery(
    service.blocks.blockedByCountQueryOptions(isProfileTabEnabled('blocked-by') ? visibleIdentity?.did : undefined),
  )

  let content
  let title = 'Profile — SkyTrace'
  if (visibilityQuery.isPending) content = <ProfileSkeleton />
  else if (visibilityQuery.isError) {
    title = 'Profile unavailable — SkyTrace'
    content = (
      <ErrorState resourceLabel="profile" error={visibilityQuery.error} retry={() => void visibilityQuery.refetch()} />
    )
  } else if (!visibilityQuery.data.visible) {
    title = 'Profile unavailable — SkyTrace'
    content = <BlockedProfileState reason={visibilityQuery.data.reason} />
  } else {
    const profile = visibilityQuery.data.profile

    let section = <Outlet context={{ profile, service } satisfies ProfileOutletContext} />
    const available = visibleProfileTabs(labeler.data)
    const activeTab = available.find((tab) => tab.id === profileTab.id)
    title = `${actorHandle(profile.identity)} — ${activeTab?.label ?? profileTab.label} — SkyTrace`
    if (!activeTab) {
      const firstEnabled = enabledTabs[0]
      const needsLabelerStatus =
        labeler.data === undefined &&
        ((isLabelerTab(profileTab.id) && isProfileTabEnabled(profileTab.id)) ||
          (firstEnabled && isLabelerTab(firstEnabled.id)))
      const first = available[0]
      if (needsLabelerStatus && labeler.isPending) section = <LoadingRows />
      else if (needsLabelerStatus && labeler.isError)
        section = (
          <ErrorState resourceLabel="labeler status" error={labeler.error} retry={() => void labeler.refetch()} />
        )
      else if (first)
        section = <Navigate to={first.id === 'feed' ? profilePath(actor) : profileTabPath(actor, first.id)} replace />
      else section = <p>No profile sections are available.</p>
    }
    content = (
      <article className="min-h-[calc(100vh-3rem)] lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
        <aside className="border-b border-zinc-200 bg-zinc-50/50 dark:border-zinc-800 dark:bg-zinc-950 lg:sticky lg:top-12 lg:h-[calc(100vh-5.75rem)] lg:overflow-y-auto lg:overscroll-contain lg:border-b-0 lg:border-r">
          <ProfileIdentity profile={profile} service={service} />
        </aside>
        <div className="min-w-0">
          <ProfileTabsNav
            actor={actor}
            isLabeler={labeler.data}
            blockedCount={blockedCountQuery.data}
            blockedByCount={blockedByCountQuery.data}
          />
          <section className="px-4 sm:px-6 lg:px-8">
            <Suspense
              fallback={
                <div className="py-6">
                  <div className="skeleton h-16 w-full" />
                </div>
              }
            >
              {section}
            </Suspense>
          </section>
        </div>
      </article>
    )
  }
  return (
    <>
      <title>{title}</title>
      {content}
    </>
  )
}

function BlockedProfileState({ reason }: { reason: ProfileHiddenReason }) {
  return (
    <div className="grid min-h-[calc(100vh-3rem)] place-items-center px-6 py-12 text-center">
      <div className="max-w-md">
        <h1 className="text-xl font-semibold text-zinc-950 dark:text-zinc-100">Profile unavailable</h1>
        <p className="mt-2 text-sm leading-6 text-zinc-600 dark:text-zinc-400">
          {reason === 'opt-out'
            ? 'This account blocks SkyTrace on Bluesky, so its profile and public records are not shown here.'
            : 'This profile has been blocked from SkyTrace.'}
        </p>
        <Link
          to="/faq#opt-out"
          className="mt-4 inline-block text-sm text-violet-700 underline underline-offset-2 dark:text-violet-400"
        >
          Read about profile visibility and opt-outs
        </Link>
      </div>
    </div>
  )
}

function ProfileIdentity({ profile, service }: { profile: ActorProfile; service: PublicDataService }) {
  const { identity } = profile
  const visibleHandle = actorHandle(identity)
  const hasValidHandle = identity.handle !== 'handle.invalid'
  const profileRecordUri = `at://${identity.did}/app.bsky.actor.profile/self`

  return (
    <div className="p-6 sm:px-8 lg:py-8">
      <header className="flex items-center gap-4">
        <ActorAvatar actor={profile} size="profile" />
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-xl font-semibold leading-tight tracking-[-0.02em] text-zinc-950 dark:text-zinc-100">
            {profile.displayName || visibleHandle}
          </h1>
          <p
            className={`mt-1 text-zinc-500 wrap-anywhere dark:text-zinc-400 ${hasValidHandle ? 'text-sm' : 'font-mono text-xs leading-5'}`}
          >
            {visibleHandle}
          </p>
          {profile.pronouns && (
            <p className="mt-0.5 text-sm text-zinc-500 wrap-anywhere dark:text-zinc-400">{profile.pronouns}</p>
          )}
        </div>
        <RecordLinksMenu
          recordUri={profileRecordUri}
          socialPath={socialProfilePath(identity.did)}
          label={actorLabel(profile)}
        />
      </header>

      {profile.description && (
        <LinkifiedText
          text={profile.description}
          className="mt-4 max-w-sm whitespace-pre-wrap text-sm leading-5 text-zinc-700 wrap-anywhere dark:text-zinc-300"
        />
      )}

      <AccountDetails identity={identity} service={service} />
    </div>
  )
}

function ProfileSkeleton() {
  return (
    <div
      aria-label="Loading profile"
      className="min-h-[calc(100vh-3rem)] lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]"
    >
      <div className="border-b border-zinc-200 bg-zinc-50/50 p-6 dark:border-zinc-800 dark:bg-zinc-950 sm:px-8 lg:border-b-0 lg:border-r lg:py-8">
        <div className="flex items-center gap-4">
          <div className="skeleton size-20 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-6 w-full max-w-48" />
            <div className="skeleton mt-2 h-4 w-28" />
          </div>
          <div className="skeleton size-8 shrink-0 rounded" />
        </div>
        <div className="skeleton mt-5 h-24 w-full" />
        <div className="skeleton mt-5 h-12 w-full" />
      </div>
      <div className="px-5 py-8 sm:px-8">
        <div className="skeleton h-10 w-full max-w-lg" />
        <div className="mt-10 space-y-3">
          {Array.from({ length: 7 }, (_, index) => (
            <div key={index} className="skeleton h-16 w-full" />
          ))}
        </div>
      </div>
    </div>
  )
}
