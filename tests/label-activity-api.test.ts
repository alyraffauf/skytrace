import { expect, it, vi } from 'vitest'
import { LabelviewClient } from '../src/data/api/labelview'
import { jsonResponse } from './testUtils'

const did = 'did:plc:p2cxrw3ank4dzs55mpm6ohq4'
const index = new LabelviewClient('https://custom.example', 15000)
const subject = 'did:web:example.com'
const event = {
  id: 43,
  upstreamSequence: 42,
  batchPosition: 0,
  signature: { $bytes: 'AQID' },
  rawLabel: { $bytes: 'oA' },
  receivedAt: '2026-10-21T10:01:00Z',
  labelerDid: did,
  subjectUri: subject,
  value: 'example',
  createdAt: '2026-10-21T10:00:00Z',
  negated: true,
}

it('reads applications and removals from Labelview and follows its opaque cursor', async () => {
  const token = 'next/+='
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    expect(url.origin + url.pathname).toBe('https://custom.example/xrpc/town.aly.labelview.getLabelerEvents')
    expect(url.searchParams.get('labeler')).toBe(did)
    const cursor = url.searchParams.get('cursor')
    if (cursor === null) return jsonResponse({ events: [event, { ...event, labelerDid: subject }], cursor: token })
    expect(cursor).toBe(token)
    return jsonResponse({ events: [{ ...event, id: 42, negated: false }] })
  })
  vi.stubGlobal('fetch', fetchMock)
  const first = await index.activity(did)
  expect(first.items[0]).toMatchObject({ id: '43', subject, sourceDid: did, value: 'example', negated: true })
  expect(first.items[1].kind).toBe('unavailable')
  const last = await index.activity(did, first.cursor)
  expect(last.items[0]).toMatchObject({ id: '42', negated: false })
  expect(last.cursor).toBeUndefined()
})

it('distinguishes an unindexed labeler from an unavailable service', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'LabelerNotFound' }, 404))
      .mockResolvedValueOnce(jsonResponse({ error: 'InternalServerError' }, 500)),
  )
  expect(await index.activity(did)).toEqual({ items: [] })
  await expect(index.activity(did)).rejects.toThrow()
})

it('sends repeated issuer filters and the requested direction on subject continuations', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      expect(url.searchParams.getAll('labeler')).toEqual([did, subject])
      expect(url.searchParams.get('reverse')).toBe('true')
      expect(url.searchParams.get('cursor')).toBe('next/+=')
      return jsonResponse({ events: [event, { ...event, id: 42, labelerDid: 'did:web:unrelated.example' }] })
    }),
  )
  const page = await index.subjectEvents(subject, 'next/+=', undefined, { labeler: [did, subject], reverse: true })
  expect(page.items[0]).toMatchObject({ kind: 'labelEvent' })
  expect(page.items[1]).toMatchObject({ kind: 'unavailable' })
})

it('retains record query options across opaque cursors and rejects unrelated records', async () => {
  const collection = 'example.custom.widget'
  const params = { did, collection, includeDeleted: true, reverse: true, limit: 1 } as const
  const record = {
    uri: `at://${did}/${collection}/one`,
    did,
    collection,
    rkey: 'one',
    latestLabelAt: event.createdAt,
    deleted: true,
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      expect(url.pathname).toBe('/xrpc/town.aly.labelview.getLabeledRecords')
      for (const [key, value] of Object.entries(params)) expect(url.searchParams.get(key)).toBe(String(value))
      const cursor = url.searchParams.get('cursor')
      if (!cursor) return jsonResponse({ records: [record], cursor: 'continue/+=' })
      expect(cursor).toBe('continue/+=')
      return jsonResponse({ records: [{ ...record, did: subject }] })
    }),
  )
  const first = await index.labeledRecords(params)
  expect(first.items).toEqual([record])
  await expect(index.labeledRecords({ ...params, cursor: first.cursor })).rejects.toThrow('unrelated record')
})
