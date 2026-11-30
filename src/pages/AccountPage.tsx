import { AppBskyGraphBlock, AppBskyGraphVerification, AppBskyLabelerService } from '@atcute/bluesky'
import { useQueryClient } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { For, Show, type JSX } from 'solid-js'
import { countBacklinks, LinkSource } from '../api/graph'
import { getIdentityHistory, handleTimeline, type Account, type HandleEntry, type RepoStatus } from '../api/identity'
import { getLabeledRecords, getLabelerEvents, getLabelerValues } from '../api/labels'
import { listRecords } from '../api/records'
import { config } from '../config'
import { activeLabels, describeLabel } from '../lib/labels'
import { formatCount, formatDate, formatDateTime } from '../lib/format'
import { LIST_KINDS } from '../lib/lists'
import { cdnImageUrl, parseSubject } from '../lib/subject'
import {
  accountQuery,
  blockersQuery,
  hidesPosts,
  labelerQuery,
  pagedQuery,
  profileVisibilityQuery,
  subjectEventsQuery,
  useInfiniteQuery,
  useQuery,
  verificationsQuery,
  verifiedPagedQuery,
  type ProfileVisibility,
} from '../queries'
import { Memberships, Published } from './AccountLists'
import { TabbedPage, EntityHeader, Fact, Facts, type SectionGroup } from '../ui/TabbedPage'
import { LabelHistory } from '../ui/LabelHistory'
import { OpenWithButton } from '../ui/OpenWith'
import { Loaded, Paged, useSettledCount } from '../ui/Paged'
import { Post } from '../ui/Post'
import { AccountRow, Avatar, Badge, ImageOr, LabelTag, ListLink, Row, StatusMeta } from '../ui/rows'
import { DetectedText } from '../ui/RichText'
import { SubjectSummary, subjectKindName } from '../ui/Subject'
import { usePageTitle } from '../ui/pageTitle'

type LabelerDeclaration = AppBskyLabelerService.Main

export function AccountPage(props: { actor: string; section?: string }) {
  const account = useQuery(() => accountQuery(props.actor))
  usePageTitle(() => account.data && `@${account.data.handle}`)
  return (
    <Loaded query={account}>
      {(loaded) => (
        <Show
          when={loaded().status !== 'deleted'}
          fallback={<p class="text-muted">This account was deleted. Its repository is gone from its PDS.</p>}
        >
          <Visible account={loaded()}>
            <AccountFile account={loaded()} section={props.section} />
          </Visible>
        </Show>
      )}
    </Loaded>
  )
}

const unavailableReasons: Record<Exclude<ProfileVisibility, 'visible'>, string> = {
  hidden: 'This profile is hidden on this SkyTrace instance.',
  'opted-out': 'This account blocks SkyTrace on Bluesky, so SkyTrace does not show its profile.',
  blocked: 'SkyTrace blocks this account on Bluesky, so SkyTrace does not show its profile.',
}

/** Shows the profile only if this instance shows it: not hidden by the operator, and no block either way with SkyTrace's account. */
function Visible(props: { account: Account; children: JSX.Element }) {
  const visibility = useQuery(() => profileVisibilityQuery(props.account.did))
  return (
    <Loaded query={visibility}>
      {(state) => (
        <Show
          when={state() === 'visible'}
          fallback={<ProfileUnavailable reason={state() as Exclude<ProfileVisibility, 'visible'>} />}
        >
          {props.children}
        </Show>
      )}
    </Loaded>
  )
}

function ProfileUnavailable(props: { reason: Exclude<ProfileVisibility, 'visible'> }) {
  return (
    <div class="max-w-prose py-8">
      <h1 class="text-lg font-semibold">Profile unavailable</h1>
      <p class="mt-2 text-muted">{unavailableReasons[props.reason]}</p>
      <Link to="/faq" hash="opt-out" class="mt-4 inline-block text-accent hover:underline">
        How profile visibility and opting out work
      </Link>
    </div>
  )
}

