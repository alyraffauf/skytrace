import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { LabelValue } from '../src/components/labels/LabelValue'
import { LabelPage } from '../src/pages/LabelPage'
import { queryKeys } from '../src/data/queryKeys'
import { did, identity, profile } from './actorFixtures'
import { createTestQueryClient, jsonResponse } from './testUtils'

it.each([
  [did, did],
  ['did:web:example.com:user%2Fname', 'did:web:example.com:user%2Fname'],
  [identity.handle, did],
] as const)('opens a label by issuer %s and exact raw value', async (actor, issuer) => {
  const origin = 'https://index.example'
  const value = 'raw/+&value'
  vi.stubGlobal('__SKYTRACE_CONFIG__', { labelviewUrl: origin })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (url.origin !== origin) return jsonResponse({ error: 'RecordNotFound' }, 404)
      expect(url.origin + url.pathname).toBe(origin + '/xrpc/town.aly.labelview.getLabelTargets')
      expect(url.searchParams.get('labeler')).toBe(issuer)
      expect(url.searchParams.get('value')).toBe(value)
      expect(url.searchParams.getAll('type')).toEqual(['account'])
      expect(url.searchParams.getAll('collection')).toEqual(['app.bsky.feed.post', 'app.bsky.graph.list'])
      return jsonResponse({
        targets: [did, `at://${did}/app.bsky.feed.post/test`, `at://${did}/app.bsky.graph.list/test`].map(
          (subject) => ({ subject, latestActivityAt: '2026-11-01T00:00:00Z' }),
        ),
      })
    }),
  )
  const client = createTestQueryClient()
  client.setQueryData(queryKeys.identity(identity.handle), identity)
  client.setQueryData(queryKeys.profileVisibility(did, undefined, []), { visible: true, profile })
  client.setQueryData(queryKeys.profileView(did), profile)
  client.setQueryData(queryKeys.labelDefinitions(issuer), [])
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[actor === issuer ? '/' : `/label/${actor}?value=${encodeURIComponent(value)}`]}>
        <Routes>
          <Route index element={<LabelValue issuer={issuer} value={value} displayName="Display name" />} />
          <Route path="label/:issuer" element={<LabelPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  if (actor === issuer) fireEvent.click(screen.getByRole('link', { name: 'Display name' }))
  expect(await screen.findByRole('link', { name: 'Label catalog' })).toHaveAttribute(
    'href',
    `/profile/${encodeURIComponent(issuer)}/label-values`,
  )
  expect(await screen.findByRole('button', { name: `Open links for ${did}` })).toBeVisible()
  expect(screen.getByRole('button', { name: `Open links for at://${did}/app.bsky.feed.post/test` })).toBeVisible()
  expect(screen.getByRole('button', { name: `Open links for at://${did}/app.bsky.graph.list/test` })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Account label history' })).toHaveAttribute(
    'href',
    '/profile/' + encodeURIComponent(did) + '/labels',
  )
  expect(screen.getAllByText(/^Label applied/)).toHaveLength(2)
  expect(screen.queryByRole('combobox')).toBeNull()
})
