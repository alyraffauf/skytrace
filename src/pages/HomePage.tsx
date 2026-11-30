import { Link } from '@tanstack/solid-router'
import { For, Show, type JSX } from 'solid-js'
import { getActiveLabelers, getLabelerValues, type ActiveLabeler } from '../api/labels'
import { getCompleteWeek, getDailyBlocks, getWeeklyActivity, type Week } from '../api/ufos'
import { formatCompact, formatCount } from '../lib/format'
import { describeLabel } from '../lib/labels'
import { accountQuery, labelerQuery, useQuery } from '../queries'
import { DonateButton } from '../ui/Donate'
import { RainCloud } from '../ui/RainCloud'
import { Avatar, LabelTag } from '../ui/rows'
import { SearchBox } from '../ui/SearchBox'

/** How long the week's numbers are reused before they are fetched again. */
const WEEKLY_STALE_MS = 10 * 60_000
/** Labelers shown with their most-used labels, and how many labels each. */
const FEATURED_LABELERS = 3
const LABELS_PER_LABELER = 3

const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })

/** The search, centred in the first screen, then below the fold a summary of the past week's public moderation records across the network. */
export function HomePage() {
  return (
    <div class="-mt-8">
      <section class="relative flex min-h-[calc(100svh-2.75rem-env(safe-area-inset-bottom))] flex-col items-center justify-center py-10 text-center">
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-x-0 top-1/2 mx-auto h-[28rem] max-w-2xl -translate-y-1/2 accent-glow"
        />
        <h1 class="relative flex flex-col items-center gap-3 text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">
          <RainCloud class="size-28 overflow-visible stroke-[1.2] text-accent sm:size-36" />
          SkyTrace
        </h1>
        <p class="relative mt-4 text-base text-muted sm:text-lg">
          Find a Bluesky account and view its labels, blocks, lists, and verifications.
        </p>
        <div class="relative mt-8 w-full max-w-xl text-left">
          <SearchBox large autofocus />
        </div>
        <div class="relative mt-5">
          <DonateButton large />
        </div>
        <p class="relative mt-4 inline-flex items-center gap-2 text-muted">
          <svg
            viewBox="0 0 16 16"
            class="size-4 text-accent"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            aria-hidden="true"
          >
            <path d="M8 1.75 3 3.5v4c0 3 2.2 5.4 5 6.75 2.8-1.35 5-3.75 5-6.75v-4Z" />
            <path d="m5.75 8 1.6 1.6L10.5 6.4" />
          </svg>
          No sign-in, ads, or tracking.
        </p>
      </section>
      <ThisWeek />
    </div>
  )
}

/**
 * The past seven days across the network, one short section per kind of record, with the visuals
 * alternating sides. Record counts come from UFOs and labeler activity from labelview; a section
 * shows once its numbers arrive, and stays away if its source does not answer.
 */
function ThisWeek() {
  const completeWeek = useQuery(() => ({
    queryKey: ['complete-week'],
    queryFn: getCompleteWeek,
    staleTime: WEEKLY_STALE_MS,
  }))
  const range = () => completeWeek.data
  const activity = useQuery(() => ({
    queryKey: ['weekly-activity', range()?.since],
    queryFn: () => getWeeklyActivity(range()!),
    enabled: range() !== undefined,
    staleTime: WEEKLY_STALE_MS,
  }))
  const daily = useQuery(() => ({
    queryKey: ['daily-blocks', range()?.since],
    queryFn: () => getDailyBlocks(range()!),
    enabled: range() !== undefined,
    staleTime: WEEKLY_STALE_MS,
  }))
  const labelers = useQuery(() => ({
    queryKey: ['active-labelers', range()?.since],
    queryFn: () => getActiveLabelers(range()!.since),
    enabled: range() !== undefined,
    staleTime: WEEKLY_STALE_MS,
  }))
  return (
    <Show when={range()}>
      {(week) => (
        <Show when={activity.data || labelers.data}>
          <section aria-labelledby="week-range">
            <WeekRange week={week()} />
            {/* UFOs answers for every collection or none, so one check covers all three sections. */}
            <Show when={activity.data}>
              {(counts) => (
                <>
                  <Feature
                    title={`${formatCompact(counts()['app.bsky.graph.block'].created)} blocks`}
                    visual={
                      <Show when={daily.data?.length}>
                        <BlocksChart days={daily.data!} />
                      </Show>
                    }
                  />
                  <Feature
                    flip
                    title={`${formatCompact(counts()['app.bsky.graph.listitem'].created)} accounts added to lists`}
                    visual={
                      <BigNumbers
                        items={[
                          [counts()['app.bsky.graph.list'].created, 'lists created'],
                          [counts()['app.bsky.graph.listblock'].created, 'lists blocked'],
                          [counts()['app.bsky.graph.starterpack'].created, 'starter packs created'],
                          [counts()['app.bsky.graph.listitem'].deleted, 'accounts taken off lists'],
                        ]}
                      />
                    }
                  />
                  <Feature
                    title={`${formatCount(counts()['app.bsky.graph.verification'].created)} verifications`}
                    visual={
                      <BigNumbers
                        items={[
                          [counts()['app.bsky.graph.verification'].accounts, 'verifiers'],
                          [counts()['app.bsky.graph.verification'].deleted, 'revoked'],
                        ]}
                      />
                    }
                  />
                </>
              )}
            </Show>
            {/* Labelview knows only each labeler's latest label, so this count runs from the week's start to now. */}
            <Show when={labelers.data}>
              {(active) => (
                <Feature
                  flip
                  title={`${formatCount(active().length)} active labelers`}
                  visual={
                    <Show when={active().length > 0}>
                      <FeaturedLabelers labelers={active()} />
                    </Show>
                  }
                />
              )}
            </Show>
          </section>
        </Show>
      )}
    </Show>
  )
}

