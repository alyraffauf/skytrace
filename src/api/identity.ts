import { ComAtprotoSyncGetRepoStatus } from '@atcute/atproto'
import { AppBskyActorProfile } from '@atcute/bluesky'
import { defs, getPdsEndpoint, isAtprotoWebDid, isPlcDid, webDidToDocumentUrl } from '@atcute/identity'
import { isDid, isHandle, type Did } from '@atcute/lexicons/syntax'
import { BlueMicrocosmIdentityResolveMiniDoc } from '@atcute/microcosm'
import { blobCid } from '../lib/subject'
import { clientFor, ReadableError, ServiceUnavailableError, slingshot } from './clients'
import { readRecord } from './records'

const INVALID_HANDLE = 'handle.invalid'

export type Account = {
  did: Did
  handle: string
  pds: string
  displayName?: string
  description?: string
  pronouns?: string
  website?: string
  avatarCid?: string
  bannerCid?: string
  /** Why the repository is not active, when it is not. Absent for active or unknown. */
  status?: RepoStatus
  /**
   * Whether the profile self-labels `!no-unauthenticated`, asking apps not to show it to logged-out
   * viewers. Undefined when the profile could not be read, so nobody can tell.
   */
  noUnauthenticated?: boolean
}

export type RepoStatus = 'takendown' | 'suspended' | 'deactivated' | 'deleted'

const REPO_STATUSES: readonly string[] = ['takendown', 'suspended', 'deactivated', 'deleted']

/**
 * The repository's state, from its own PDS: a PDS that no longer has the repository at all means
 * the account was deleted. Unknown when the PDS cannot be asked.
 */
async function getRepoStatus(pds: string, did: Did): Promise<RepoStatus | undefined> {
  // Optional detail from a server that may be slow or gone, so it gets less time than the pages need.
  const response = await clientFor(pds, new URL(pds).host, { timeoutMs: 5_000 }).call(ComAtprotoSyncGetRepoStatus, {
    params: { did },
  })
  if (!response.ok) return response.data.error === 'RepoNotFound' ? 'deleted' : undefined
  const { active, status } = response.data
  return !active && status && REPO_STATUSES.includes(status) ? (status as RepoStatus) : undefined
}

/** Resolves a handle or DID to its verified identity and public profile. */
export async function getAccount(actor: string): Promise<Account> {
  const identity = await resolveIdentity(actor)
  // A missing or unverifiable profile reads as none. One that cannot be read reads as unknown
  // (`undefined`), so its self-labels count as unknown too; an outage fails the lookup.
  const [profile, status] = await Promise.all([
    readRecord(`at://${identity.did}/app.bsky.actor.profile/self`, AppBskyActorProfile.mainSchema).catch(
      (error: unknown) => {
        if (error instanceof ServiceUnavailableError) throw error
        return undefined
      },
    ),
    getRepoStatus(identity.pds, identity.did).catch(() => undefined),
  ])
  return {
    ...identity,
    status,
    displayName: profile?.displayName || undefined,
    description: profile?.description || undefined,
    pronouns: profile?.pronouns || undefined,
    website: profile?.website && /^https?:\/\//.test(profile.website) ? profile.website : undefined,
    avatarCid: profile?.avatar && blobCid(profile.avatar),
    bannerCid: profile?.banner && blobCid(profile.banner),
    noUnauthenticated:
      profile === undefined
        ? undefined
        : profile?.labels?.$type === 'com.atproto.label.defs#selfLabels' &&
          profile.labels.values.some((label) => label.val === '!no-unauthenticated'),
  }
}

async function resolveIdentity(actor: string): Promise<Pick<Account, 'did' | 'handle' | 'pds'>> {
  if (!isDid(actor) && !isHandle(actor)) throw new ReadableError(`“${actor}” is not a handle or DID.`)
  const response = await slingshot.call(BlueMicrocosmIdentityResolveMiniDoc, { params: { identifier: actor } })
  if (response.ok) return { did: response.data.did, handle: response.data.handle, pds: response.data.pds }
  // Slingshot refuses DIDs whose handle fails verification, but their DID document still names the PDS.
  const pds = isDid(actor) ? getPdsEndpoint(await getDidDocument(actor)) : undefined
  if (!pds) throw new ReadableError(`No account found for “${actor}”.`)
  return { did: actor as Did, handle: INVALID_HANDLE, pds }
}

