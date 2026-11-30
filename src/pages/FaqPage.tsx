import { For, Show, type JSX } from 'solid-js'
import { LIST_TYPES, type ListType } from '../../runtime-config'
import { config } from '../config'
import { plural } from '../lib/format'
import { LIST_KINDS } from '../lib/lists'
import { usePageTitle } from '../ui/pageTitle'

const host = (url: string) => new URL(url).host

const listTypeName = (type: ListType) => LIST_KINDS[type].title.toLowerCase()

const shownTypes = config.listTypes.map(listTypeName)
const hiddenTypes = LIST_TYPES.filter((type) => !config.listTypes.includes(type)).map(listTypeName)

function External(props: { href: string; children: JSX.Element }) {
  return (
    <a href={props.href} target="_blank" rel="noreferrer">
      {props.children}
    </a>
  )
}

/** One question: its anchor, its full wording, the shorter name the index uses, and its answer. */
type Question = { id: string; title: string; short: string; answer: () => JSX.Element }

/**
 * The questions, grouped like a profile's tabs. Questions about settings this instance does not
 * use are left out, so the page only describes what this SkyTrace does.
 */
const groups: { title: string; questions: Question[] }[] = [
  {
    title: 'About',
    questions: [
      {
        id: 'what',
        short: 'What SkyTrace is',
        title: 'What is SkyTrace?',
        answer: () => (
          <p>
            SkyTrace is a free and open source viewer for public Bluesky and AT Protocol moderation records. Without
            signing in, you can look up an account’s labels, the blocks and verifications it has given and received, the
            lists it is on and has published, and what a labeler has labeled. It cannot see private messages or account
            credentials.
          </p>
        ),
      },
      {
        id: 'public',
        short: 'Why blocks are public',
        title: 'How can SkyTrace show blocks and list memberships?',
        answer: () => (
          <>
            <p>
              Bluesky is built on the AT Protocol, which is decentralized. Accounts publish records on their hosting
              server (their PDS), and services across the network can read those public records. Posts, blocks, lists
              and list entries are all public records. Blocking someone limits how you interact; it does not make your
              records private.
            </p>
            <p>
              The AT Protocol team explains this in{' '}
              <External href="https://atproto.com/blog/block-implementation">
                Why are blocks on Bluesky public?
              </External>{' '}
              and its <External href="https://atproto.com/guides/overview">protocol overview</External>. For a broader
              introduction, Dan Abramov’s <External href="https://overreacted.io/open-social/">Open Social</External>{' '}
              explains the ideas behind it.
            </p>
          </>
        ),
      },
      {
        id: 'labels',
        short: 'Labels on your account',
        title: 'Why do I have labels on my account?',
        answer: () => (
          <>
            <p>
              Moderation on Bluesky is stackable. Besides Bluesky’s own moderation, anyone can run a labeler, and people
              choose which labelers to subscribe to. Some are large and some have only a few subscribers. Labels can
              also carry plain information, such as pronouns; some are opt-in and others are applied by the labeler.
            </p>
            <p>
              Bluesky explains how independent labelers work in{' '}
              <External href="https://bsky.social/about/blog/03-12-2024-stackable-moderation">
                its guide to stackable moderation
              </External>
              .
            </p>
          </>
        ),
      },
    ],
  },
  {
    title: 'Data',
    questions: [
      {
        id: 'sources',
        short: 'Where data comes from',
        title: 'Where does the data come from?',
        answer: () => (
          <>
            <p>Your browser asks public services directly. SkyTrace has no server of its own beyond the page itself.</p>
            <dl class="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-6 gap-y-2">
              <dt class="font-medium">{host(config.services.slingshot)}</dt>
              <dd>Records and identities, cached as each account’s PDS serves them</dd>
              <dt class="font-medium">{host(config.services.constellation)}</dt>
              <dd>Who blocks, lists or verifies an account: an index of links between records</dd>
              <dt class="font-medium">{host(config.services.ufos)}</dt>
              <dd>The home page’s weekly counts of blocks, lists and verifications across the network</dd>
              <dt class="font-medium">{host(config.services.labelview)}</dt>
              <dd>Labels and labeler activity: an index of label events</dd>
              <dt class="font-medium">The account’s PDS</dt>
              <dd>Its own lists, starter packs, blocks and verifications, and whether it is active</dd>
              <dt class="font-medium">{host(config.services.cdn)}</dt>
              <dd>Images</dd>
              <dt class="font-medium">{host(config.services.typeahead)}</dt>
              <dd>Search suggestions</dd>
            </dl>
            <p>
              Indexes can have gaps while they import older events, and they only know what they have seen. An empty
              result is not proof that something never existed.
            </p>
          </>
        ),
      },
      {
        id: 'checks',
        short: 'How results are checked',
        title: 'How does SkyTrace check what it shows?',
        answer: () => (
          <>
            <p>
              SkyTrace fetches each record it shows and checks that its contents match the CID served with it, and that
              it fits its record type. That catches records altered or damaged in transit, though not a server that
              sends altered contents with a matching CID. Records that are deleted, unreachable or fail a check are left
              out, as are accounts that were deleted. Counts and label activity come from indexes and are not checked
              record by record.
            </p>
            <p>
              Anyone can publish a record that says an account is on someone else’s list, so a list entry only counts
              when it lives in the list owner’s own repository.
            </p>
          </>
        ),
      },
      {
        id: 'copies',
        short: 'Copies of your data',
        title: 'Does SkyTrace keep a copy of my data?',
        answer: () => (
          <p>
            No. SkyTrace does not run a database or archive. It fetches records as you browse and keeps them in memory
            for a few minutes so it does not ask twice. Your browser and the services above have their own caches, which
            SkyTrace does not control.
          </p>
        ),
      },
      {
        id: 'missing',
        short: 'Missing or stale results',
        title: 'Why is something missing or out of date?',
        answer: () => (
          <p>
            Servers and indexes update at different times. Records get deleted, services go down, and results load in
            pages. Wait a moment and reload if something looks wrong.
          </p>
        ),
      },
    ],
  },
  {
    title: 'Visibility',
    questions: [
      ...(config.blockTargetDid
        ? [
            {
              id: 'opt-out',
              short: 'Opting out',
              title: 'How do I opt out?',
              answer: () => (
                <>
                  <p>
                    Block{' '}
                    <External href={`https://bsky.app/profile/${config.blockTargetDid}`}>
                      SkyTrace’s Bluesky account
                    </External>
                    . SkyTrace then shows a notice instead of your profile page. It also hides the profiles of accounts
                    its own account blocks. Unblock it and your profile appears again, unless it is hidden for another
                    reason.
                  </p>
                  <p>
                    Opting out hides your profile page here. It does not delete your public records, remove them from
                    other services, or hide you from list pages and other accounts’ pages.
                  </p>
                </>
              ),
            },
          ]
        : []),
      {
        // Profile notices link to #opt-out, which is this answer when opting out is not available.
        id: config.blockTargetDid ? 'unavailable' : 'opt-out',
        short: 'Unavailable profiles',
        title: 'Why is a profile unavailable?',
        answer: () => (
          <>
            <p>The people running this instance of SkyTrace can hide specific profiles.</p>
            <Show when={config.blockTargetDid}>
              <p>
                A profile is also unavailable when the account blocks SkyTrace’s account, or SkyTrace’s account blocks
                it.
              </p>
            </Show>
            <p>
              Deleted accounts have no profile to show. Taken-down, suspended and deactivated accounts are marked as
              such.
            </p>
          </>
        ),
      },
      ...(config.respectNoUnauthenticated
        ? [
            {
              id: 'hidden-posts',
              short: 'Hidden posts',
              title: 'Why are some accounts’ posts missing?',
              answer: () => (
                <p>
                  Accounts can ask apps not to show their posts to people who are not signed in. SkyTrace respects that:
                  it does not show labeled posts by those accounts. The posts themselves stay public records.
                </p>
              ),
            },
          ]
        : []),
    ],
  },
  {
    title: 'Lists',
    questions: [
      {
        id: 'lists',
        short: 'Which lists appear',
        title: 'Which lists appear on a profile?',
        answer: () => (
          <>
            <p>
              SkyTrace shows {shownTypes.length > 0 ? shownTypes.join(', ') : 'no lists'}.
              <Show when={hiddenTypes.length > 0}> This instance does not show {hiddenTypes.join(' or ')}.</Show>
            </p>
            <p>
              Listed on starts from public records that add the account to a list. A list’s owner decides who is on it
              and what it says; appearing on a list does not mean SkyTrace endorses it.
            </p>
            <Show when={config.modlistThreshold > 0}>
              <p>
                Many moderation lists have few or no subscribers, so Listed on only shows moderation lists with at least{' '}
                {plural(config.modlistThreshold, 'subscriber')}. A subscriber count measures how much a list is used,
                not whether it is accurate or fair. The threshold does not apply to list pages themselves.
              </p>
            </Show>
          </>
        ),
      },
    ],
  },
]

