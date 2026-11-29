import { ClientResponseError, ok } from '@atcute/client'
import * as v from '@atcute/lexicons/validations'
import { paginationRequests } from '../runtime/requestScheduler'
import { accountLabelSubjects } from '../labels/accountLabelSubjects'
import {
  parseResourceUri,
  isCanonicalResourceUri,
  isDid,
  isCid,
  isGenericUri,
  type GenericUri,
} from '@atcute/lexicons/syntax'
import { PublicDataValidationError } from '../validationError'
import { deadlineSignal } from '../../lib/abort'
import type { ActorIdentity, LabelEvent, Page, UnavailableItem } from '../../types'
import { clientFor } from './client'

import {
  TownAlyLabelviewGetLabelerValues as LabelerValues,
  TownAlyLabelviewGetLabelTargets as LabelTargets,
  TownAlyLabelviewGetLabelerEvents as LabelerEvents,
  TownAlyLabelviewGetLabeledRecords as LabeledRecords,
  TownAlyLabelviewGetRepoCollections as RepoCollections,
  TownAlyLabelviewGetSubjectEvents as SubjectEvents,
} from '../../lexicons/labelview'

// Validate events individually so a malformed row does not hide the rest of its page.
const eventPageOutput = {
  ...LabelerEvents.mainSchema.output,
  schema: v.object({ ...LabelerEvents.mainSchema.output.schema.shape, events: v.array(v.unknown()) }),
}
const getLabelerEvents = v.query(LabelerEvents.mainSchema.nsid, {
  ...LabelerEvents.mainSchema,
  output: eventPageOutput,
})
const getSubjectEvents = v.query(SubjectEvents.mainSchema.nsid, {
  ...SubjectEvents.mainSchema,
  output: {
    ...SubjectEvents.mainSchema.output,
    schema: v.object({ ...SubjectEvents.mainSchema.output.schema.shape, events: v.array(v.unknown()) }),
  },
})

type EventPage = Page<LabelEvent | UnavailableItem>

function decodeEvents(
  page: { events: unknown[]; cursor?: string },
  pageCursor: string | undefined,
  accepts: (event: LabelEvent) => boolean,
): EventPage {
  const items = page.events.map((raw, index): LabelEvent | UnavailableItem => {
    const parsed = v.safeParse(LabelerEvents.labelEventSchema, raw)
    if (
      parsed.ok &&
      isGenericUri(parsed.value.subjectUri) &&
      (parsed.value.subjectCid === undefined || isCid(parsed.value.subjectCid))
    ) {
      const event = parsed.value
      const label: LabelEvent = {
        kind: 'labelEvent',
        id: String(event.id),
        sourceDid: event.labelerDid,
        subject: parsed.value.subjectUri,
        subjectCid: parsed.value.subjectCid,
        value: event.value,
        createdAt: event.createdAt,
        expiresAt: event.expiresAt,
        negated: event.negated,
      }
      if (accepts(label)) return label
    }
    return {
      kind: 'unavailable',
      id: `invalid:${pageCursor ?? 'first'}:${index}`,
      reason: 'This label event is malformed.',
    }
  })
  return { items, cursor: page.cursor || undefined }
}

export class LabelviewClient {
  private readonly client
  constructor(
    readonly origin: string,
    private readonly timeoutMs: number,
  ) {
    this.client = clientFor(origin)
  }

  private request<T>(load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) {
    return paginationRequests.run(() => load(deadlineSignal(signal, this.timeoutMs)), signal)
  }

  async activity(did: ActorIdentity['did'], cursor?: string, signal?: AbortSignal): Promise<EventPage> {
    try {
      const page = await this.request(
        (signal) => ok(this.client.call(getLabelerEvents, { params: { labeler: did, cursor }, signal })),
        signal,
      )
      return decodeEvents(page, cursor, (event) => event.sourceDid === did)
    } catch (error) {
      if (
        cursor === undefined &&
        error instanceof ClientResponseError &&
        error.status === 404 &&
        error.error === 'LabelerNotFound'
      )
        return { items: [] }
      throw error
    }
  }

  async subjectEvents(
    subject: GenericUri,
    cursor?: string,
    signal?: AbortSignal,
    filters: Pick<SubjectEvents.$params, 'labeler' | 'reverse'> = {},
  ): Promise<EventPage> {
    const page = await this.request(
      (signal) => ok(this.client.call(getSubjectEvents, { params: { subject, cursor, ...filters }, signal })),
      signal,
    )
    const subjects = isDid(subject) ? accountLabelSubjects(subject) : [subject]
    const labelers = new Set(filters.labeler)
    return decodeEvents(
      page,
      cursor,
      (event) => subjects.includes(event.subject) && (labelers.size === 0 || labelers.has(event.sourceDid)),
    )
  }

  async recordHistory(uri: GenericUri, signal?: AbortSignal): Promise<EventPage['items']> {
    const labels: EventPage['items'] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await this.subjectEvents(uri, cursor, signal)
      labels.push(...page.items)
      cursor = page.cursor
      if (cursor && seen.has(cursor)) throw new PublicDataValidationError('labelview repeated a record history cursor.')
      if (cursor) seen.add(cursor)
    } while (cursor)
    return labels
  }

  async labelerValues(labeler: ActorIdentity['did'], cursor?: string, signal?: AbortSignal) {
    const page = await this.request(
      (signal) => ok(this.client.call(LabelerValues.mainSchema, { params: { labeler, cursor }, signal })),
      signal,
    )
    return { items: page.values, cursor: page.cursor || undefined }
  }

  async labelTargets(params: LabelTargets.$params, signal?: AbortSignal) {
    const page = await this.request(
      (signal) => ok(this.client.call(LabelTargets.mainSchema, { params, signal })),
      signal,
    )
    return { items: page.targets, cursor: page.cursor || undefined }
  }

  async repoCollections(params: RepoCollections.$params, signal?: AbortSignal) {
    const page = await this.request(
      (signal) => ok(this.client.call(RepoCollections.mainSchema, { params, signal })),
      signal,
    )
    return page.collections
  }

  async labeledRecords(params: LabeledRecords.$params, signal?: AbortSignal) {
    const page = await this.request(
      (signal) => ok(this.client.call(LabeledRecords.mainSchema, { params, signal })),
      signal,
    )
    const items = page.records.map((record) => {
      if (!isCanonicalResourceUri(record.uri))
        throw new PublicDataValidationError('labelview returned an invalid record URI.')
      const { repo, collection, rkey, fragment } = parseResourceUri(record.uri)
      if (
        repo !== params.did ||
        repo !== record.did ||
        !rkey ||
        rkey !== record.rkey ||
        fragment ||
        collection !== record.collection ||
        (params.collection && collection !== params.collection)
      )
        throw new PublicDataValidationError('labelview returned an unrelated record.')
      return { ...record, uri: record.uri }
    })
    return { items, cursor: page.cursor || undefined }
  }
}
