import { config } from '../config'

/** The graph records the home page counts. Labels are not repository records, so they come from labelview. */
const WEEKLY_COLLECTIONS = [
  'app.bsky.graph.block',
  'app.bsky.graph.list',
  'app.bsky.graph.listitem',
  'app.bsky.graph.listblock',
  'app.bsky.graph.starterpack',
  'app.bsky.graph.verification',
] as const

type WeeklyCollection = (typeof WEEKLY_COLLECTIONS)[number]

/** How many records of one kind were made and deleted, and roughly how many accounts made them. */
type RecordActivity = { created: number; deleted: number; accounts: number }

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)

const DAY_MS = 86_400_000

/** A span of whole UTC days: `since` is the first day's midnight and `until` the midnight after the last day. */
export type Week = { since: number; until: number }

/**
 * The last seven whole days UFOs has fully counted. Its counts trail the firehose by up to a day,
 * so the week ends at the start of the day it is still counting.
 */
export async function getCompleteWeek(): Promise<Week> {
  const response = await fetch(new URL('/meta', config.services.ufos))
  if (!response.ok) throw new Error(`UFOs meta failed with ${response.status}`)
  const meta = (await response.json()) as { storage?: { rollup_cursor?: unknown } }
  const cursorMicros = meta.storage?.rollup_cursor
  if (!isCount(cursorMicros)) throw new Error('UFOs meta is malformed')
  const until = Math.floor(cursorMicros / 1000 / DAY_MS) * DAY_MS
  return { since: until - 7 * DAY_MS, until }
}

function weekParams(url: URL, week: Week) {
  url.searchParams.set('since', new Date(week.since).toISOString())
  url.searchParams.set('until', new Date(week.until).toISOString())
}

/**
 * Network-wide record activity over `week`, from UFOs, which counts every record the firehose
 * carries. Its account counts are estimates.
 */
export async function getWeeklyActivity(week: Week): Promise<Record<WeeklyCollection, RecordActivity>> {
  const url = new URL('/collections/stats', config.services.ufos)
  for (const collection of WEEKLY_COLLECTIONS) url.searchParams.append('collection', collection)
  weekParams(url, week)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`UFOs stats failed with ${response.status}`)
  const data = (await response.json()) as Record<string, Record<string, unknown> | undefined>
  return Object.fromEntries(
    WEEKLY_COLLECTIONS.map((collection) => {
      const stats = data[collection]
      if (!stats || !isCount(stats.creates) || !isCount(stats.deletes) || !isCount(stats.dids_estimate)) {
        throw new Error(`UFOs stats for ${collection} are malformed`)
      }
      return [collection, { created: stats.creates, deleted: stats.deletes, accounts: stats.dids_estimate }]
    }),
  ) as Record<WeeklyCollection, RecordActivity>
}

/** Blocks made on each day of `week`, oldest first. */
export async function getDailyBlocks(week: Week): Promise<{ day: string; created: number }[]> {
  const url = new URL('/timeseries', config.services.ufos)
  url.searchParams.set('collection', 'app.bsky.graph.block')
  weekParams(url, week)
  url.searchParams.set('step', String(DAY_MS / 1000))
  const response = await fetch(url)
  if (!response.ok) throw new Error(`UFOs timeseries failed with ${response.status}`)
  const data = (await response.json()) as { range?: unknown; series?: Record<string, unknown> }
  const days = data.range
  const counts = data.series?.['app.bsky.graph.block']
  if (!Array.isArray(days) || !Array.isArray(counts) || days.length !== counts.length) {
    throw new Error('UFOs timeseries is malformed')
  }
  return days.flatMap((day, index) => {
    const created = (counts[index] as { creates?: unknown } | undefined)?.creates
    return typeof day === 'string' && isCount(created) ? [{ day, created }] : []
  })
}
