/**
 * Model-based tests of the request path every service client shares: the concurrency limit, the 429
 * retries, cancellation and outage reporting. A fake server answers each call when the test says so,
 * and fake timers stand in for the retry pauses, so a generated history of issues, answers, timer
 * firings and aborts replays deterministically against a small reference model.
 *
 * PROPTEST_RUNS scales the run count (default 100); PROPTEST_SEED replays one seed.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'

const RUNS = Number(process.env.PROPTEST_RUNS) || 100
const SEED = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const STATS = Boolean(process.env.PROPTEST_STATS)

type Fetch = typeof fetch
const realFetch = globalThis.fetch
const { clientFor, constellation, ServiceUnavailableError, slingshot } = await import('./clients')

function useNetwork(fake: (input: Parameters<Fetch>[0], init?: Parameters<Fetch>[1]) => Promise<Response>) {
  globalThis.fetch = fake as Fetch
}

afterEach(() => {
  globalThis.fetch = realFetch
})

/** Replaces `target[key]` and returns a function that puts it back. */
function swap<T extends object, K extends keyof T>(target: T, key: K, value: unknown) {
  const original = target[key]
  target[key] = value as T[K]
  return () => {
    target[key] = original
  }
}

/** Lets every promise chain started so far run to completion. */
const settle = async () => {
  for (let round = 0; round < 3; round++) await new Promise((resolve) => setImmediate(resolve))
}

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0)

/** Timers that fire only when the test says so, in place of the retry pauses. */
class FakeTimers {
  private nextId = 1
  pending: { id: number; ms: number; fire: () => void }[] = []

  install() {
    const restores = [
      swap(globalThis, 'setTimeout', (fire: () => void, ms = 0) => {
        const id = this.nextId++
        this.pending.push({ id, ms, fire })
        return id
      }),
      swap(globalThis, 'clearTimeout', (id: number) => {
        this.pending = this.pending.filter((timer) => timer.id !== id)
      }),
      // No jitter, and a fixed clock so HTTP-date Retry-After headers ask for exact pauses.
      swap(Math, 'random', () => 0),
      swap(Date, 'now', () => NOW),
    ]
    return () => restores.toReversed().forEach((restore) => restore())
  }

  fire(index: number) {
    const [timer] = this.pending.splice(index, 1)
    timer?.fire()
  }
}

// ---------------------------------------------------------------------------------------------------
// Scenarios

type RetryAfter =
  | { kind: 'absent' }
  /** `asks` is the pause the header asks for in ms; zero or less asks for none. */
  | { kind: 'seconds'; header: string; asks: number }
  | { kind: 'date'; offsetSeconds: number }
  | { kind: 'unreadable'; header: string }

type Outcome =
  | { kind: 'ok' }
  | { kind: 'refused'; status: number }
  | { kind: 'rate-limited'; retryAfter: RetryAfter }
  | { kind: 'server-error'; status: number }
  | { kind: 'network-error' }

type Op =
  | { kind: 'issue'; request: number }
  /** Issues every request not issued yet, in order: a burst that fills the queue. */
  | { kind: 'issue-all' }
  /** The server answers its `pick`-th open call (modulo how many are open). */
  | { kind: 'respond'; pick: number }
  /** The `pick`-th pending retry pause ends. */
  | { kind: 'fire'; pick: number }
  | { kind: 'abort'; request: number }
  /** Aborts the `pick`-th request in `phase`, in request order. */
  | { kind: 'abort-live'; phase: 'queued' | 'calling' | 'pausing'; pick: number }

/** `schedules[r][n]` answers attempt `n` of request `r`; past its end the server answers 200. */
/** `proxiesRecords` marks a client, like Slingshot's, whose 500s are about one record rather than the service. */
type Scenario = { limit: number; proxiesRecords: boolean; schedules: Outcome[][]; ops: Op[] }

type Settled =
  | { kind: 'response'; status: number }
  | { kind: 'unavailable' }
  | { kind: 'aborted' }
  | { kind: 'other'; error: string }

