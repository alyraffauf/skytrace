import { describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'
import { handleTimeline, parsePlcAuditLog, type HandleEntry } from './identity'

// PROPTEST_RUNS scales every property (try 20000 with `--timeout 0`); PROPTEST_SEED replays the seed fast-check prints.
const runs = Number(process.env.PROPTEST_RUNS ?? 200)
const seed = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const params = { numRuns: runs, ...(seed !== undefined && { seed }) }
const timeout = Math.max(5_000, runs * 20)

const INVALID = 'handle.invalid'
// Few handles, so repeats (consecutive and not) are common.
const HANDLES = ['alice.test', 'bob.test', 'carol.test']
const TIMES = ['2023-01-01T00:00:00Z', '2023-02-01T00:00:00Z', '2023-03-01T00:00:00Z', '2023-04-01T00:00:00Z']

type Span = { handle: string; since?: string }

// ---- parsePlcAuditLog ----

const aliasArb = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(...HANDLES).map((handle) => `at://${handle}`) },
  { weight: 1, arbitrary: fc.constantFrom<unknown>('https://alice.test', 'alice.test', 42, null, { at: 'x' }) },
)

/** Operations: current `alsoKnownAs`, 2022 genesis `handle`, both, neither, or malformed versions of each. */
const operationArb = fc.record(
  {
    type: fc.constantFrom('plc_operation', 'create', 'plc_tombstone'),
    alsoKnownAs: fc.oneof(
      { weight: 5, arbitrary: fc.array(aliasArb, { maxLength: 3 }) },
      { weight: 1, arbitrary: fc.constantFrom<unknown>('at://alice.test', null, 7) },
    ),
    handle: fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...HANDLES) }, { weight: 1, arbitrary: fc.constant(5) }),
  },
  { requiredKeys: ['type'] },
)

const entryArb = fc.oneof(
  {
    weight: 10,
    arbitrary: fc.record(
      {
        createdAt: fc.oneof(
          { weight: 8, arbitrary: fc.constantFrom(...TIMES) },
          { weight: 1, arbitrary: fc.constant(0) },
        ),
        operation: fc.oneof(
          { weight: 8, arbitrary: operationArb },
          { weight: 1, arbitrary: fc.constantFrom<unknown>(null, 'op') },
        ),
        nullified: fc.boolean(),
      },
      { requiredKeys: [] },
    ),
  },
  { weight: 1, arbitrary: fc.constantFrom<unknown>(null, 42, 'entry', [], true) },
)

const logArb = fc.array(entryArb, { maxLength: 12 })

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reference model, written from the PLC audit-log format rather than from the production code. */
function modelParse(log: unknown[]): { createdAt?: string; handles: Span[] } {
  let createdAt: string | undefined
  const handles: Span[] = []
  for (const entry of log) {
    if (!isPlainObject(entry) || typeof entry.createdAt !== 'string' || !isPlainObject(entry.operation)) continue
    if (entry.nullified === true) continue
    createdAt ??= entry.createdAt
    const { alsoKnownAs, handle: legacy } = entry.operation
    const aliases = Array.isArray(alsoKnownAs) ? alsoKnownAs : []
    const alias = aliases.find((each): each is string => typeof each === 'string' && each.startsWith('at://'))
    const handle = alias !== undefined ? alias.slice('at://'.length) : typeof legacy === 'string' ? legacy : undefined
    if (!handle) continue
    if (handles.length > 0 && handles[handles.length - 1]!.handle === handle) continue
    handles.push({ handle, since: entry.createdAt })
  }
  return { createdAt, handles }
}

/** Any JSON shape, including ones that partly resemble audit-log entries. */
const jsonEntryArb = fc.oneof(
  fc.jsonValue(),
  fc.record(
    {
      createdAt: fc.oneof(fc.jsonValue(), fc.constantFrom(...TIMES)),
      nullified: fc.jsonValue(),
      operation: fc.oneof(
        fc.jsonValue(),
        fc.record(
          {
            alsoKnownAs: fc.oneof(fc.jsonValue(), fc.array(fc.oneof(fc.jsonValue(), aliasArb))),
            handle: fc.oneof(fc.jsonValue(), fc.constantFrom(...HANDLES)),
          },
          { requiredKeys: [] },
        ),
      ),
    },
    { requiredKeys: [] },
  ),
)

