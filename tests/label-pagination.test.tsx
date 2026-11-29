import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { AccountLabelsPage } from '../src/pages/profile/AccountLabelsPage'
import { PublicDataService } from '../src/data/publicData'
import { queryKeys } from '../src/data/queryKeys'
import type { LabelEvent } from '../src/types'
import { createTestQueryClient } from './testUtils'

const did = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz'
const key = [...queryKeys.profileTab(did, 'labels'), 'https://labelview.cute.haus']
const cursor = 'next'
const cached = { kind: 'unavailable' as const, id: 'cached', reason: 'Cached label row' }

function setup(options: { cached?: boolean } = { cached: true }) {
  const client = createTestQueryClient()
  const service = new PublicDataService(client)
  const observers = new Set<{ intersect(): void }>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      intersect() {
        this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      observe() {
        observers.add(this)
      }
      disconnect() {
        observers.delete(this)
      }
    },
  )
  if (options.cached)
    client.setQueryData(key, {
      pages: [
        { items: [cached], cursor },
        { items: [], cursor },
      ],
      pageParams: [undefined, cursor],
    })
  const load = vi.spyOn(service.labelview!, 'subjectEvents')
  function mount() {
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Routes>
            <Route element={<Outlet context={{ profile: { identity: { did } }, service }} />}>
              <Route index element={<AccountLabelsPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }
  return { client, load, mount, observers }
}

it('pauses pagination during refresh, retains cached labels after failure, and retries from the first page', async () => {
  const { client, load, mount, observers } = setup()
  let reject!: (error: Error) => void
  load
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    .mockResolvedValue({ items: [cached] })
  mount()
  expect(observers.size).toBe(1)
  await act(async () => {
    void client.invalidateQueries({ queryKey: key })
  })
  await waitFor(() => expect(observers.size).toBe(0))
  expect(screen.getByText('Cached label row')).toBeVisible()
  await act(async () => reject(new Error('Refresh failed')))
  expect(await screen.findByText("Couldn't refresh account labels")).toBeVisible()
  expect(screen.getByText('Cached label row')).toBeVisible()
  expect(observers.size).toBe(0)
  expect(load).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByText("Couldn't refresh account labels")).not.toBeInTheDocument())
  expect(load.mock.calls.map((call) => call[1])).toEqual([undefined, undefined])
})

it('announces loading and shows the shared initial error for account labels', async () => {
  const { load, mount } = setup({ cached: false })
  let reject!: (error: Error) => void
  load.mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail
      }),
  )
  mount()
  expect(screen.getByRole('status')).toHaveTextContent('Loading public records')
  await act(async () => reject(new Error('Label service explanation')))
  expect(await screen.findByRole('heading', { name: "Couldn't load account labels" })).toBeVisible()
  expect(screen.getByText('Try again in a moment.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
  expect(screen.queryByText('No account labels found')).not.toBeInTheDocument()
})

it('orders mixed pages and shows one row for repeated labels and unavailable records', async () => {
  const { client, load, mount, observers } = setup({ cached: false })
  const sourceDid = 'did:plc:ar7c4by46qjdydhdevvrndac'
  client.setQueryData(queryKeys.labelDefinitions(sourceDid), [])
  client.setQueryData(queryKeys.profileView(sourceDid), {
    kind: 'actorProfile',
    identity: { kind: 'actorIdentity', did: sourceDid, handle: 'labeler.example', pds: 'https://pds.example' },
    hasNoUnauthenticatedSelfLabel: false,
  })
  const event: LabelEvent = {
    kind: 'labelEvent' as const,
    id: 'shared-event',
    sourceDid,
    subject: did,
    value: 'shared-label',
    createdAt: '2026-01-01T00:00:00Z',
    negated: false,
  }
  const newer = { ...event, id: 'newer', value: 'newer-label', createdAt: '2026-02-01T00:00:00Z' }
  const older = { ...event, id: 'older', value: 'older-label', createdAt: '2025-12-01T00:00:00Z' }
  load
    .mockResolvedValueOnce({ items: [newer, event, cached], cursor })
    .mockResolvedValueOnce({ items: [older, event, cached] })
  mount()
  await waitFor(() => expect(observers.size).toBe(1))
  act(() => {
    for (const observer of observers) observer.intersect()
  })
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(client.getQueryData<{ pages: unknown[] }>(key)?.pages).toHaveLength(2))
  expect(screen.getAllByText('shared-label')).toHaveLength(1)
  const rows = screen.getAllByRole('article')
  expect(rows[0]).toHaveTextContent('newer-label')
  expect(rows[1]).toHaveTextContent('shared-label')
  expect(rows[2]).toHaveTextContent('older-label')
  expect(screen.getAllByText('Cached label row')).toHaveLength(1)
  expect(
    rows[2].compareDocumentPosition(screen.getByText('Cached label row')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})
