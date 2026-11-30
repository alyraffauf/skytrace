import { encode } from '@atcute/cbor'
import { CODEC_DCBOR, create, toString } from '@atcute/cid'
import { ClientValidationError, ok } from '@atcute/client'
import type { Did, Nsid, ResourceUri } from '@atcute/lexicons'
import { is, type BaseSchema, type InferOutput } from '@atcute/lexicons/validations'
import { BlueMicrocosmRepoGetRecordByUri } from '@atcute/microcosm'
import { clientFor, slingshot, type Page } from './clients'

type StoredRecord<T> = { uri: string; value: T }

class InvalidRecordError extends Error {
  constructor(uri: string, reason: string) {
    super(`Record ${reason}: ${uri}`)
  }
}

/**
 * Whether a record's contents hash to the CID served with it. This catches a record altered or
 * corrupted after its CID was computed; a server that sends altered contents with a matching CID passes.
 */
async function matchesCid(value: unknown, cid: string | undefined) {
  if (!cid) return false
  try {
    return toString(await create(CODEC_DCBOR, encode(value))) === cid
  } catch {
    return false
  }
}

/**
 * Fetches one record through Slingshot and checks its URI, CID and schema. Resolves to null when
 * the record or its repository does not exist.
 */
export async function getRecord<S extends BaseSchema>(uri: string, schema: S): Promise<InferOutput<S> | null> {
  const response = await slingshot.call(BlueMicrocosmRepoGetRecordByUri, { params: { at_uri: uri as ResourceUri } })
  if (!response.ok && isMissing(response.data)) return null
  const record = ok(response)
  if (record.uri !== uri) throw new InvalidRecordError(uri, 'came back under another URI')
  if (!(await matchesCid(record.value, record.cid))) throw new InvalidRecordError(uri, 'does not match its CID')
  if (!is(schema, record.value)) throw new InvalidRecordError(uri, 'does not match its schema')
  return record.value as InferOutput<S>
}

/** Like `getRecord`, but a record that fails its checks reads as missing, for scans that skip what they cannot use. */
export async function readRecord<S extends BaseSchema>(uri: string, schema: S) {
  try {
    return await getRecord(uri, schema)
  } catch (error) {
    // A malformed CID or URI fails atcute's own response check before ours.
    if (error instanceof InvalidRecordError || error instanceof ClientValidationError) return null
    throw error
  }
}

type XrpcError = { error: string; message?: string }

/**
 * Whether a repository is gone: deleted, taken down, deactivated or suspended. Slingshot and some
 * PDSes report a missing repository as a bad request rather than by name.
 */
const isRepoGone = (error: XrpcError) =>
  ['RepoNotFound', 'RepoTakendown', 'RepoDeactivated', 'RepoSuspended'].includes(error.error) ||
  (error.error === 'InvalidRequest' && /could not find repo/i.test(error.message ?? ''))

const isMissing = (error: XrpcError) => error.error === 'RecordNotFound' || isRepoGone(error)

type ListRecordsRequest<S> = { pds: string; did: Did; collection: Nsid; schema: S; cursor?: string }

/**
 * Lists one page of a collection from the account's own PDS, skipping records that are not in the
 * requested repository and collection or that fail their CID or schema check. A repository that is
 * gone lists as empty.
 */
export async function listRecords<S extends BaseSchema>(
  request: ListRecordsRequest<S>,
): Promise<Page<StoredRecord<InferOutput<S>>>> {
  // `get` skips atcute's response validation, which would reject the whole page for one malformed
  // entry; each entry is checked here instead.
  const response = await clientFor(request.pds, new URL(request.pds).host).get('com.atproto.repo.listRecords', {
    params: { repo: request.did, collection: request.collection, limit: 100, cursor: request.cursor },
  })
  // A repository that is gone has no records left to list.
  if (!response.ok && isRepoGone(response.data)) return { items: [] }
  const { records, cursor } = ok(response)
  const prefix = `at://${request.did}/${request.collection}/`
  const checked = await Promise.all(
    (Array.isArray(records) ? records : []).map(async (record: { uri?: unknown; cid?: unknown; value?: unknown }) =>
      typeof record.uri === 'string' &&
      record.uri.startsWith(prefix) &&
      typeof record.cid === 'string' &&
      (await matchesCid(record.value, record.cid)) &&
      is(request.schema, record.value)
        ? [{ uri: record.uri, value: record.value as InferOutput<S> }]
        : [],
    ),
  )
  return { items: checked.flat(), cursor: typeof cursor === 'string' ? cursor : undefined }
}
