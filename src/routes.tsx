import { isDid, isRecordKey } from '@atcute/lexicons/syntax'
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  useLocation,
  useNavigate,
} from '@tanstack/solid-router'
import type { Did } from '@atcute/lexicons'
import { createEffect, on, Show, untrack, type JSX } from 'solid-js'
import { AccountPage } from './pages/AccountPage'
import { FaqPage } from './pages/FaqPage'
import { HomePage } from './pages/HomePage'
import { LabelPage } from './pages/LabelPage'
import { ListPage } from './pages/ListPage'
import { accountQuery, useQuery } from './queries'
import { DonateButton, DonateReminder } from './ui/Donate'
import { Footer } from './ui/Footer'
import { OpenWithMenu } from './ui/OpenWith'
import { Loaded } from './ui/Paged'
import { RainCloud } from './ui/RainCloud'
import { SearchBox } from './ui/SearchBox'

const asDid = (value: string) => (isDid(value) ? value : undefined)

/** Every tabbed page selects its section with `?section=`. */
const validateSearch = (search: Record<string, unknown>): { section?: string } => ({
  section: typeof search.section === 'string' ? search.section : undefined,
})

/**
 * Every page's frame. The header sticks to the top and the footer stays fixed at the bottom, clear
 * of notches and home bars. Home has its own large search and Donate button, so it has no header.
 */
function RootLayout() {
  const location = useLocation()
  const isHome = () => location().pathname === '/'
  return (
    <div class="flex min-h-dvh flex-col pb-[calc(2.75rem+env(safe-area-inset-bottom))]">
      {/* Home is all search, with Donate in the page itself, so it has no header. */}
      <Show when={!isHome()}>
        <header class="sticky top-0 z-40 border-b border-line bg-surface pt-[env(safe-area-inset-top)]">
          <div class="mx-auto flex min-h-14 max-w-5xl items-center gap-4 px-6 py-3 sm:gap-6">
            <Link to="/" class="relative flex shrink-0 items-center gap-2 font-semibold">
              {/* The same accent glow as behind the home page's logo, scaled to the header. */}
              <span aria-hidden="true" class="pointer-events-none absolute -inset-x-6 -inset-y-4 accent-glow" />
              <RainCloud class="relative size-5 shrink-0 stroke-[1.8] text-accent" />
              <span class="relative">SkyTrace</span>
            </Link>
            <div class="min-w-0 max-w-md flex-1">
              <SearchBox />
            </div>
            <div class="ml-auto">
              <DonateButton />
            </div>
          </div>
        </header>
      </Show>
      <main class="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        <Outlet />
      </main>
      <Footer />
      <OpenWithMenu />
      <DonateReminder />
    </div>
  )
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: () => <p class="text-muted">There is nothing at this address.</p>,
})

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: HomePage })

const faqRoute = createRoute({ getParentRoute: () => rootRoute, path: '/faq', component: FaqPage })

const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/profile/$actor',
  validateSearch,
  component: () => {
    const params = accountRoute.useParams()
    const search = accountRoute.useSearch()
    return <AccountPage actor={params().actor} section={search().section} />
  },
})

/**
 * The tabs of the previous SkyTrace, which lived in the path (`/profile/alice/blocked-by`), and the
 * section each became. Its default Feed tab, and any tab it did not have, open the profile itself.
 */
const LEGACY_PROFILE_TABS: Record<string, string> = {
  labels: 'labels',
  'labeled-posts': 'post-labels',
  'labeling-activity': 'labels-issued',
  'label-values': 'catalog',
  blocking: 'blocks-issued',
  'blocked-by': 'blocks-received',
  lists: 'moderation-lists-published',
  'listed-on': 'moderation-lists-listed-on',
}

const legacyProfileTabRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/profile/$actor/$tab',
  beforeLoad: ({ params }) => {
    const section = Object.hasOwn(LEGACY_PROFILE_TABS, params.tab) ? LEGACY_PROFILE_TABS[params.tab] : undefined
    throw redirect({ to: '/profile/$actor', params: { actor: params.actor }, search: { section }, replace: true })
  },
})

/**
 * Renders `children` with the actor's DID. Links from the previous SkyTrace could name a labeler or
 * a list owner by handle, so a handle is resolved and `redirect` replaces the address with its DID form.
 */
function WithDid(props: { actor: string; redirect: (did: Did) => void; children: (did: Did) => JSX.Element }) {
  const account = useQuery(() => ({ ...accountQuery(props.actor), enabled: !isDid(props.actor) }))
  // Only a change of the resolved DID redirects, not every re-render.
  createEffect(
    on(
      () => account.data?.did,
      (did) => did && untrack(() => props.redirect(did)),
    ),
  )
  return (
    // Keyed, so moving to another labeler's or list owner's page renders it for the new DID.
    <Show
      when={asDid(props.actor)}
      keyed
      fallback={<Loaded query={account}>{() => <p class="text-muted">Loading…</p>}</Loaded>}
    >
      {(did) => props.children(did)}
    </Show>
  )
}

const labelRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/label/$labeler/$value',
  validateSearch,
  component: () => {
    const params = labelRoute.useParams()
    const search = labelRoute.useSearch()
    const navigate = useNavigate()
    return (
      <WithDid
        actor={params().labeler}
        redirect={(did) =>
          void navigate({
            to: '/label/$labeler/$value',
            params: { labeler: did, value: params().value },
            search: search(),
            replace: true,
          })
        }
      >
        {(labeler) => <LabelPage labeler={labeler} value={params().value} section={search().section} />}
      </WithDid>
    )
  },
})

/** The previous SkyTrace's label address, `/label/{labeler}?value={value}`. */
const legacyLabelRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/label/$labeler',
  validateSearch: (search: Record<string, unknown>) => ({
    value: typeof search.value === 'string' ? search.value : undefined,
  }),
  beforeLoad: ({ params, search }) => {
    if (search.value) {
      throw redirect({
        to: '/label/$labeler/$value',
        params: { labeler: params.labeler, value: search.value },
        search: {},
        replace: true,
      })
    }
  },
  component: () => <p class="text-muted">This label link is missing the label’s value.</p>,
})

const listRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/list/$did/$rkey',
  validateSearch,
  component: () => {
    const params = listRoute.useParams()
    const search = listRoute.useSearch()
    const navigate = useNavigate()
    return (
      <Show
        when={isRecordKey(params().rkey)}
        fallback={<p class="text-muted">This list link has an invalid record key.</p>}
      >
        <WithDid
          actor={params().did}
          redirect={(did) =>
            void navigate({
              to: '/list/$did/$rkey',
              params: { did, rkey: params().rkey },
              search: search(),
              replace: true,
            })
          }
        >
          {(did) => <ListPage did={did} rkey={params().rkey} section={search().section} />}
        </WithDid>
      </Show>
    )
  },
})

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    homeRoute,
    faqRoute,
    accountRoute,
    legacyProfileTabRoute,
    labelRoute,
    legacyLabelRoute,
    listRoute,
  ]),
  defaultPreload: false,
  // DIDs and AT URIs read better unescaped (`did:plc:…`); percent-encoded links still resolve.
  pathParamsAllowedCharacters: [':'],
  scrollRestoration: true,
})

declare module '@tanstack/solid-router' {
  interface Register {
    router: typeof router
  }
}
