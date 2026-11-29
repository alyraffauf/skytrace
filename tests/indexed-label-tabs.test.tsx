import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AccountLabelsPage } from '../src/pages/profile/AccountLabelsPage'
import { LabelerValuesPage } from '../src/pages/profile/LabelerValuesPage'
import { LabeledPostsPage } from '../src/pages/profile/LabeledPostsPage'
import { LabelingActivityPage } from '../src/pages/profile/LabelingActivityPage'
import { did, profile } from './actorFixtures'
import { renderProfileTab } from './profileTestUtils'
import { jsonResponse, repositoryRecord } from './testUtils'

const origin = 'https://index.example'
const issuer = 'did:web:issuer.example'
const postUri = `at://${did}/app.bsky.feed.post/labeled`
const profileUri = `at://${did}/app.bsky.actor.profile/self`
const date = '2026-01-01T00:00:00Z'

function setup(handle: (method: string, params: URLSearchParams) => unknown) {
  vi.stubGlobal('__SKYTRACE_CONFIG__', { labelviewUrl: origin })
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      const method = url.pathname.split('.').at(-1)!
      calls.push(url.hostname + ':' + method)
      if (
        url.origin === origin ||
        (method === 'getRecordByUri' && url.searchParams.get('at_uri')?.startsWith(`at://${did}/app.bsky.feed.post/`))
      )
        return jsonResponse(handle(method, url.searchParams))
      return jsonResponse({ error: 'RecordNotFound' }, 404)
    }),
  )
  return calls
}

function event(subjectUri: string, id = 1) {
  return {
    id,
    upstreamSequence: 100,
    batchPosition: 0,
    receivedAt: date,
    subjectUri,
    labelerDid: issuer,
    value: 'example-label',
    negated: true,
    createdAt: date,
  }
}

it('links undeclared and system values from consecutive catalog pages for the selected labeler', async () => {
  let intersect: (() => void) | undefined
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void) {}
      observe() {
        intersect = () => this.callback([{ isIntersecting: true }])
      }
      disconnect() {
        intersect = undefined
      }
    },
  )
  const cursors: Array<string | null> = []
  setup((method, params) => {
    expect(method).toBe('getLabelerValues')
    expect(params.get('labeler')).toBe(did)
    const cursor = params.get('cursor')
    cursors.push(cursor)
    if (cursor === 'older') return { values: [{ value: '!warn', latestActivityAt: date }] }
    return { values: [{ value: 'undeclared', latestActivityAt: date }], cursor: 'older' }
  })
  renderProfileTab(<LabelerValuesPage />, profile)
  const path = `/label/${encodeURIComponent(did)}?value=`
  expect(await screen.findByRole('link', { name: 'undeclared' })).toHaveAttribute('href', path + 'undeclared')
  expect(intersect).toBeDefined()
  act(() => intersect?.())
  expect(await screen.findByRole('link', { name: '!warn' })).toHaveAttribute('href', path + '%21warn')
  expect(screen.getByRole('link', { name: 'undeclared' })).toBeVisible()
  expect(cursors).toEqual([null, 'older'])
})

it('reads account and profile-record labels from the configured index', async () => {
  const calls = setup((method, params) => {
    expect(method).toBe('getSubjectEvents')
    expect(params.get('subject')).toBe(did)
    return { events: [event(profileUri), { ...event(did, 2), value: 'account-only' }] }
  })
  renderProfileTab(<AccountLabelsPage />, profile)
  expect(await screen.findByText('example-label')).toBeVisible()
  expect(screen.getByText('account-only')).toBeVisible()
  expect(calls.some((call) => call.endsWith(':queryLabels'))).toBe(false)
})

it('keeps paging through an empty indexed account-label page without showing an empty result', async () => {
  const observe = vi.fn()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = observe
      disconnect() {}
    },
  )
  const calls = setup(() => ({ events: [], cursor: 'older' }))
  renderProfileTab(<AccountLabelsPage />, profile)
  await waitFor(() => expect(observe).toHaveBeenCalled())
  expect(calls).toContain('index.example:getSubjectEvents')
  expect(screen.queryByRole('heading', { name: 'No indexed account labels found' })).toBeNull()
})