async function getDidDocument(did: Did): Promise<defs.DidDocument> {
  const url = isPlcDid(did) ? `https://plc.directory/${did}` : isAtprotoWebDid(did) ? webDidToDocumentUrl(did) : null
  if (!url) throw new Error(`Unsupported DID method: ${did}`)
  const result = defs.didDocument['~standard'].validate(await fetchJson(url))
  if (result instanceof Promise || result.issues || result.value.id !== did) {
    throw new Error(`Invalid DID document for ${did}`)
  }
  return result.value
}

type HandleSpan = { handle: string; since?: string }
type IdentityHistory = { createdAt?: string; handles: HandleSpan[] }

/** Lists every handle the DID has claimed, oldest first, from the PLC audit log or did:web document. */
export async function getIdentityHistory(did: Did): Promise<IdentityHistory> {
  if (isPlcDid(did)) return parsePlcAuditLog(await fetchJson(`https://plc.directory/${did}/log/audit`))
  const document = await getDidDocument(did)
  // As in a PLC operation, the first `at://` alias is the handle; any others are not.
  return {
    handles: (document.alsoKnownAs ?? [])
      .flatMap(handleFromAlias)
      .slice(0, 1)
      .map((handle) => ({ handle })),
  }
}

export type HandleEntry = {
  handle: string
  /** `current` is the verified handle; `unverified` is the newest claim when verification fails. */
  status: 'current' | 'unverified' | 'past'
  since?: string
  until?: string
}

/**
 * Every handle the account has used, newest first, each with the dates it was in use.
 * `currentHandle` is the verified handle from identity resolution, which settles which entry is current.
 */
export function handleTimeline(spans: HandleSpan[], currentHandle: string): HandleEntry[] {
  const entries: HandleEntry[] = spans.map((span, index) => ({
    handle: span.handle,
    status: 'past',
    since: span.since,
    until: spans[index + 1]?.since,
  }))
  const latest = entries.at(-1)
  if (currentHandle === INVALID_HANDLE) {
    if (latest) latest.status = 'unverified'
  } else if (latest?.handle.toLowerCase() === currentHandle.toLowerCase()) {
    latest.status = 'current'
  } else {
    entries.push({ handle: currentHandle, status: 'current' })
  }
  return entries.toReversed()
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The handle a PLC operation claims. Genesis operations from 2022 used a bare `handle` field before `alsoKnownAs` existed. */
function handleOf(operation: Record<string, unknown>) {
  const aliases = Array.isArray(operation.alsoKnownAs) ? operation.alsoKnownAs : []
  return aliases.flatMap(handleFromAlias)[0] ?? (typeof operation.handle === 'string' ? operation.handle : undefined)
}

/** Reads handle history from a PLC audit log, skipping nullified operations and entries without the expected shape. */
export function parsePlcAuditLog(log: unknown): IdentityHistory {
  if (!Array.isArray(log)) throw new Error('PLC audit log is not a list')
  const entries = log.filter(
    (entry): entry is { createdAt: string; operation: Record<string, unknown> } =>
      isObject(entry) && typeof entry.createdAt === 'string' && isObject(entry.operation) && !entry.nullified,
  )
  const handles: HandleSpan[] = []
  for (const entry of entries) {
    const handle = handleOf(entry.operation)
    if (handle && handle !== handles.at(-1)?.handle) handles.push({ handle, since: entry.createdAt })
  }
  return { createdAt: entries[0]?.createdAt, handles }
}

/** The handle in an `at://` alias, or nothing for any other alias or an empty one. Handles are case-insensitive. */
const handleFromAlias = (alias: unknown) =>
  typeof alias === 'string' && alias.startsWith('at://') && alias.length > 'at://'.length
    ? [alias.slice('at://'.length).toLowerCase()]
    : []

/** JSON from a DID's host. A host that cannot be reached or fails as a whole is an outage, as with the clients. */
async function fetchJson(url: string | URL): Promise<unknown> {
  const host = new URL(url).host
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => {
    throw new ServiceUnavailableError(host)
  })
  if (response.status >= 500) throw new ServiceUnavailableError(host)
  if (!response.ok) throw new Error(`${response.status} from ${host}`)
  return response.json()
}