/** How an inactive repository's status reads in the header. Deleted accounts never reach it. */
const statusNames: Record<Exclude<RepoStatus, 'deleted'>, string> = {
  takendown: 'Taken down',
  suspended: 'Suspended',
  deactivated: 'Deactivated',
}

/** A Received and an Issued tab under one heading, as verifications and blocks both have. */
const receivedAndIssued = (
  title: string,
  id: string,
  received: { count: () => number | undefined; render: () => JSX.Element },
  issued: () => JSX.Element,
): SectionGroup => ({
  title,
  sections: [
    { id: `${id}-received`, title: 'Received', ...received },
    { id: `${id}-issued`, title: 'Issued', render: issued },
  ],
})

function AccountFile(props: { account: Account; section?: string }) {
  const queryClient = useQueryClient()
  const did = () => props.account.did
  const labeler = useQuery(() => labelerQuery(did()))
  const verificationCount = useQuery(() => ({
    queryKey: ['count', 'verifications', did()],
    queryFn: () => countBacklinks(did(), LinkSource.verification),
  }))
  const blockedByCount = useQuery(() => ({
    queryKey: ['count', 'blocked-by', did()],
    queryFn: () => countBacklinks(did(), LinkSource.block),
  }))

  const verificationTotal = useSettledCount(
    () => verificationsQuery(queryClient, did()),
    () => verificationCount.data,
  )
  const blockedByTotal = useSettledCount(
    () => blockersQuery(queryClient, did()),
    () => blockedByCount.data,
  )

  const groups = (): SectionGroup[] => [
    {
      title: 'Account',
      sections: [{ id: 'identity', title: 'Identity', render: () => <IdentityFacts account={props.account} /> }],
    },
    receivedAndIssued(
      'Verifications',
      'verifications',
      { count: verificationTotal, render: () => <ReceivedVerifications account={props.account} /> },
      () => <IssuedVerifications account={props.account} />,
    ),
    {
      title: 'Labels',
      sections: [
        { id: 'labels', title: 'On account', render: () => <LabelHistory subject={did()} /> },
        { id: 'post-labels', title: 'On posts', render: () => <LabeledPosts account={props.account} /> },
        { id: 'list-labels', title: 'On lists', render: () => <LabeledLists account={props.account} /> },
      ],
    },
    ...labelerGroup(did(), labeler.data),
    receivedAndIssued(
      'Blocks',
      'blocks',
      { count: blockedByTotal, render: () => <BlockedBy account={props.account} /> },
      () => <Blocking account={props.account} />,
    ),
    ...config.listTypes.map((type) => ({
      title: LIST_KINDS[type].title,
      sections: [
        {
          id: `${LIST_KINDS[type].section}-listed-on`,
          title: 'Listed on',
          render: () => <Memberships account={props.account} type={type} />,
        },
        {
          id: `${LIST_KINDS[type].section}-published`,
          title: 'Published',
          render: () => <Published account={props.account} type={type} />,
        },
      ],
    })),
  ]

  return (
    // Wait for the labeler check so section numbers do not shift after the first render.
    <Show when={!labeler.isPending} fallback={<p class="text-muted">Loading…</p>}>
      <TabbedPage
        section={props.section}
        groups={groups()}
        header={
          <EntityHeader
            banner={props.account.bannerCid && cdnImageUrl('banner', did(), props.account.bannerCid)}
            avatar={<Avatar did={did()} cid={props.account.avatarCid} name={props.account.displayName} size="large" />}
            title={props.account.displayName ?? props.account.handle}
            details={
              <>
                <span>@{props.account.handle}</span>
                <Show when={props.account.pronouns}>{(pronouns) => <span>{pronouns()}</span>}</Show>
                <Show when={labeler.data}>
                  <Badge>Labeler</Badge>
                </Show>
                <Show when={props.account.status !== 'deleted' && props.account.status}>
                  {(status) => <Badge tone="accent">{statusNames[status()]}</Badge>}
                </Show>
              </>
            }
            body={
              <Show when={props.account.description || props.account.website}>
                <Show when={props.account.description}>
                  {(description) => (
                    <p>
                      <DetectedText text={description()} />
                    </p>
                  )}
                </Show>
                <Show when={props.account.website}>
                  {(website) => (
                    <a href={website()} target="_blank" rel="noreferrer" class="mt-2 block text-accent hover:underline">
                      {website().replace(/^https?:\/\//, '')}
                    </a>
                  )}
                </Show>
              </Show>
            }
            action={<OpenWithButton subject={did()} />}
          />
        }
      />
    </Show>
  )
}

/**
 * A labeler's own labels, kept apart from the labels others put on it: its activity log and the
 * catalog of values it has issued.
 */
function labelerGroup(did: Account['did'], declaration: LabelerDeclaration | null | undefined): SectionGroup[] {
  if (!declaration) return []
  return [
    {
      title: 'Labeler',
      sections: [
        { id: 'labels-issued', title: 'Issued', render: () => <LabelerActivity did={did} /> },
        { id: 'catalog', title: 'Catalog', render: () => <LabelCatalog did={did} declaration={declaration} /> },
      ],
    },
  ]
}

/** Where the account lives and every name it has gone by, from its DID document history. */
function IdentityFacts(props: { account: Account }) {
  const history = useQuery(() => ({
    queryKey: ['identity-history', props.account.did],
    queryFn: () => getIdentityHistory(props.account.did),
    staleTime: Infinity,
  }))
  return (
    <Facts>
      <Fact term="Handles">
        <Show when={history.data} fallback={history.isError ? `@${props.account.handle}` : '…'}>
          {(loaded) => (
            <ol class="space-y-1.5">
              <For each={handleTimeline(loaded().handles, props.account.handle)}>
                {(entry) => (
                  <li class="flex flex-wrap items-center gap-x-3">
                    <span>@{entry.handle}</span>
                    <HandleStatus entry={entry} />
                  </li>
                )}
              </For>
            </ol>
          )}
        </Show>
      </Fact>
      <Fact term="DID">
        <span class="font-mono text-xs">{props.account.did}</span>
      </Fact>
      <Fact term="PDS">
        <PdsLink url={props.account.pds} />
      </Fact>
      <Fact term="Created">
        {history.data?.createdAt ? formatDate(history.data.createdAt) : history.isPending ? '…' : '—'}
      </Fact>
    </Facts>
  )
}

/** The PDS by hostname, linked to the server, with its favicon when it serves one. */
function PdsLink(props: { url: string }) {
  const origin = () => new URL(props.url).origin
  return (
    <a href={origin()} target="_blank" rel="noreferrer" class="inline-flex items-center gap-2 hover:text-accent">
      <ImageOr src={`${origin()}/favicon.ico`} alt="" class="size-4" />
      {new URL(props.url).host}
    </a>
  )
}

function HandleStatus(props: { entry: HandleEntry }) {
  const range = () => {
    const { since, until } = props.entry
    if (since && until) return `${formatDate(since)} – ${formatDate(until)}`
    return since ? `since ${formatDate(since)}` : ''
  }
  return (
    <>
      <Show when={props.entry.status === 'current'}>
        <Badge tone="accent">Current</Badge>
      </Show>
      <Show when={props.entry.status === 'unverified'}>
        <Badge>Fails verification</Badge>
      </Show>
      <span class="text-muted tabular-nums">{range()}</span>
    </>
  )
}

function VerificationNote() {
  return (
    <p class="mb-4 border-b border-line pb-4 text-muted">
      Any account can publish a verification. Bluesky shows only those from accounts it trusts, and only while the
      verified account’s handle and display name still match.
    </p>
  )
}

/** Accounts that verified this one, from verification records in their repositories. */
function ReceivedVerifications(props: { account: Account }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() => verificationsQuery(queryClient, props.account.did))
  return (
    <>
      <VerificationNote />
      <Paged query={query} empty="No account has verified this one.">
        {(verification) => (
          <VerificationRow show={verification.did} uri={verification.uri} record={verification.record} />
        )}
      </Paged>
    </>
  )
}

/** Accounts this one verified, from the verification records in its own repository. */
function IssuedVerifications(props: { account: Account }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() =>
    verifiedPagedQuery(
      queryClient,
      ['verifies', props.account.did],
      (cursor) =>
        listRecords({
          pds: props.account.pds,
          did: props.account.did,
          collection: 'app.bsky.graph.verification',
          schema: AppBskyGraphVerification.mainSchema,
          cursor,
        }),
      (verification) => [verification.value.subject],
    ),
  )
  return (
    <>
      <VerificationNote />
      <Paged query={query} empty="This account has not verified anyone.">
        {(verification) => (
          <VerificationRow show={verification.value.subject} uri={verification.uri} record={verification.value} />
        )}
      </Paged>
    </>
  )
}