function expectWellFormedHistory(history: { createdAt?: string; handles: Span[] }) {
  expect(history.createdAt === undefined || typeof history.createdAt === 'string').toBe(true)
  history.handles.forEach((span, index) => {
    expect(typeof span.handle).toBe('string')
    expect(span.handle.length).toBeGreaterThan(0)
    expect(typeof span.since).toBe('string')
    if (index > 0) expect(span.handle).not.toBe(history.handles[index - 1]!.handle)
  })
  if (history.handles.length > 0) expect(history.createdAt).toBeDefined()
}

describe('parsePlcAuditLog', () => {
  test('lists each handle once, skips nullified operations, and reads legacy genesis handles', () => {
    const history = parsePlcAuditLog([
      { createdAt: '2022-11-17T00:00:00Z', operation: { handle: 'jay.bsky.social' } },
      { createdAt: '2023-03-09T00:00:00Z', operation: { alsoKnownAs: ['at://jay.bsky.social'] } },
      { createdAt: '2023-04-01T00:00:00Z', nullified: true, operation: { alsoKnownAs: ['at://mistake.example'] } },
      { createdAt: '2023-04-12T00:00:00Z', operation: { alsoKnownAs: ['at://jay.bsky.team'] } },
    ])
    expect(history).toEqual({
      createdAt: '2022-11-17T00:00:00Z',
      handles: [
        { handle: 'jay.bsky.social', since: '2022-11-17T00:00:00Z' },
        { handle: 'jay.bsky.team', since: '2023-04-12T00:00:00Z' },
      ],
    })
  })

  test(
    'matches the reference model on generated audit logs',
    () => {
      fc.assert(
        fc.property(logArb, (log) => {
          expect(parsePlcAuditLog(log)).toEqual(modelParse(log))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'never throws on a JSON array, and always returns a well-formed history',
    () => {
      const arb = fc.oneof(
        fc.array(jsonEntryArb, { maxLength: 8 }),
        fc.json().map((text) => JSON.parse(`[${text}, ${text}]`) as unknown),
      )
      fc.assert(
        fc.property(arb, (log) => {
          expectWellFormedHistory(parsePlcAuditLog(log))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'rejects anything that is not a list',
    () => {
      fc.assert(
        fc.property(
          fc.jsonValue().filter((value) => !Array.isArray(value)),
          (value) => {
            expect(() => parsePlcAuditLog(value)).toThrow()
          },
        ),
        params,
      )
    },
    timeout,
  )

  test('ignores entries keyed __proto__ rather than reading through them', () => {
    const log: unknown = JSON.parse(
      '[{"createdAt":"2023-01-01T00:00:00Z","operation":{"__proto__":{"alsoKnownAs":["at://evil.test"]}}}]',
    )
    expect(parsePlcAuditLog(log)).toEqual({ createdAt: '2023-01-01T00:00:00Z', handles: [] })
  })

  test(
    'nullified and malformed entries change nothing, wherever they are inserted',
    () => {
      const noiseArb = fc.oneof(
        logArb.map((log) => log.map((entry) => (isPlainObject(entry) ? { ...entry, nullified: true } : entry))),
        fc.array(fc.constantFrom<unknown>(null, 0, 'x', [], { operation: {} }, { createdAt: TIMES[0] })),
      )
      const arb = fc
        .tuple(logArb, noiseArb)
        .chain(([log, noise]) =>
          fc.tuple(
            fc.constant(log),
            fc.array(fc.nat({ max: log.length }), { minLength: noise.length, maxLength: noise.length }),
            fc.constant(noise),
          ),
        )
      fc.assert(
        fc.property(arb, ([log, positions, noise]) => {
          const noisy = [...log]
          noise.forEach((entry, index) => noisy.splice(Math.min(positions[index]!, noisy.length), 0, entry))
          expect(parsePlcAuditLog(noisy)).toEqual(parsePlcAuditLog(log))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'parsing two logs end to end merges their handles, collapsing a repeat at the seam',
    () => {
      fc.assert(
        fc.property(logArb, logArb, (first, second) => {
          const whole = parsePlcAuditLog([...first, ...second])
          const [a, b] = [parsePlcAuditLog(first), parsePlcAuditLog(second)]
          const seamRepeats = a.handles.at(-1)?.handle === b.handles[0]?.handle && a.handles.length > 0
          expect(whole.handles).toEqual([...a.handles, ...(seamRepeats ? b.handles.slice(1) : b.handles)])
          expect(whole.createdAt).toBe(a.createdAt ?? b.createdAt)
        }),
        params,
      )
    },
    timeout,
  )
})

// ---- handleTimeline ----

const spansArb = fc.array(
  fc.record(
    {
      handle: fc.constantFrom(...HANDLES, INVALID),
      since: fc.constantFrom(...TIMES),
    },
    { requiredKeys: ['handle'] },
  ),
  { maxLength: 6 },
)
const currentArb = fc.constantFrom(...HANDLES, 'dave.test', INVALID)

/** Reference model: walk the spans from newest to oldest, each ending when the next newer one began. */
function modelTimeline(spans: Span[], current: string): HandleEntry[] {
  const entries: HandleEntry[] = []
  for (let index = spans.length - 1; index >= 0; index--) {
    entries.push({
      handle: spans[index]!.handle,
      status: 'past',
      since: spans[index]!.since,
      until: entries.at(-1)?.since,
    })
  }
  const newest = entries[0]
  if (current === INVALID) {
    if (newest) newest.status = 'unverified'
  } else if (newest?.handle === current) {
    newest.status = 'current'
  } else {
    entries.unshift({ handle: current, status: 'current' })
  }
  return entries
}

describe('handleTimeline', () => {
  test('lists handles newest first, marking the verified one current and dating the rest', () => {
    const spans = [
      { handle: 'old.example', since: '2023-01-01' },
      { handle: 'new.example', since: '2024-01-01' },
    ]
    expect(handleTimeline(spans, 'new.example')).toEqual([
      { handle: 'new.example', status: 'current', since: '2024-01-01', until: undefined },
      { handle: 'old.example', status: 'past', since: '2023-01-01', until: '2024-01-01' },
    ])
  })

  test('adds the verified handle when the history does not record it, as with did:web', () => {
    expect(handleTimeline([], 'web.example')).toEqual([{ handle: 'web.example', status: 'current' }])
  })

  test(
    'matches the reference model',
    () => {
      fc.assert(
        fc.property(spansArb, currentArb, (spans, current) => {
          expect(handleTimeline(spans, current)).toEqual(modelTimeline(spans, current))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'is newest first, each entry ending when the next newer one began, with one current or one unverified head',
    () => {
      fc.assert(
        fc.property(spansArb, currentArb, (spans, current) => {
          const timeline = handleTimeline(spans, current)
          expect(timeline[0]?.until).toBeUndefined()
          for (let index = 1; index < timeline.length; index++) {
            expect(timeline[index]!.until).toBe(timeline[index - 1]!.since)
          }
          const statuses: string[] = timeline.map((entry) => entry.status)
          if (current === INVALID) {
            expect(statuses).toEqual(spans.length > 0 ? ['unverified', ...spans.slice(1).map(() => 'past')] : [])
          } else {
            expect(statuses.filter((status) => status === 'current')).toHaveLength(1)
            expect(timeline[0]).toMatchObject({ handle: current, status: 'current' })
            expect(statuses.slice(1).every((status) => status === 'past')).toBe(true)
          }
          // Every recorded span appears once, in reverse order, with its own start date.
          const recorded = timeline.slice(timeline.length - spans.length)
          expect(recorded.map(({ handle, since }) => ({ handle, since }))).toEqual(
            spans.toReversed().map(({ handle, since }) => ({ handle, since })),
          )
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'a parsed audit log whose newest handle verifies yields one current entry and no repeated neighbours',
    () => {
      fc.assert(
        fc.property(logArb, (log) => {
          const { handles } = parsePlcAuditLog(log)
          const newest = handles.at(-1)?.handle ?? 'fallback.test'
          const timeline = handleTimeline(handles, newest)
          expect(timeline.filter((entry) => entry.status === 'current')).toHaveLength(1)
          expect(timeline.length).toBe(Math.max(handles.length, 1))
          for (let index = 1; index < timeline.length; index++) {
            expect(timeline[index]!.handle).not.toBe(timeline[index - 1]!.handle)
          }
        }),
        params,
      )
    },
    timeout,
  )
})

describe('handle regressions', () => {
  test('a handle that differs from the verified handle only in case is the same, current handle', () => {
    const entries = handleTimeline([{ handle: 'alice.test', since: '2024-01-01T00:00:00Z' }], 'Alice.test')
    expect(entries.map((entry) => [entry.handle, entry.status])).toEqual([['alice.test', 'current']])
  })

  test('an empty alias does not hide the next one or a legacy handle', () => {
    const history = parsePlcAuditLog([
      { createdAt: '2024-01-01T00:00:00Z', operation: { alsoKnownAs: ['at://', 'at://ok.test'] } },
      { createdAt: '2024-02-01T00:00:00Z', operation: { alsoKnownAs: ['at://'], handle: 'legacy.test' } },
    ])
    expect(history.handles.map((span) => span.handle)).toEqual(['ok.test', 'legacy.test'])
  })
})
