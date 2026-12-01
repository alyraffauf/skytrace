import { AppBskyGraphList, AppBskyGraphStarterpack } from '@atcute/bluesky'
import { Link } from '@tanstack/solid-router'
import { children, createSignal, For, Show, splitProps, type JSX } from 'solid-js'
import { formatDate, initialOf } from '../lib/format'
import { describeLabel, type LabelState } from '../lib/labels'
import { blobCid, cdnImageUrl, recordLocation } from '../lib/subject'
import { accountQuery, labelerQuery, recordQuery, useQuery } from '../queries'
import { OpenWithButton } from './OpenWith'

/**
 * The one row shape every section uses: content, then right-aligned metadata, then Open with.
 * On phones the metadata wraps to a line under the content, so it does not squeeze names.
 */
export function Row(props: {
  children: JSX.Element
  meta?: JSX.Element
  subject?: string
  /** Centers the metadata and Open with beside short multi-line content, such as a list over its owner. */
  centered?: boolean
}) {
  const meta = children(() => props.meta)
  return (
    <li class={`flex flex-wrap gap-x-4 gap-y-1 py-4 ${props.centered ? 'items-center' : 'items-start'}`}>
      <div class="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-2">{props.children}</div>
      <Show when={meta()}>
        <div class="order-last flex basis-full items-center pl-8 text-muted tabular-nums sm:order-none sm:min-h-7 sm:basis-auto sm:pl-0 sm:text-right">
          {meta()}
        </div>
      </Show>
      <Show when={props.subject}>{(subject) => <OpenWithButton subject={subject()} />}</Show>
    </li>
  )
}

/** An image, or `fallback` (nothing by default) when it has no source or its source fails to load. */
export function ImageOr(props: JSX.ImgHTMLAttributes<HTMLImageElement> & { fallback?: JSX.Element }) {
  const [own, image] = splitProps(props, ['src', 'fallback'])
  const [failed, setFailed] = createSignal<string>()
  return (
    <Show when={own.src !== failed() && own.src} fallback={own.fallback}>
      {(src) => <img {...image} src={src()} onError={() => setFailed(src())} />}
    </Show>
  )
}

const avatarSizes = {
  small: 'size-6 text-[10px]',
  medium: 'size-9 text-sm',
  large: 'size-12 text-lg sm:size-16 sm:text-xl',
}

/** An image for an account (round) or a list or starter pack (square), or its initial when it has none or it fails to load. */
export function Avatar(props: {
  did: string
  cid?: string
  name?: string
  size: keyof typeof avatarSizes
  shape?: 'round' | 'square'
}) {
  const classes = () =>
    `${avatarSizes[props.size]} shrink-0 bg-line ${props.shape === 'square' ? 'rounded-md' : 'rounded-full'}`
  return (
    <ImageOr
      src={props.cid && cdnImageUrl('avatar', props.did, props.cid)}
      alt=""
      class={classes()}
      fallback={
        <span class={`${classes()} inline-flex items-center justify-center text-muted`}>
          {initialOf(props.name ?? '')}
        </span>
      }
    />
  )
}

export function AccountLink(props: { did: string }) {
  const account = useQuery(() => accountQuery(props.did))
  const handle = () => account.data?.handle
  return (
    <Link to="/profile/$actor" params={{ actor: props.did }} class="flex min-w-0 items-center gap-2 hover:text-accent">
      <Avatar did={props.did} cid={account.data?.avatarCid} name={account.data?.displayName ?? handle()} size="small" />
      {/* On phones the handle goes under the name, so neither is cut short to share one line. */}
      <span class="flex min-w-0 flex-col sm:flex-row sm:items-center sm:gap-2">
        <Show when={account.data?.displayName}>{(name) => <span class="truncate">{name()}</span>}</Show>
        <span class="truncate text-muted">{handle() ? `@${handle()}` : props.did}</span>
      </span>
    </Link>
  )
}

/**
 * An account named once, for attribution ("by …", "from …"): its avatar and @handle, with the
 * display name in the tooltip.
 */
export function AccountName(props: { did: string }) {
  const account = useQuery(() => accountQuery(props.did))
  return (
    <Link
      to="/profile/$actor"
      params={{ actor: props.did }}
      title={account.data?.displayName}
      class="inline-flex min-w-0 items-center gap-2 hover:text-accent"
    >
      <Avatar did={props.did} cid={account.data?.avatarCid} name={account.data?.handle} size="small" />
      <span class="truncate">{account.data ? `@${account.data.handle}` : props.did}</span>
    </Link>
  )
}

/**
 * Who made a list or starter pack, named the way attributions are everywhere: "by" avatar and handle.
 * It takes a line of its own under the name, indented to start under the name rather than the icon.
 */
function Owner(props: { did: string }) {
  return (
    <span class="-mt-1 flex min-w-0 basis-full items-center gap-2 pl-8 text-muted">
      by <AccountName did={props.did} />
    </span>
  )
}

/**
 * An account in a list of relationships. `record` is the record that creates the relationship,
 * such as a block or list item; Open with goes there instead of to the account.
 */
export function AccountRow(props: { did: string; record?: string; meta?: JSX.Element }) {
  return (
    <Row meta={props.meta} subject={props.record ?? props.did}>
      <AccountLink did={props.did} />
    </Row>
  )
}

/** A short marker for a state, or for a labeler. Accent marks something in effect; muted marks everything else. */
export function Badge(props: { tone?: 'accent' | 'muted'; children: JSX.Element }) {
  return (
    <span
      class={`inline-block rounded px-2 py-0.5 text-xs whitespace-nowrap ${props.tone === 'accent' ? 'bg-tint text-accent' : 'bg-line/60 text-muted'}`}
    >
      {props.children}
    </span>
  )
}