const outcomeOf = (scenario: Scenario, request: number, attempt: number): Outcome =>
  scenario.schedules[request]?.[attempt] ?? { kind: 'ok' }

/** The longest pause a Retry-After header can ask for; longer requests are cut to it. */
const MAX_PAUSE_MS = 60_000

/** The pause a Retry-After header asks for, at most a minute, or undefined when it asks for none or cannot be read. */
function askedPause(retryAfter: RetryAfter): number | undefined {
  switch (retryAfter.kind) {
    case 'seconds':
      return retryAfter.asks > 0 ? Math.min(retryAfter.asks, MAX_PAUSE_MS) : undefined
    case 'date':
      return retryAfter.offsetSeconds > 0 ? Math.min(retryAfter.offsetSeconds * 1000, MAX_PAUSE_MS) : undefined
    default:
      return undefined
  }
}

const retryAfterArb: fc.Arbitrary<RetryAfter> = fc.oneof(
  fc.constant({ kind: 'absent' as const }),
  fc
    .integer({ min: 0, max: 4 })
    .map((seconds) => ({ kind: 'seconds' as const, header: `${seconds}`, asks: seconds * 1000 })),
  fc.constantFrom(
    { kind: 'seconds' as const, header: '1.5', asks: 1500 },
    { kind: 'seconds' as const, header: ' 2 ', asks: 2000 },
    { kind: 'seconds' as const, header: '-3', asks: -3000 },
    // Around and past the one-minute cap, including a wait too long for a timer to hold.
    { kind: 'seconds' as const, header: '60', asks: 60_000 },
    { kind: 'seconds' as const, header: '61', asks: 61_000 },
    { kind: 'seconds' as const, header: '3000000', asks: 3_000_000_000 },
  ),
  fc.constantFrom(59, 60, 61, 3600).map((offsetSeconds) => ({ kind: 'date' as const, offsetSeconds })),
  fc.integer({ min: -3, max: 3 }).map((offsetSeconds) => ({ kind: 'date' as const, offsetSeconds })),
  fc.constantFrom('soon', 'Infinity', 'NaN', '').map((header) => ({ kind: 'unreadable' as const, header })),
)

type Mix = { ok: number; refused: number; rateLimited: number; serverError: number; networkError: number }

const outcomeArb = (mix: Mix): fc.Arbitrary<Outcome> => {
  const choices: fc.WeightedArbitrary<Outcome>[] = [
    { weight: mix.ok, arbitrary: fc.constant({ kind: 'ok' as const }) },
    {
      weight: mix.refused,
      arbitrary: fc.constantFrom(400, 401, 404).map((status) => ({ kind: 'refused' as const, status })),
    },
    {
      weight: mix.rateLimited,
      arbitrary: retryAfterArb.map((retryAfter) => ({ kind: 'rate-limited' as const, retryAfter })),
    },
    {
      weight: mix.serverError,
      arbitrary: fc.constantFrom(500, 501, 502, 503, 504).map((status) => ({ kind: 'server-error' as const, status })),
    },
    { weight: mix.networkError, arbitrary: fc.constant({ kind: 'network-error' as const }) },
  ].filter((choice) => choice.weight > 0)
  return choices.length ? fc.oneof(...choices) : fc.constant({ kind: 'ok' })
}