it('hydrates indexed posts, follows per-post history cursors, and excludes other record versions', async () => {
  const record = repositoryRecord(postUri, { $type: 'app.bsky.feed.post', createdAt: date, text: 'A labeled post' })
  const calls = setup((method, params) => {
    if (method === 'getLabeledRecords') {
      expect(params.get('did')).toBe(did)
      expect(params.get('collection')).toBe('app.bsky.feed.post')
      return {
        records: [{ uri: postUri, did, collection: 'app.bsky.feed.post', rkey: 'labeled', latestLabelAt: date }],
      }
    }
    if (method === 'getRecordByUri') return record
    expect(method).toBe('getSubjectEvents')
    expect(params.get('subject')).toBe(postUri)
    if (params.get('cursor') === 'older')
      return {
        events: [
          {
            ...event(postUri, 2),
            value: 'different-version',
            subjectCid: 'bafyreicdwixhubhirckrrt7mqcoiq4u47b7quxlm24r547qcth4bc2ubq4',
          },
        ],
      }
    return { events: [{}, { ...event(postUri), subjectCid: record.cid }], cursor: 'older' }
  })
  renderProfileTab(<LabeledPostsPage />, profile)
  expect(await screen.findByText('A labeled post')).toBeVisible()
  expect(screen.getByText('example-label')).toBeVisible()
  expect(screen.queryByText('different-version')).toBeNull()
  expect(screen.getByText('Some label events are unavailable.')).toBeVisible()
  expect(calls.filter((call) => call.endsWith(':getSubjectEvents'))).toHaveLength(2)
  expect(calls.some((call) => call.endsWith(':listRecords'))).toBe(false)
})

it('keeps both posts visible when one has only malformed label events', async () => {
  const otherUri = `at://${did}/app.bsky.feed.post/other`
  setup((method, params) => {
    if (method === 'getLabeledRecords')
      return {
        records: [postUri, otherUri].map((uri) => ({
          uri,
          did,
          collection: 'app.bsky.feed.post',
          rkey: uri.split('/').at(-1),
          latestLabelAt: date,
        })),
      }
    if (method === 'getRecordByUri') {
      const uri = params.get('at_uri') === postUri ? postUri : otherUri
      return repositoryRecord(uri, {
        $type: 'app.bsky.feed.post',
        createdAt: date,
        text: uri === postUri ? 'First post' : 'Second post',
      })
    }
    return { events: params.get('subject') === postUri ? [{}] : [event(otherUri)] }
  })
  renderProfileTab(<LabeledPostsPage />, profile)
  expect(await screen.findByText('First post')).toBeVisible()
  expect(screen.getByText('Second post')).toBeVisible()
  expect(screen.getByText('example-label')).toBeVisible()
  expect(screen.getAllByText('Some label events are unavailable.')).toHaveLength(1)
})

it('renders a removal and an unavailable activity row through the configured service', async () => {
  setup(() => ({
    events: [
      { ...event(`at://${issuer}/app.bsky.actor.profile/self`), labelerDid: did },
      { ...event(`at://${did}/example.custom.widget/item`, 2), labelerDid: did, value: 'custom-widget-label' },
      {},
    ],
  }))
  renderProfileTab(<LabelingActivityPage />, profile)
  expect(await screen.findByText('Removed by')).toBeVisible()
  expect(screen.queryByText('custom-widget-label')).toBeNull()
  expect(screen.getByRole('link', { name: 'AT Protocol @atproto.com' })).toHaveAttribute(
    'href',
    `/profile/${encodeURIComponent(did)}`,
  )
  expect(screen.getByText('This label event is malformed.')).toBeVisible()
})

it('retries the indexed posts query after an outage', async () => {
  let offline = true
  setup(() => {
    if (offline) throw new TypeError('Failed to fetch')
    return { records: [] }
  })
  renderProfileTab(<LabeledPostsPage />, profile)
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.getAllByRole('alert')).toHaveLength(1)
  offline = false
  fireEvent.click(retry)
  expect(await screen.findByText('No indexed labeled posts found')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})