/** A badge with the date that explains it: stacked at the end of a row, or side by side on a line of its own on phones. */
export function StatusMeta(props: { badge: JSX.Element; date: string }) {
  return (
    <div class="flex items-center gap-2 sm:flex-col sm:items-end sm:gap-1">
      {props.badge}
      <span class="text-xs text-muted">{props.date}</span>
    </div>
  )
}

/** A label's display name and description, from its labeler's declaration or Bluesky's global labels. */
export function useLabelInfo(labeler: () => string, value: () => string) {
  const declaration = useQuery(() => labelerQuery(labeler()))
  return () => describeLabel(value(), declaration.data?.policies.labelValueDefinitions)
}

/** A label by its display name, linked to the page of everything that carries it. */
export function LabelTag(props: { labeler: string; value: string; removed?: boolean }) {
  const info = useLabelInfo(
    () => props.labeler,
    () => props.value,
  )
  return (
    <Link
      to="/label/$labeler/$value"
      params={{ labeler: props.labeler, value: props.value }}
      title={props.value}
      class={`rounded px-1.5 py-0.5 text-xs ${props.removed ? 'text-muted line-through' : 'bg-tint text-accent hover:underline'}`}
    >
      {info().name}
    </Link>
  )
}

/**
 * The labels in force on a post or list, credited the way the Labels tab credits them: one line per
 * labeler, its labels by name, then "by" the labeler. `ended` labels, removed or expired, follow
 * struck through, one per line: "removed" or "expired", the date, then "by" the labeler.
 */
export function LabelCredits(props: {
  labels: { labelerDid: string; value: string }[]
  ended?: LabelState[]
  class?: string
}) {
  const byLabeler = () => [...Map.groupBy(props.labels, (label) => label.labelerDid)]
  return (
    <ul class={`flex flex-col gap-1 text-muted ${props.class ?? ''}`}>
      <For each={byLabeler()}>
        {([labeler, labels]) => (
          <li class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              <For each={labels}>
                {(label, index) => (
                  <>
                    {index() > 0 && ', '}
                    <LabelName labeler={labeler} value={label.value} />
                  </>
                )}
              </For>
            </span>
            <span class="inline-flex min-w-0 items-center gap-2 whitespace-nowrap">
              by <AccountName did={labeler} />
            </span>
          </li>
        )}
      </For>
      <For each={props.ended}>
        {(state) => (
          <li class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <LabelName labeler={state.labelerDid} value={state.value} ended />
            <span class="whitespace-nowrap">{endedOn(state)}</span>
            <span class="inline-flex min-w-0 items-center gap-2 whitespace-nowrap">
              by <AccountName did={state.labelerDid} />
            </span>
          </li>
        )}
      </For>
    </ul>
  )
}

const endedOn = (state: LabelState) =>
  state.status === 'expired' && state.decisive.expiresAt
    ? `expired ${formatDate(state.decisive.expiresAt)}`
    : `removed ${formatDate(state.decisive.createdAt)}`

function LabelName(props: { labeler: string; value: string; ended?: boolean }) {
  const info = useLabelInfo(
    () => props.labeler,
    () => props.value,
  )
  return (
    <Link
      to="/label/$labeler/$value"
      params={{ labeler: props.labeler, value: props.value }}
      title={info().description}
      class={props.ended ? 'line-through hover:text-accent' : 'font-medium text-fg hover:text-accent'}
    >
      {info().name}
    </Link>
  )
}

/** A list with its avatar, linked to its page. `showOwner` adds the owner's handle. */
export function ListLink(props: { uri: string; showOwner?: boolean }) {
  const list = useQuery(() => recordQuery(props.uri, AppBskyGraphList.mainSchema))
  const name = () => list.data?.name ?? (list.isPending ? '…' : 'Deleted list')
  return (
    <Show when={recordLocation(props.uri)} fallback={<span class="truncate font-mono text-xs">{props.uri}</span>}>
      {(location) => (
        <>
          <Link to="/list/$did/$rkey" params={location()} class="flex min-w-0 items-center gap-2 hover:text-accent">
            <Avatar
              did={location().did}
              cid={list.data?.avatar && blobCid(list.data.avatar)}
              name={list.data?.name}
              size="small"
              shape="square"
            />
            <span class="truncate">{name()}</span>
          </Link>
          <Show when={props.showOwner ?? true}>
            <Owner did={location().did} />
          </Show>
        </>
      )}
    </Show>
  )
}

/** A starter pack, linked to the list of accounts it recommends. */
export function StarterPackLink(props: { uri: string; showOwner?: boolean }) {
  const pack = useQuery(() => recordQuery(props.uri, AppBskyGraphStarterpack.mainSchema))
  const name = () => pack.data?.name ?? (pack.isPending ? '…' : 'Deleted starter pack')
  const owner = () => recordLocation(props.uri)?.did ?? ''
  // Starter pack records carry no image, so the icon is always the initial.
  const icon = () => <Avatar did={owner()} name={pack.data?.name} size="small" shape="square" />
  return (
    <>
      <Show
        when={pack.data && recordLocation(pack.data.list)}
        fallback={
          <span class="flex min-w-0 items-center gap-2">
            {icon()}
            <span class="truncate">{name()}</span>
          </span>
        }
      >
        {(location) => (
          <Link to="/list/$did/$rkey" params={location()} class="flex min-w-0 items-center gap-2 hover:text-accent">
            {icon()}
            <span class="truncate">{name()}</span>
          </Link>
        )}
      </Show>
      <Show when={(props.showOwner ?? true) && owner()}>
        <Owner did={owner()} />
      </Show>
    </>
  )
}
