import { describe, expect, it, vi } from 'vitest'
import type { ActorIdentity } from '../src/types'
import { createTestService, jsonResponse as response, repositoryRecord } from './testUtils'
import { LabelviewClient } from '../src/data/api/labelview'

const did = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz'
const identity: ActorIdentity = { kind: 'actorIdentity', did, handle: 'atproto.com', pds: 'https://pds.example' }

describe('labeled post data', () => {
  it('matches labels to the verified post version when the index CID is stale', async () => {
    const uri = `at://${did}/app.bsky.feed.post/3updated` as const
    const createdAt = '2026-10-21T10:00:00Z'
    const value = { $type: 'app.bsky.feed.post', text: 'Updated post', createdAt }
    const previous = repositoryRecord(uri, { ...value, text: 'Old post' })
    const current = repositoryRecord(uri, value)
    const index = new LabelviewClient('https://index.example', 15000)
    vi.spyOn(index, 'labeledRecords').mockResolvedValue({
      cursor: undefined,
      items: [
        { uri, did, collection: 'app.bsky.feed.post', rkey: '3updated', cid: previous.cid, latestLabelAt: createdAt },
      ],
    })
    const event = {
      kind: 'labelEvent',
      sourceDid: did,
      subject: uri,
      value: 'test',
      createdAt,
      negated: false,
    } as const
    vi.spyOn(index, 'recordHistory').mockResolvedValue([
      { ...event, id: 'current', subjectCid: current.cid },
      { ...event, id: 'previous', subjectCid: previous.cid },
      { ...event, id: 'any-version' },
    ])
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(current)),
    )

    const page = await createTestService().labeledPosts.indexedPage(index, identity)
    expect(page.items).toMatchObject([
      { post: { uri, cid: current.cid, text: value.text }, labels: [{ id: 'current' }, { id: 'any-version' }] },
    ])
  })
})