/**
 * One verification, showing the account on the other side of it. A verification lapses when the
 * verified account's handle or display name no longer matches what the record vouched for. Until the
 * verified account resolves, the row shows only the date.
 */
function VerificationRow(props: { show: string; uri: string; record: AppBskyGraphVerification.Main }) {
  const subject = useQuery(() => accountQuery(props.record.subject))
  const isCurrent = (account: Account) =>
    props.record.handle === account.handle && props.record.displayName === (account.displayName ?? '')
  return (
    <AccountRow
      did={props.show}
      record={props.uri}
      meta={
        <StatusMeta
          badge={
            <Show when={subject.data}>
              {(account) => (
                <Badge tone={isCurrent(account()) ? 'accent' : 'muted'}>
                  {isCurrent(account()) ? 'Current' : 'Lapsed'}
                </Badge>
              )}
            </Show>
          }
          date={formatDate(props.record.createdAt)}
        />
      }
    />
  )
}

const ACTIVITY_KINDS = new Set(['account', 'profile', 'post', 'list'])

function LabelerActivity(props: { did: Account['did'] }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() =>
    verifiedPagedQuery(
      queryClient,
      ['labeler-events', props.did],
      async (cursor) => {
        const page = await getLabelerEvents(props.did, cursor)
        return { ...page, items: page.items.filter((event) => ACTIVITY_KINDS.has(parseSubject(event.subjectUri).kind)) }
      },
      (event) => [event.subjectUri],
    ),
  )
  return (
    <Paged query={query} empty="No labeling activity indexed for accounts, profiles, posts or lists.">
      {(event) => (
        <Row subject={event.subjectUri}>
          <div class="flex min-w-0 basis-full flex-col gap-3">
            <p class="flex flex-wrap items-center gap-2 text-xs text-muted">
              <LabelTag labeler={event.labelerDid} value={event.value} removed={event.negated} />
              {event.negated ? 'removed from' : 'applied to'} {subjectKindName(event.subjectUri)}
              <span class="ml-auto tabular-nums">{formatDateTime(event.createdAt)}</span>
            </p>
            <div class="flex min-w-0 items-center gap-2">
              <SubjectSummary subject={event.subjectUri} />
            </div>
          </div>
        </Row>
      )}
    </Paged>
  )
}