const scheduleArb = (mix: Mix) =>
  fc.oneof(
    { weight: 4, arbitrary: fc.array(outcomeArb(mix), { maxLength: 6 }) },
    // Rate limited on every attempt, so the retry cap is reached.
    {
      weight: 1,
      arbitrary: fc.array(
        retryAfterArb.map((retryAfter) => ({ kind: 'rate-limited' as const, retryAfter })),
        { minLength: 5, maxLength: 6 },
      ),
    },
  )

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    limit: fc.constantFrom(1, 2, 3, 4, Infinity),
    proxiesRecords: fc.boolean(),
    requests: fc.integer({ min: 1, max: 10 }),
    // Swarm testing: each scenario weights the outcomes and operations differently.
    mix: fc.record({
      ok: fc.integer({ min: 0, max: 4 }),
      refused: fc.integer({ min: 0, max: 2 }),
      rateLimited: fc.integer({ min: 0, max: 4 }),
      serverError: fc.integer({ min: 0, max: 2 }),
      networkError: fc.integer({ min: 0, max: 2 }),
    }),
    opWeights: fc.record({
      issue: fc.integer({ min: 1, max: 4 }),
      respond: fc.integer({ min: 1, max: 4 }),
      fire: fc.integer({ min: 1, max: 4 }),
      abort: fc.integer({ min: 0, max: 3 }),
      abortLive: fc.integer({ min: 0, max: 4 }),
    }),
  })
  .chain(({ limit, proxiesRecords, requests, mix, opWeights }) => {
    const request = fc.integer({ min: 0, max: requests - 1 })
    const pick = fc.nat({ max: 7 })
    const op: fc.Arbitrary<Op> = fc.oneof(
      ...[
        { weight: opWeights.issue, arbitrary: request.map((r) => ({ kind: 'issue' as const, request: r })) },
        { weight: 1, arbitrary: fc.constant({ kind: 'issue-all' as const }) },
        { weight: opWeights.respond, arbitrary: pick.map((p) => ({ kind: 'respond' as const, pick: p })) },
        { weight: opWeights.fire, arbitrary: pick.map((p) => ({ kind: 'fire' as const, pick: p })) },
        { weight: opWeights.abort, arbitrary: request.map((r) => ({ kind: 'abort' as const, request: r })) },
        {
          weight: opWeights.abortLive,
          arbitrary: fc.record({
            kind: fc.constant('abort-live' as const),
            phase: fc.constantFrom('queued' as const, 'calling' as const, 'pausing' as const),
            pick,
          }),
        },
      ].filter((choice) => choice.weight > 0),
    )
    return fc.record({
      limit: fc.constant(limit),
      proxiesRecords: fc.constant(proxiesRecords),
      schedules: fc.array(scheduleArb(mix), { minLength: requests, maxLength: requests }),
      ops: fc.array(op, { maxLength: 60 }),
    })
  })

// ---------------------------------------------------------------------------------------------------
// Reference model

type Phase = 'idle' | 'queued' | 'calling' | 'pausing' | 'settled'
const RETRY_CAP = 4

/**
 * What the request path promises, step by step: at most `limit` requests hold a slot, the rest queue
 * in order; 429s pause and retry (at most four times) for as long as Retry-After asks or with a
 * doubling backoff; 5xx and network failures are outages; aborts settle a request at once unless it
 * is still waiting for a slot.
 */
class RequestPathModel {
  phase: Phase[]
  results: (Settled | undefined)[]
  private aborted: boolean[]
  private holders = 0
  private queue: number[] = []
  calls: { request: number; attempt: number }[] = []
  pauses: { request: number; attempt: number; asked?: number }[] = []
  events: string[] = []

  constructor(private scenario: Scenario) {
    this.phase = scenario.schedules.map(() => 'idle')
    this.results = scenario.schedules.map(() => undefined)
    this.aborted = scenario.schedules.map(() => false)
  }

  issue(request: number) {
    if (this.phase[request] !== 'idle') return
    if (this.holders < this.scenario.limit) {
      this.holders++
      this.start(request, 0)
    } else {
      this.queue.push(request)
      this.phase[request] = 'queued'
      this.events.push('queued')
    }
  }