/** The dates the numbers below cover, set into the divider between the search and the numbers. */
function WeekRange(props: { week: Week }) {
  // `until` is the midnight after the last day, so the last day starts one day earlier.
  const lastDay = () => new Date(props.week.until - 86_400_000)
  return (
    <div class="flex items-center gap-4">
      <span class="h-px flex-1 bg-line" />
      <h2
        id="week-range"
        class="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-sm text-muted tabular-nums"
      >
        <svg
          viewBox="0 0 16 16"
          class="size-3.5 text-accent"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          aria-hidden="true"
        >
          <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
          <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
        </svg>
        {shortDate.formatRange(new Date(props.week.since), lastDay())}
      </h2>
      <span class="h-px flex-1 bg-line" />
    </div>
  )
}

/** A headline number beside its visual. `flip` puts the visual first. */
function Feature(props: { title: string; visual: JSX.Element; flip?: boolean }) {
  return (
    <div class="grid items-center gap-8 border-b border-line py-12 last:border-b-0 md:grid-cols-2 md:gap-16">
      <div class={props.flip ? 'md:order-2' : undefined}>
        <h3 class="text-3xl font-semibold tracking-tight">{props.title}</h3>
      </div>
      <div class="min-w-0">{props.visual}</div>
    </div>
  )
}

function BigNumbers(props: { items: [number, string][] }) {
  return (
    <dl class="grid grid-cols-2 gap-x-8 gap-y-6">
      <For each={props.items}>
        {([value, label]) => (
          <div class="flex flex-col-reverse">
            <dt class="mt-1 text-muted">{label}</dt>
            <dd class="text-4xl font-semibold tracking-tight tabular-nums">{formatCompact(value)}</dd>
          </div>
        )}
      </For>
    </dl>
  )
}

/** Blocks made per day as bars, each labelled with its count and day, with the exact figure on hover. */
function BlocksChart(props: { days: { day: string; created: number }[] }) {
  const max = () => Math.max(...props.days.map((day) => day.created))
  return (
    <figure aria-label="Blocks made per day">
      <div class="flex h-44 items-end gap-2 border-b border-line sm:gap-3">
        <For each={props.days}>
          {(day) => (
            <div
              class="group flex h-full flex-1 flex-col items-center justify-end gap-1.5"
              title={`${longDate.format(new Date(day.day))}: ${formatCount(day.created)} blocks`}
            >
              <span class="text-xs text-muted tabular-nums group-hover:text-fg">{formatCompact(day.created)}</span>
              <span
                class="w-full max-w-7 rounded-t bg-accent opacity-85 group-hover:opacity-100"
                style={{ height: `${(day.created / max()) * 75}%` }}
              />
            </div>
          )}
        </For>
      </div>
      <div class="mt-1.5 flex gap-2 sm:gap-3">
        <For each={props.days}>
          {(day) => <span class="flex-1 text-center text-xs text-muted">{weekday.format(new Date(day.day))}</span>}
        </For>
      </div>
    </figure>
  )
}

function FeaturedLabelers(props: { labelers: ActiveLabeler[] }) {
  return (
    <ul class="divide-y divide-line">
      <For each={props.labelers.slice(0, FEATURED_LABELERS)}>
        {(labeler) => <FeaturedLabeler did={labeler.did} labelsApplied={labeler.labelsApplied} />}
      </For>
    </ul>
  )
}

/** A labeler, how many labels it has issued in all, and the labels it applies most. */
function FeaturedLabeler(props: { did: string; labelsApplied: number }) {
  const account = useQuery(() => accountQuery(props.did))
  const values = useQuery(() => ({
    queryKey: ['labeler-values', props.did, 'top'],
    queryFn: () => getLabelerValues(props.did as `did:${string}:${string}`),
    staleTime: WEEKLY_STALE_MS,
  }))
  const profile = () => account.data
  const declaration = useQuery(() => labelerQuery(props.did))
  // Labels with a display name, the labeler's own or Bluesky's, come before raw values.
  const hasDisplayName = (value: string) =>
    describeLabel(value, declaration.data?.policies.labelValueDefinitions).source !== 'none'
  const top = () =>
    (values.data?.items ?? [])
      .toSorted(
        (a, b) =>
          Number(hasDisplayName(b.value)) - Number(hasDisplayName(a.value)) ||
          (b.appliedCount ?? 0) - (a.appliedCount ?? 0),
      )
      .slice(0, LABELS_PER_LABELER)
  return (
    <li class="py-4">
      <Link to="/profile/$actor" params={{ actor: props.did }} class="flex items-center gap-3 hover:text-accent">
        <Avatar
          did={props.did}
          cid={profile()?.avatarCid}
          name={profile()?.displayName ?? profile()?.handle}
          size="medium"
        />
        <span class="min-w-0 flex-1">
          <span class="block truncate font-medium">{profile()?.displayName ?? profile()?.handle ?? '…'}</span>
          <span class="block truncate text-muted">{profile() ? `@${profile()!.handle}` : ''}</span>
        </span>
        <span class="text-muted tabular-nums" title={`${formatCount(props.labelsApplied)} labels issued in all`}>
          {formatCompact(props.labelsApplied)}
        </span>
      </Link>
      <Show when={top().length > 0}>
        <p class="mt-2.5 flex flex-wrap gap-1.5 pl-12">
          <For each={top()}>{(value) => <LabelTag labeler={props.did} value={value.value} />}</For>
        </p>
      </Show>
    </li>
  )
}