const CATALOG_COLUMNS = 'grid grid-cols-[minmax(0,1fr)_6rem] gap-x-6 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_6.5rem]'

function LabelCatalog(props: { did: Account['did']; declaration: LabelerDeclaration }) {
  const query = useInfiniteQuery(() =>
    pagedQuery(['labeler-values', props.did], (cursor) => getLabelerValues(props.did, cursor)),
  )
  const header = (
    <div
      class={`${CATALOG_COLUMNS} border-b border-line pb-2 text-xs font-semibold tracking-wide text-muted uppercase`}
    >
      <span>Label</span>
      <span class="text-right">Applied</span>
      <span class="hidden text-right sm:block">Removed</span>
      <span class="hidden text-right sm:block">Last used</span>
    </div>
  )
  return (
    <Paged query={query} header={header} empty="This labeler has not emitted any indexed labels.">
      {(label) => {
        const info = describeLabel(label.value, props.declaration.policies.labelValueDefinitions)
        return (
          <li>
            <Link
              to="/label/$labeler/$value"
              params={{ labeler: props.did, value: label.value }}
              class={`${CATALOG_COLUMNS} -mx-2 items-center rounded-md px-2 py-3 hover:bg-tint`}
            >
              <p class="min-w-0 font-medium break-words">{info.name}</p>
              <span class="text-right tabular-nums">{formatCount(label.appliedCount ?? 0)}</span>
              <span class="hidden text-right text-muted tabular-nums sm:block">
                {formatCount(label.negatedCount ?? 0)}
              </span>
              <span class="hidden text-right text-muted tabular-nums sm:block">
                {formatDate(label.latestActivityAt)}
              </span>
            </Link>
          </li>
        )
      }}
    </Paged>
  )
}