  respond(pick: number) {
    if (!this.calls.length) return
    const [call] = this.calls.splice(pick % this.calls.length, 1)
    const { request, attempt } = call!
    const outcome = outcomeOf(this.scenario, request, attempt)
    switch (outcome.kind) {
      case 'ok':
        return this.finish(request, { kind: 'response', status: 200 })
      case 'refused':
        return this.finish(request, { kind: 'response', status: outcome.status })
      // A server error means the service is down, except a 500 from a service that proxies records,
      // which is about that one record and passes through like any other error response.
      case 'server-error': {
        const passes = outcome.status === 500 && this.scenario.proxiesRecords
        if (passes) this.events.push('500 passed through')
        return this.finish(request, passes ? { kind: 'response', status: 500 } : { kind: 'unavailable' })
      }
      case 'network-error':
        return this.finish(request, { kind: 'unavailable' })
      case 'rate-limited':
        // Still rate limited after every retry: the service counts as unavailable.
        if (attempt === RETRY_CAP) {
          this.events.push('retry cap reached')
          return this.finish(request, { kind: 'unavailable' })
        }
        this.pauses.push({ request, attempt, asked: askedPause(outcome.retryAfter) })
        this.phase[request] = 'pausing'
        this.events.push(askedPause(outcome.retryAfter) === undefined ? 'backoff' : 'retry-after honoured')
    }
  }

  fire(pick: number) {
    if (!this.pauses.length) return
    const [pause] = this.pauses.splice(pick % this.pauses.length, 1)
    this.start(pause!.request, pause!.attempt + 1)
  }

  /** The request an `abort-live` op aborts, chosen from the model's state. */
  live(wanted: Phase, pick: number) {
    const live = this.phase.flatMap((phase, request) => (phase === wanted ? [request] : []))
    return live.length ? live[pick % live.length] : undefined
  }

  abort(request: number) {
    if (this.aborted[request] || this.phase[request] === 'settled') return
    this.aborted[request] = true
    this.events.push(`abort while ${this.phase[request]}`)
    if (this.phase[request] === 'calling') {
      this.calls = this.calls.filter((call) => call.request !== request)
      this.finish(request, { kind: 'aborted' })
    } else if (this.phase[request] === 'pausing') {
      this.pauses = this.pauses.filter((pause) => pause.request !== request)
      this.finish(request, { kind: 'aborted' })
    }
  }

  private start(request: number, attempt: number) {
    if (this.aborted[request]) return this.finish(request, { kind: 'aborted' })
    this.calls.push({ request, attempt })
    this.phase[request] = 'calling'
  }

