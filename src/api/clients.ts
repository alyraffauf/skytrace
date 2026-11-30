import { Client, simpleFetchHandler, type FetchHandler } from '@atcute/client'
import { config } from '../config'

/** An error whose message is written for the person reading the page. */
export class ReadableError extends Error {}

/** A service that could not be reached, or whose gateway says it is down. */
export class ServiceUnavailableError extends ReadableError {
  constructor(service: string) {
    super(`${service} isn’t responding right now.`)
  }
}

/**
 * The request path for one service: at most `maxConcurrent` requests in flight (the rest wait their
 * turn), rate-limited requests retried after a pause, and outages reported by `name`.
 */
const handlerFor = (service: string, name: string, options: ServiceOptions = {}) =>
  reportOutages(
    limitConcurrency(
      retryRateLimited(
        withTimeout(
          simpleFetchHandler({ service, fetch: ((...args) => fetch(...args)) as typeof fetch }),
          options.timeoutMs ?? REQUEST_TIMEOUT_MS,
        ),
      ),
      options.maxConcurrent ?? Infinity,
    ),
    name,
    options.proxiesRecords ?? false,
  )

/** How long one attempt may take. A server that never answers would otherwise hold a whole page. */
const REQUEST_TIMEOUT_MS = 15_000

type ServiceOptions = {
  maxConcurrent?: number
  /** How long one attempt may take before it fails, in milliseconds. */
  timeoutMs?: number
  /**
   * The service fetches records from each account's own PDS, as Slingshot does, so a 500 means that
   * one record could not be fetched, not that the service is down.
   */
  proxiesRecords?: boolean
}

export const clientFor = (service: string, name: string, options?: ServiceOptions) =>
  new Client({ handler: handlerFor(service, name, options) })

/**
 * Turns network failures, server errors and rate limiting that outlasted every retry into a
 * `ServiceUnavailableError`, except a 500 from a
 * service that proxies records, which passes through for callers to treat as one unreadable record.
 * Other error responses, such as a missing record, pass through too.
 */
function reportOutages(handler: FetchHandler, name: string, proxiesRecords: boolean): FetchHandler {
  return async (pathname, init) => {
    let response: Response
    try {
      response = await handler(pathname, init)
    } catch (error) {
      if (init.signal?.aborted) throw error
      // A record proxy that times out was waiting on one record's PDS, like its 500s.
      if (proxiesRecords && isTimeout(error))
        throw new Error(`${name} timed out fetching ${pathname}`, { cause: error })
      throw new ServiceUnavailableError(name)
    }
    // Still rate limited after every retry, or failing as a whole: either way the service is unavailable.
    if (response.status === 429 || (response.status >= 500 && !(proxiesRecords && response.status === 500))) {
      throw new ServiceUnavailableError(name)
    }
    return response
  }
}

/** For scans: a failed check skips the item, except a service outage, which fails the page so it can be retried. */
export function skipUnlessOutage(error: unknown): null {
  if (error instanceof ServiceUnavailableError) throw error
  return null
}

/** Fails an attempt that takes longer than `ms`, while still honoring the caller's own cancellation. */
function withTimeout(handler: FetchHandler, ms: number): FetchHandler {
  return (pathname, init) => {
    const timeout = AbortSignal.timeout(ms)
    return handler(pathname, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout })
  }
}

const isTimeout = (error: unknown) => error instanceof DOMException && error.name === 'TimeoutError'

const MAX_RATE_LIMIT_RETRIES = 4
const RATE_LIMIT_BACKOFF_MS = 500
const MAX_RETRY_AFTER_MS = 60_000

/**
 * Retries requests a service turns away with 429, waiting as long as its Retry-After header asks
 * (in seconds or as a date) or backing off exponentially, so being rate limited slows a scan down
 * instead of losing results. A cancelled request stops waiting.
 */
function retryRateLimited(handler: FetchHandler): FetchHandler {
  return async (pathname, init) => {
    for (let attempt = 0; ; attempt++) {
      const response = await handler(pathname, init)
      if (response.status !== 429 || attempt === MAX_RATE_LIMIT_RETRIES) return response
      void response.body?.cancel()
      const retryAfter = retryAfterMs(response.headers.get('retry-after'))
      await sleep(
        (retryAfter ?? RATE_LIMIT_BACKOFF_MS * 2 ** attempt) + Math.random() * RATE_LIMIT_BACKOFF_MS,
        init.signal,
      )
    }
  }
}

function retryAfterMs(header: string | null) {
  if (!header) return undefined
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  // A minute at most: a longer wait is better shown as an outage the reader can retry.
  return ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : undefined
}

const sleep = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })

function limitConcurrency(handler: FetchHandler, maxConcurrent: number): FetchHandler {
  if (maxConcurrent === Infinity) return handler
  let active = 0
  const waiting: (() => void)[] = []
  return async (pathname, init) => {
    if (active < maxConcurrent) active++
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      return await handler(pathname, init)
    } finally {
      // Hand the slot straight to the next request, so a newcomer cannot slip in between.
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

// Both answer bursts with 429s: Constellation beyond a handful of requests, Slingshot beyond a dozen or so.
export const slingshot = clientFor(config.services.slingshot, 'Slingshot', { maxConcurrent: 16, proxiesRecords: true })
export const constellation = clientFor(config.services.constellation, 'Constellation', { maxConcurrent: 6 })
const labelviewHandler = handlerFor(config.services.labelview, 'Labelview')
export const labelview = new Client({ handler: labelviewHandler })

/** A labelview endpoint outside its published lexicons, read as JSON through the same request path. */
export async function getLabelviewJson(nsid: string, params: Record<string, string>): Promise<unknown> {
  const response = await labelviewHandler(`/xrpc/${nsid}?${new URLSearchParams(params)}`, { method: 'GET' })
  if (!response.ok) throw new Error(`Labelview ${nsid} failed with ${response.status}`)
  return response.json()
}

/** The typeahead service asks clients to identify themselves. */
export const typeahead = new Client({
  handler: (pathname, init) => {
    const headers = new Headers(init.headers)
    headers.set('X-Client', 'skytrace')
    return fetch(new URL(pathname, config.services.typeahead), { ...init, headers })
  },
})

/** One page of a cursor-paginated collection. An absent cursor means the collection is exhausted. */
export type Page<T> = { items: T[]; cursor?: string }