function LabeledPosts(props: { account: Account }) {
  return (
    <Show
      when={!hidesPosts(props.account)}
      fallback={
        <p class="py-2 text-muted">
          {props.account.noUnauthenticated
            ? 'This account asks apps not to show its posts to logged-out viewers, so SkyTrace does not list them.'
            : 'SkyTrace couldn’t read this account’s profile to check whether it allows its posts to be shown, so it does not list them.'}
        </p>
      }
    >
      <LabeledPostList account={props.account} />
    </Show>
  )
}

function LabeledPostList(props: { account: Account }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() =>
    verifiedPagedQuery(
      queryClient,
      ['labeled-posts', props.account.did],
      (cursor) => getLabeledRecords(props.account.did, 'app.bsky.feed.post', cursor),
      (record) => [record.uri],
    ),
  )
  return (
    <Paged query={query} empty="No labeled posts indexed.">
      {(record) => (
        <Row subject={record.uri}>
          <Post uri={record.uri} />
        </Row>
      )}
    </Paged>
  )
}

/** Lists the account published that labelers have labeled, each with the labels now in force on it. */
function LabeledLists(props: { account: Account }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() =>
    verifiedPagedQuery(
      queryClient,
      ['labeled-lists', props.account.did],
      (cursor) => getLabeledRecords(props.account.did, 'app.bsky.graph.list', cursor),
      (record) => [record.uri],
    ),
  )
  return (
    <Paged query={query} empty="No labeled lists indexed.">
      {(record) => (
        <Row subject={record.uri}>
          <ListLink uri={record.uri} showOwner={false} />
          <ActiveLabels subject={record.uri} />
        </Row>
      )}
    </Paged>
  )
}

/** The labels in force on a subject, as a line of tags under its name. */
function ActiveLabels(props: { subject: string }) {
  const events = useQuery(() => subjectEventsQuery(props.subject))
  const labels = () => activeLabels(events.data ?? [], new Date())
  return (
    <Show when={labels().length > 0}>
      <p class="flex basis-full flex-wrap gap-1.5 pl-8">
        <For each={labels()}>{(label) => <LabelTag labeler={label.labelerDid} value={label.value} />}</For>
      </p>
    </Show>
  )
}

function Blocking(props: { account: Account }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() =>
    verifiedPagedQuery(
      queryClient,
      ['blocking', props.account.did],
      (cursor) =>
        listRecords({
          pds: props.account.pds,
          did: props.account.did,
          collection: 'app.bsky.graph.block',
          schema: AppBskyGraphBlock.mainSchema,
          cursor,
        }),
      (block) => [block.value.subject],
    ),
  )
  return (
    <Paged query={query} empty="Not blocking anyone.">
      {(block) => <AccountRow did={block.value.subject} record={block.uri} meta={formatDate(block.value.createdAt)} />}
    </Paged>
  )
}

function BlockedBy(props: { account: Account }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() => blockersQuery(queryClient, props.account.did))
  return (
    <Paged query={query} empty="No one blocks this account.">
      {(link) => <AccountRow did={link.did} record={link.uri} />}
    </Paged>
  )
}
