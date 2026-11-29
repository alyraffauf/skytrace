import { render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
  createRoutesFromElements,
} from 'react-router-dom'
import { SOCIAL_APPS } from '../src/config/socialApps'
import { socialListPath, socialPathForAtUri, socialPostPath, socialProfilePath } from '../src/lib/links'
import { normalizeActorInput } from '../src/lib/actors/input'
import { queryKeys } from '../src/data/queryKeys'
import { useRouteActor } from '../src/hooks/useRouteActor'
import { ProfileLayout } from '../src/layouts/ProfileLayout'
import { FaqPage } from '../src/pages/FaqPage'
import { ListPage } from '../src/pages/ListPage'
import { listPath, profilePath, profileTabPath } from '../src/routes/paths'
import { PROFILE_TABS } from '../src/routes/profileTabs'
import { createTestQueryClient } from './testUtils'
import { identity, profile } from './actorFixtures'

const actors = [
  'did:plc:ewvi7nxzyoun6zhxrhs64oiz',
  'did:web:example.com:user%25name',
  'did:web:example.com:user%2Fname',
]

describe('generated internal routes', () => {
  it.each([
    ['/profile/did:plc:ewvi7nxzyoun6zhxrhs64oiz', 'did:plc:ewvi7nxzyoun6zhxrhs64oiz'],
    ['/profile/did:web:example.com%ZZ', 'did:web:example.com%ZZ'],
    ['/profile/', ''],
  ])('reads the actor from %s without throwing', (pathname, actor) => {
    const { result } = renderHook(useRouteActor, {
      wrapper: ({ children }) => <MemoryRouter initialEntries={[pathname]}>{children}</MemoryRouter>,
    })

    expect(result.current).toBe(actor)
  })

  it('applies profile visibility to the original DID containing an encoded slash', async () => {
    const actor = 'did:web:example.com:user%2Fname'
    vi.stubGlobal('__SKYTRACE_CONFIG__', { hiddenDids: [actor] })
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider
          router={createMemoryRouter(
            createRoutesFromElements(
              <>
                <Route path="/profile/:actor" element={<ProfileLayout />} />
              </>,
            ),
            { initialEntries: [profilePath(actor)] },
          )}
        />
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Profile unavailable' })).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('opens a list using its unchanged AT URI when the owner DID contains an encoded slash', async () => {
    const actor = 'did:web:example.com:user%2Fname'
    const listUri = `at://${actor}/app.bsky.graph.list/test:list`
    const client = createTestQueryClient()
    client.setQueryData(queryKeys.identity(actor), {
      kind: 'actorIdentity',
      did: actor,
      handle: 'example.com',
      pds: 'https://pds.example',
    })
    client.setQueryData(queryKeys.listSummary(listUri), {
      kind: 'unavailable',
      id: listUri,
      reason: 'The original list address was preserved.',
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[listPath(listUri)!]}>
          <Routes>
            <Route path="/list/:actor/:rkey" element={<ListPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('The original list address was preserved.')).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('profile feed alias', () => {
  it('redirects the feed alias to the profile index', async () => {
    const actor = 'did:web:example.com:user%2Fname'
    const actorIdentity = { ...identity, did: actor } as const
    const client = createTestQueryClient()
    client.setQueryData(queryKeys.profileVisibility(actor, undefined, []), {
      visible: true,
      profile: { ...profile, identity: actorIdentity },
    })
    client.setQueryData(queryKeys.blockedCount(actorIdentity), 2)
    client.setQueryData(queryKeys.blockedByCount(actor), 3)
    client.setQueryData(queryKeys.feed(actor), { pages: [{ items: [] }], pageParams: [undefined] })
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const { router } = await import('../src/routes/router')
    router.dispose()
    const memoryRouter = createMemoryRouter(router.routes, { initialEntries: [`${profilePath(actor)}/feed`] })
    const view = render(
      <QueryClientProvider client={client}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'No posts or reposts found' })).toBeVisible()
    expect(decodeURIComponent(memoryRouter.state.location.pathname)).toBe(`/profile/${actor}`)
    expect(document.title).toBe(`@${identity.handle} — Feed — SkyTrace`)
    view.unmount()
    memoryRouter.dispose()
  })
})

describe('disabled profile sections', () => {
  const actor = 'did:web:example.com:user%2Fname'

  async function renderProfileRoute(disabledTabs: string[], pathname: string, isLabeler?: boolean | 'pending') {
    vi.stubGlobal('__SKYTRACE_CONFIG__', {
      disabledTabs,
      labelviewUrl: isLabeler === undefined ? null : 'https://labels.example',
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => undefined)),
    )
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const actorIdentity = { ...identity, did: actor } as const
    const client = createTestQueryClient()
    client.setQueryData(queryKeys.profileVisibility(actor, undefined, []), {
      visible: true,
      profile: { ...profile, identity: actorIdentity },
    })
    if (typeof isLabeler === 'boolean') client.setQueryData(queryKeys.labelerStatus(actor), isLabeler)
    vi.resetModules()
    const { router } = await import('../src/routes/router')
    router.dispose()
    const memoryRouter = createMemoryRouter(router.routes, { initialEntries: [pathname] })
    const view = render(
      <QueryClientProvider client={client}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>,
    )
    onTestFinished(() => {
      view.unmount()
      memoryRouter.dispose()
    })
    return { router: memoryRouter, client }
  }

  it.each([
    ['profile index', profilePath(actor)],
    ['feed alias', `${profilePath(actor)}/feed`],
  ])('keeps the actor when the disabled Feed is opened through the %s', async (_entry, pathname) => {
    const { router: memoryRouter } = await renderProfileRoute(['feed'], pathname, false)

    await waitFor(() => expect(memoryRouter.state.location.pathname).toBe(profileTabPath(actor, 'labels')))
    await waitFor(() => expect(document.title).toBe(`@${identity.handle} — Account labels — SkyTrace`))
  })

  it('sends a disabled named section to the same actor first enabled section', async () => {
    const { router: memoryRouter } = await renderProfileRoute(
      ['feed', 'labels'],
      profileTabPath(actor, 'labels'),
      false,
    )

    await waitFor(() => expect(memoryRouter.state.location.pathname).toBe(profileTabPath(actor, 'labeled-posts')))
  })

  it('sends a disabled named section back to the same actor enabled Feed', async () => {
    const { router: memoryRouter } = await renderProfileRoute(['labels'], profileTabPath(actor, 'labels'))

    await waitFor(() => expect(memoryRouter.state.location.pathname).toBe(profilePath(actor)))
    await waitFor(() => expect(document.title).toBe(`@${identity.handle} — Feed — SkyTrace`))
  })

  it.each(['labels', 'labeled-posts', 'labeling-activity', 'label-values'] as const)(
    'redirects %s when labelview is disabled',
    async (tab) => {
      const { router } = await renderProfileRoute([], profileTabPath(actor, tab))
      await waitFor(() => expect(router.state.location.pathname).toBe(profilePath(actor)))
      expect(screen.queryByRole('link', { name: 'Labeling activity' })).toBeNull()
      for (const [input] of vi.mocked(fetch).mock.calls)
        expect(String(input)).not.toMatch(/labelview|app.bsky.labeler.service/)
    },
  )

  it('opens Label catalog independently when Labeling activity is disabled', async () => {
    const pathname = profileTabPath(actor, 'label-values')
    const { router } = await renderProfileRoute(['labeling-activity'], pathname, true)
    expect(await screen.findByRole('link', { name: 'Label catalog' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('link', { name: 'Labeling activity' })).toBeNull()
    expect(router.state.location.pathname).toBe(pathname)
  })

  it('waits for labeler status before redirecting to the first available section', async () => {
    const pathname = profilePath(actor)
    const { router, client } = await renderProfileRoute(['feed', 'labels', 'labeled-posts'], pathname, 'pending')
    expect(router.state.location.pathname).toBe(pathname)

    client.setQueryData(queryKeys.labelerStatus(actor), true)

    await waitFor(() => expect(router.state.location.pathname).toBe(profileTabPath(actor, 'labeling-activity')))
  })

  it('has no available section for a regular account when only activity is enabled', async () => {
    const tabs = PROFILE_TABS.filter((tab) => tab.id !== 'labeling-activity').map((tab) => tab.id)
    const { router } = await renderProfileRoute(tabs, profilePath(actor), false)
    expect(await screen.findByText('No profile sections are available.')).toBeVisible()
    expect(router.state.location.pathname).toBe(profilePath(actor))
  })

  it('explains that no sections are available when every section is disabled', async () => {
    const { router: memoryRouter } = await renderProfileRoute(
      PROFILE_TABS.map((tab) => tab.id),
      profilePath(actor),
    )

    expect(await screen.findByText('No profile sections are available.')).toBeVisible()
    expect(memoryRouter.state.location.pathname).toBe(profilePath(actor))
  })
})

describe('generated social links', () => {
  it.each(actors)('preserves %s when its social profile, post, or list URL is pasted back', (actor) => {
    const listUri = `at://${actor}/app.bsky.graph.list/test:list`
    const postUri = `at://${actor}/app.bsky.feed.post/test:post`
    const paths = [
      socialProfilePath(actor),
      socialPostPath(actor, 'test:post'),
      socialListPath(actor, 'test:list'),
      socialPathForAtUri(listUri)!,
      socialPathForAtUri(postUri)!,
    ]

    for (const app of SOCIAL_APPS) {
      for (const path of paths) {
        expect(normalizeActorInput(`${app.origin}${path}`)).toBe(actor)
      }
    }
  })

  it('preserves the configured opt-out DID in the FAQ link', () => {
    const actor = 'did:web:example.com%3A8443'
    vi.stubGlobal('__SKYTRACE_CONFIG__', { blockTargetDid: actor })
    render(<FaqPage />)

    const href = screen.getByRole('link', { name: "SkyTrace's Bluesky account" }).getAttribute('href')!

    expect(normalizeActorInput(href)).toBe(actor)
  })
})
