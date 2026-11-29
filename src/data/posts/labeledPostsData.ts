import { recordVersionLabels } from '../../lib/labels/history'
import { ClientResponseError } from '@atcute/client'
import type { LabelviewClient } from '../api/labelview'
import type { ActorIdentity, LabeledPost, Page, RawRecord } from '../../types'
import type { PostDataService } from './postData'
import type { PublicDataCore } from '../publicDataCore'
import { runCancellableScan } from '../runtime/scanCancellation'

const LABELED_POST_BATCH_SIZE = 12

export class LabeledPostsDataService {
  constructor(
    private readonly core: PublicDataCore,
    private readonly posts: PostDataService,
  ) {}

  async indexedPage(
    index: LabelviewClient,
    identity: ActorIdentity,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<Page<LabeledPost>> {
    const page = await index.labeledRecords(
      { did: identity.did, collection: 'app.bsky.feed.post', limit: LABELED_POST_BATCH_SIZE, cursor },
      signal,
    )
    const rows = await runCancellableScan(signal, ({ signal, stop }) =>
      Promise.all(
        page.items.map(({ uri }) =>
          this.loadIndexedPost(index, { uri, identity, signal }).catch((error: unknown) => {
            stop(error)
            throw error
          }),
        ),
      ),
    )
    return { items: rows.filter((row) => row !== undefined), cursor: page.cursor }
  }

  private async loadIndexedPost(
    index: LabelviewClient,
    { uri, identity, signal }: { uri: RawRecord['uri']; identity: ActorIdentity; signal: AbortSignal },
  ): Promise<LabeledPost | undefined> {
    const record = await this.core.record(uri, signal).catch((error: unknown) => {
      if (error instanceof ClientResponseError && (error.status === 404 || error.error === 'RecordNotFound'))
        return undefined
      throw error
    })
    if (!record) return
    const post = await this.posts.loadFromRecord({ record, repository: identity, signal })
    if (post.kind === 'unavailable') return
    const history = await index.recordHistory(record.uri, signal)
    // Labelview enriches index entries asynchronously. The verified record determines which labels apply.
    const result = recordVersionLabels(history, record.cid)
    if (result.labels.length || result.hasUnavailableLabels) return { kind: 'labeledPost', post, ...result }
  }
}
