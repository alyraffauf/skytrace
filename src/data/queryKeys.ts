import type { ActorIdentity } from '../types'
export const queryKeys = {
  actorSuggestions: (query: string) => ['actorSuggestions', query] as const,
  accountDetails: (did: string) => ['accountDetails', did] as const,
  identity: (identifier: string) => ['identity', identifier] as const,
  profileView: (identifier: string) => ['actorProfileView', identifier] as const,
  record: (uri: string) => ['record', uri] as const,
  verificationRecord: (uri: string) => ['verificationRecord', uri] as const,
  listSummary: (uri: string | undefined) => ['listSummary', uri] as const,
  repositoryRecords: ({
    identity,
    collection,
    cursor,
    limit,
  }: {
    identity: ActorIdentity
    collection: string
    cursor?: string
    limit: number
  }) => ['repositoryRecords', identity.pds, identity.did, collection, cursor ?? null, limit] as const,
  blockedCount: (identity?: ActorIdentity) => ['blockedCount', identity?.pds ?? null, identity?.did ?? null] as const,
  blockedByCount: (did?: string) => ['blockedByCount', did ?? null] as const,
  listBlockCount: (uri?: string) => ['listBlockCount', uri ?? null] as const,
  profileVisibility: (identifier: string, targetDid: string | undefined, hiddenDids: readonly string[]) =>
    ['profileVisibility', identifier, targetDid ?? null, hiddenDids] as const,
  backlinks: ({
    subject,
    source,
    cursor,
    limit,
    did,
  }: {
    subject: string
    source: string
    cursor?: string
    limit?: number
    did?: string
  }) => ['backlinks', subject, source, cursor ?? null, limit ?? null, did ?? null] as const,
  labelerStatus: (did?: string) => ['labelerStatus', did ?? null] as const,
  labelDefinitions: (did: string) => ['labelDefinitions', did] as const,
  profileTab: (did: string, tab: string) => ['profileTab', did, tab] as const,
  labeledPosts: (did: string) => ['labeledPosts', did] as const,
  feed: (did: string) => ['feed', did] as const,
  listMembers: (uri: string) => ['listMembers', uri] as const,
  listMember: (listUri: string, membershipUri: string) => ['listMember', listUri, membershipUri] as const,
  listedOnMembership: (membershipUri: string, subjectDid: string, minimumBlocking?: number) =>
    ['listedOnMembership', membershipUri, subjectDid, minimumBlocking ?? null] as const,
  blockedByRecord: (uri: string | undefined, subjectDid: string) =>
    ['blockedByRecord', uri ?? null, subjectDid] as const,
  feedPost: (uri: string) => ['feedPost', uri] as const,
} as const
