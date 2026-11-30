import { ok } from '@atcute/client'
import type { Did } from '@atcute/lexicons'
import { isDid } from '@atcute/lexicons/syntax'
import {
  TownAlyLabelviewGetLabeledRecords,
  TownAlyLabelviewGetLabelerEvents,
  TownAlyLabelviewGetLabelerValues,
  TownAlyLabelviewGetLabelTargets,
  TownAlyLabelviewGetSubjectEvents,
} from '../lexicons'
import { getLabelviewJson, labelview, type Page } from './clients'

export type LabelEvent = TownAlyLabelviewGetLabelerEvents.LabelEvent
type LabelValue = TownAlyLabelviewGetLabelerValues.LabelValue
type LabelTarget = TownAlyLabelviewGetLabelTargets.Target
type LabeledRecord = TownAlyLabelviewGetLabeledRecords.Record

const PAGE_SIZE = 50

/**
 * Every indexed label event on an account (DID and profile record) or a record, newest first. The
 * whole history is read, since a label's status depends on its oldest events as much as its newest.
 */
export async function getSubjectEvents(subject: string): Promise<LabelEvent[]> {
  const events: LabelEvent[] = []
  let cursor: string | undefined
  do {
    const page = await ok(
      labelview.call(TownAlyLabelviewGetSubjectEvents, {
        params: { subject: subject as `${string}:${string}`, limit: 200, cursor },
      }),
    )
    events.push(...page.events)
    cursor = page.cursor
  } while (cursor)
  return events
}

export async function getLabelerEvents(labeler: Did, cursor?: string): Promise<Page<LabelEvent>> {
  const page = await ok(
    labelview.call(TownAlyLabelviewGetLabelerEvents, { params: { labeler, limit: PAGE_SIZE, cursor } }),
  )
  return { items: page.events, cursor: page.cursor }
}

export async function getLabelerValues(labeler: Did, cursor?: string): Promise<Page<LabelValue>> {
  const page = await ok(
    labelview.call(TownAlyLabelviewGetLabelerValues, { params: { labeler, limit: PAGE_SIZE, cursor } }),
  )
  return { items: page.values, cursor: page.cursor }
}

/** Records in one collection of an account's repository that have ever been labeled, newest first. */
export async function getLabeledRecords(
  did: Did,
  collection: 'app.bsky.feed.post' | 'app.bsky.graph.list',
  cursor?: string,
): Promise<Page<LabeledRecord>> {
  const page = await ok(
    labelview.call(TownAlyLabelviewGetLabeledRecords, { params: { did, collection, limit: 12, cursor } }),
  )
  return { items: page.records, cursor: page.cursor }
}

export type TargetKind = 'account' | 'post' | 'list'

const targetFilters: Record<TargetKind, Pick<TownAlyLabelviewGetLabelTargets.$params, 'type' | 'collection'>> = {
  account: { type: ['account'] },
  post: { collection: ['app.bsky.feed.post'] },
  list: { collection: ['app.bsky.graph.list'] },
}

/** Subjects of one kind that currently carry the label. */
export async function getLabelTargets(
  label: { labeler: Did; value: string; kind: TargetKind },
  cursor?: string,
): Promise<Page<LabelTarget>> {
  const page = await ok(
    labelview.call(TownAlyLabelviewGetLabelTargets, {
      params: {
        labeler: label.labeler,
        value: label.value,
        ...targetFilters[label.kind],
        limit: PAGE_SIZE,
        cursor,
      },
    }),
  )
  return { items: page.targets, cursor: page.cursor }
}

export type ActiveLabeler = { did: Did; labelsApplied: number }

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const MAX_ORIGIN_PAGES = 10

/**
 * Labelers that emitted a label at or after `since` (ms), busiest first, from labelview's per-labeler sync record
 * (`getOriginBackfill`). Only each labeler's latest event is known, so this is "active since", not
 * "active during" a closed range. The method is outside the published lexicons, so entries without
 * the expected shape are skipped. `labelsApplied` is each labeler's all-time total, used for ordering.
 */
export async function getActiveLabelers(since: number): Promise<ActiveLabeler[]> {
  const origins: Record<string, unknown>[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_ORIGIN_PAGES; page++) {
    const data = await getLabelviewJson('town.aly.labelview.getOriginBackfill', {
      limit: '200',
      ...(cursor && { cursor }),
    })
    if (!isObject(data)) break
    if (Array.isArray(data.origins)) origins.push(...data.origins.filter(isObject))
    cursor = typeof data.cursor === 'string' && data.cursor ? data.cursor : undefined
    if (!cursor) break
  }
  return origins
    .flatMap(({ did, labelsApplied, lastEventAt }) => {
      const recent = typeof lastEventAt === 'string' && Date.parse(lastEventAt) >= since
      return typeof did === 'string' && isDid(did) && isCount(labelsApplied) && recent ? [{ did, labelsApplied }] : []
    })
    .toSorted((a, b) => b.labelsApplied - a.labelsApplied)
}