  private finish(request: number, result: Settled) {
    this.phase[request] = 'settled'
    this.results[request] = result
    const next = this.queue.shift()
    if (next === undefined) this.holders--
    else {
      this.events.push('slot handed on')
      this.start(next, 0)
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// The implementation under a fake server

type OpenCall = { request: number; attempt: number; answer: (outcome: Outcome) => void }

class FakeServer {
  open: OpenCall[] = []
  /** Requests in the order they first reached the server. */
  arrivals: number[] = []
  maxOpen = 0
  private attempts = new Map<number, number>()

  fetch = (input: Parameters<Fetch>[0], init?: Parameters<Fetch>[1]): Promise<Response> => {
    const request = Number(new URL(String(input)).searchParams.get('request'))
    const attempt = this.attempts.get(request) ?? 0
    this.attempts.set(request, attempt + 1)
    if (attempt === 0) this.arrivals.push(request)
    const signal = init?.signal
    if (signal?.aborted) return Promise.reject(signal.reason)
    return new Promise<Response>((resolve, reject) => {
      const call: OpenCall = {
        request,
        attempt,
        answer: (outcome) => {
          if (outcome.kind === 'network-error') reject(new TypeError('fetch failed'))
          else resolve(responseFor(outcome))
        },
      }
      this.open.push(call)
      this.maxOpen = Math.max(this.maxOpen, this.open.length)
      signal?.addEventListener('abort', () => {
        this.open = this.open.filter((other) => other !== call)
        reject(signal.reason)
      })
    })
  }

  respond(pick: number, scenario: Scenario) {
    if (!this.open.length) return
    const [call] = this.open.splice(pick % this.open.length, 1)
    call!.answer(outcomeOf(scenario, call!.request, call!.attempt))
  }
}

function responseFor(outcome: Exclude<Outcome, { kind: 'network-error' }>): Response {
  const json = { 'content-type': 'application/json' }
  switch (outcome.kind) {
    case 'ok':
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: json })
    case 'refused':
      return new Response(JSON.stringify({ error: 'InvalidRequest' }), { status: outcome.status, headers: json })
    case 'server-error':
      return new Response(JSON.stringify({ error: 'InternalServerError' }), { status: outcome.status, headers: json })
    case 'rate-limited': {
      const { retryAfter } = outcome
      const headers = new Headers(json)
      if (retryAfter.kind === 'seconds' || retryAfter.kind === 'unreadable')
        headers.set('retry-after', retryAfter.header)
      if (retryAfter.kind === 'date') {
        headers.set('retry-after', new Date(NOW + retryAfter.offsetSeconds * 1000).toUTCString())
      }
      return new Response(JSON.stringify({ error: 'RateLimitExceeded' }), { status: 429, headers })
    }
  }
}

function classify(error: unknown, signal: AbortSignal): Settled {
  if (error instanceof ServiceUnavailableError) return { kind: 'unavailable' }
  if (signal.aborted && error === signal.reason) return { kind: 'aborted' }
  return { kind: 'other', error: String(error) }
}

const coverage = new Map<string, number>()

async function checkScenario(scenario: Scenario) {
  const server = new FakeServer()
  const timers = new FakeTimers()
  const restoreTimers = timers.install()
  useNetwork(server.fetch)
  const model = new RequestPathModel(scenario)
  try {
    const client = clientFor('https://service.test', 'Service', {
      maxConcurrent: scenario.limit,
      proxiesRecords: scenario.proxiesRecords,
    })
    const controllers = scenario.schedules.map(() => new AbortController())
    const results: (Settled | undefined)[] = scenario.schedules.map(() => undefined)
    let backoffBase: number | undefined

    const issue = (request: number) => {
      if (model.phase[request] !== 'idle') return
      const signal = controllers[request]!.signal
      client.handler(`/xrpc/test.echo?request=${request}`, { method: 'GET', signal }).then(
        (response) => (results[request] = { kind: 'response', status: response.status }),
        (error: unknown) => (results[request] = classify(error, signal)),
      )
    }

    const step = async (op: Op) => {
      if (op.kind === 'abort-live') {
        const request = model.live(op.phase, op.pick)
        if (request === undefined) return
        op = { kind: 'abort', request }
      }
      if (op.kind === 'issue-all') {
        for (let request = 0; request < scenario.schedules.length; request++) {
          issue(request)
          model.issue(request)
        }
      }
      switch (op.kind) {
        case 'issue':
          issue(op.request)
          model.issue(op.request)
          break
        case 'respond':
          server.respond(op.pick, scenario)
          model.respond(op.pick)
          break
        case 'fire':
          if (timers.pending.length) timers.fire(op.pick % timers.pending.length)
          model.fire(op.pick)
          break
        case 'abort':
          controllers[op.request]!.abort()
          model.abort(op.request)
      }
      await settle()

      expect(server.open.map(({ request, attempt }) => [request, attempt])).toEqual(
        model.calls.map(({ request, attempt }) => [request, attempt]),
      )
      expect(timers.pending.length).toBe(model.pauses.length)
      model.pauses.forEach((pause, index) => {
        const ms = timers.pending[index]!.ms
        if (pause.asked !== undefined) return expect(ms).toBe(pause.asked)
        // Without Retry-After the pause doubles with each attempt, from a fixed positive base.
        backoffBase ??= ms / 2 ** pause.attempt
        expect(backoffBase).toBeGreaterThan(0)
        expect(ms).toBe(backoffBase * 2 ** pause.attempt)
      })
      expect(results).toEqual(model.results)
      // No more than `limit` requests have reached the server without settling.
      const holding = new Set(server.arrivals.filter((request) => results[request] === undefined))
      expect(holding.size).toBeLessThanOrEqual(scenario.limit)
      expect(server.maxOpen).toBeLessThanOrEqual(scenario.limit)
    }

    for (const op of scenario.ops) await step(op)
    // Drain: issue the rest, then answer every call and end every pause until nothing is left.
    for (let request = 0; request < scenario.schedules.length; request++) await step({ kind: 'issue', request })
    for (let guard = 0; guard < 200 && (server.open.length || timers.pending.length); guard++) {
      await step(server.open.length ? { kind: 'respond', pick: 0 } : { kind: 'fire', pick: 0 })
    }

    expect(results.every(Boolean)).toBe(true)
    expect(timers.pending).toEqual([])
    // Slots are handed on in arrival order: requests reach the server in the order they were issued.
    const issueOrder = [
      ...new Set([
        ...scenario.ops.flatMap((op) =>
          op.kind === 'issue' ? [op.request] : op.kind === 'issue-all' ? [...scenario.schedules.keys()] : [],
        ),
        ...scenario.schedules.keys(),
      ]),
    ]
    expect(server.arrivals).toEqual(issueOrder)
    for (const event of model.events) coverage.set(event, (coverage.get(event) ?? 0) + 1)
  } finally {
    restoreTimers()
  }
}

describe('the request path', () => {
  test('the fake network reaches the shared clients', async () => {
    const seen: string[] = []
    useNetwork(async (input) => {
      seen.push(new URL(String(input)).host)
      return new Response('{}', { headers: { 'content-type': 'application/json' } })
    })
    await slingshot.handler('/xrpc/test.echo', { method: 'GET' })
    await constellation.handler('/xrpc/test.echo', { method: 'GET' })
    expect(seen).toEqual(['slingshot.aly.town', 'constellation.microcosm.blue'])
  })

  test('limits, retries, outages and cancellation follow the model over generated histories', async () => {
    await fc.assert(fc.asyncProperty(scenarioArb, checkScenario), { numRuns: RUNS, seed: SEED })
    if (STATS) console.log('request path coverage', Object.fromEntries(coverage))
  })

  test.each([
    ['Slingshot', () => slingshot, 16],
    ['Constellation', () => constellation, 6],
  ] as const)('%s keeps at most its limit of requests open and hands slots on in order', async (_, client, limit) => {
    const server = new FakeServer()
    useNetwork(server.fetch)
    const scenario: Scenario = { limit, proxiesRecords: false, schedules: [], ops: [] }
    const settled: number[] = []
    // These clients outlive the test, so a failure here must not leave their slots held.
    const cancel = new AbortController()
    try {
      for (let request = 0; request < limit + 3; request++) {
        void client()
          .handler(`/xrpc/test.echo?request=${request}`, { method: 'GET', signal: cancel.signal })
          .then(
            () => settled.push(request),
            () => undefined,
          )
      }
      await settle()
      expect(server.open.map((call) => call.request)).toEqual([...Array(limit).keys()])
      server.respond(0, scenario)
      await settle()
      expect(settled).toEqual([0])
      expect(server.open.map((call) => call.request)).toEqual([...Array(limit).keys()].slice(1).concat(limit))
      while (server.open.length) {
        server.respond(0, scenario)
        await settle()
      }
      expect(settled).toEqual([...Array(limit + 3).keys()])
    } finally {
      cancel.abort()
      await settle()
    }
  })

  // Contract (retryRateLimited): "A cancelled request stops waiting." A request cancelled after its
  // 429 arrives but before the pause starts sleeps out the whole Retry-After while holding its slot,
  // because `sleep` only listens for an abort that has not happened yet.
  test('a request cancelled just as its 429 arrives stops waiting', async () => {
    const timers = new FakeTimers()
    const restoreTimers = timers.install()
    try {
      const controller = new AbortController()
      useNetwork(async () => {
        queueMicrotask(() => controller.abort())
        return new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
      })
      let outcome: Settled | undefined
      clientFor('https://service.test', 'Service')
        .handler('/xrpc/test.echo', { method: 'GET', signal: controller.signal })
        .then(
          () => (outcome = { kind: 'response', status: 200 }),
          (error: unknown) => (outcome = classify(error, controller.signal)),
        )
      await settle()
      expect(timers.pending).toEqual([])
      expect(outcome).toEqual({ kind: 'aborted' })
    } finally {
      restoreTimers()
    }
  })
})
