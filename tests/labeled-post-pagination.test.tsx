import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { LabeledPostsPage } from '../src/pages/profile/LabeledPostsPage'
import { PublicDataService } from '../src/data/publicData'
import { queryKeys } from '../src/data/queryKeys'
import type { LabeledPost } from '../src/types'
import { createTestQueryClient, jsonResponse, repositoryRecord } from './testUtils'

it('keeps observing after a fast empty page so older labeled posts can load', async () => {
  vi.useFakeTimers()
  const observers = new Set<{ callback: IntersectionObserverCallback; disconnect: () => void }>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(public callback: IntersectionObserverCallback) {}
      observe() {
        observers.add(this)
      }
      disconnect() {
        observers.delete(this)
      }
    },
  )
  const client = createTestQueryClient()
  const service = new PublicDataService(client)
  const did = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz'
  client.setQueryData(queryKeys.profileView(did), {
    kind: 'actorProfile',
    identity: { kind: 'actorIdentity', did, handle: 'atproto.com', pds: 'https://pds.example' },
    hasNoUnauthenticatedSelfLabel: false,
  })
  client.setQueryData(queryKeys.labelDefinitions(did), [])
  const olderPost: LabeledPost = {
    kind: 'labeledPost',
    post: {
      kind: 'post',
      uri: `at://${did}/app.bsky.feed.post/older`,
      author: { kind: 'actorReference', did },
      createdAt: '2025-08-29T04:30:05Z',
      text: 'Older labeled post',
      facets: [],
    },
    labels: [
      {
        kind: 'labelEvent',
        id: 'older-label',
        sourceDid: did,
        subject: `at://${did}/app.bsky.feed.post/older`,
        value: 'bot',
        negated: false,
        createdAt: '2025-08-29T04:30:05Z',
      },
    ],
  }
  const cursor = 'next'
  const load = vi
    .spyOn(service.labeledPosts, 'indexedPage')
    .mockResolvedValueOnce({ items: [], cursor })
    .mockResolvedValueOnce({ items: [], cursor: 'older' })
    .mockResolvedValueOnce({ items: [olderPost] })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Routes>
          <Route
            element={
              <Outlet context={{ profile: { identity: { did }, hasNoUnauthenticatedSelfLabel: false }, service }} />
            }
          >
            <Route index element={<LabeledPostsPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(observers.size).toBe(1)
  await act(async () => {
    for (const observer of observers)
      observer.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      )
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(load).toHaveBeenCalledTimes(2)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(observers.size).toBe(1)
  await act(async () => {
    for (const observer of observers)
      observer.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      )
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(screen.getByText('Older labeled post')).toBeVisible()
  expect(screen.getByText('Bot')).toBeVisible()
  expect(screen.queryByText('No labeled posts found')).not.toBeInTheDocument()
  expect(observers.size).toBe(0)
  expect(load).toHaveBeenCalledTimes(3)
})

it('shows an error instead of an empty result when a post label history repeats a cursor', async () => {
  const client = createTestQueryClient()
  const service = new PublicDataService(client)
  const did = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz'
  const postUri = `at://${did}/app.bsky.feed.post/3busy`
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (url.pathname.endsWith('getLabeledRecords'))
        return jsonResponse({
          records: [
            {
              uri: postUri,
              did,
              collection: 'app.bsky.feed.post',
              rkey: '3busy',
              latestLabelAt: '2026-01-01T00:00:00Z',
            },
          ],
        })
      if (url.hostname === 'slingshot.aly.town')
        return jsonResponse({
          ...repositoryRecord(postUri, {
            $type: 'app.bsky.feed.post',
            text: 'Busy post',
            createdAt: '2026-01-01T00:00:00Z',
          }),
        })
      return jsonResponse({ events: [], cursor: 'repeated' })
    }),
  )
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Routes>
          <Route
            element={
              <Outlet
                context={{
                  profile: {
                    identity: { did, handle: 'atproto.com', pds: 'https://pds.example' },
                    hasNoUnauthenticatedSelfLabel: false,
                  },
                  service,
                }}
              />
            }
          >
            <Route index element={<LabeledPostsPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )

  expect(await screen.findByText("Couldn't load labeled posts")).toBeVisible()
  expect(screen.queryByText('No labeled posts found')).not.toBeInTheDocument()
  expect(screen.queryByText('Busy post')).not.toBeInTheDocument()
})