/** Answers about what SkyTrace shows and where it comes from, following this instance's settings. */
export function FaqPage() {
  usePageTitle(() => 'FAQ')
  return (
    <article>
      <header class="border-b border-line pt-2 pb-6">
        <h1 class="text-lg font-semibold">Frequently asked questions</h1>
        <p class="text-muted">How SkyTrace works, what it shows, and where it gets it.</p>
      </header>
      <div class="md:grid md:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="Questions" class="hidden border-r border-line pt-6 pr-6 md:block">
          {/* The index stays in view while the answers scroll past. */}
          <div class="sticky top-20">
            <For each={groups}>
              {(group) => (
                <>
                  <p class="pt-5 pb-1.5 pl-3.5 text-xs font-semibold tracking-wide text-muted uppercase first:pt-0">
                    {group.title}
                  </p>
                  <For each={group.questions}>
                    {(question) => (
                      <a
                        href={`#${question.id}`}
                        class="block border-l-2 border-transparent py-1.5 pl-3 text-muted hover:border-line hover:text-fg"
                      >
                        {question.short}
                      </a>
                    )}
                  </For>
                </>
              )}
            </For>
          </div>
        </nav>
        <div class="min-w-0 md:pl-10">
          <For each={groups.flatMap((group) => group.questions)}>
            {(question) => (
              <section id={question.id} class="max-w-prose scroll-mt-20 border-b border-line py-8 last:border-b-0">
                <h2 class="font-semibold">{question.title}</h2>
                <div class="mt-3 space-y-4 leading-7 [&_a]:text-accent [&_a]:hover:underline">{question.answer()}</div>
              </section>
            )}
          </For>
        </div>
      </div>
    </article>
  )
}
