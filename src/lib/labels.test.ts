import { describe, expect, test } from 'bun:test'
import type { ComAtprotoLabelDefs } from '@atcute/atproto'
import * as fc from 'fast-check'
import type { LabelEvent } from '../api/labels'
import { activeLabels, describeLabel, labelStates, type LabelInfo, type LabelState } from './labels'

// PROPTEST_RUNS scales every property (try 20000 with `--timeout 0`); PROPTEST_SEED replays the seed fast-check prints.
const runs = Number(process.env.PROPTEST_RUNS ?? 150)
const seed = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const params = { numRuns: runs, ...(seed !== undefined && { seed }) }
const timeout = Math.max(5_000, runs * 20)

const DID = 'did:plc:subject'
const PROFILE = `at://${DID}/app.bsky.actor.profile/self`
const LABELERS = ['did:plc:labelera', 'did:plc:labelerb'] as const
const VALUES = ['spam', '!hide', 'constructor', 'two words']
const SUBJECTS = [DID, PROFILE]
// Few instants, so equal timestamps and expiry exactly at `now` come up often.
const TIMES = [
  '2026-01-01T00:00:00.000Z',
  '2026-01-02T00:00:00.000Z',
  '2026-01-03T00:00:00.000Z',
  '2026-01-04T00:00:00.000Z',
  '2026-01-05T00:00:00.000Z',
]
const BEFORE_ALL = '2025-06-01T00:00:00.000Z'
const AFTER_ALL = '2026-06-01T00:00:00.000Z'

type Draft = Pick<LabelEvent, 'labelerDid' | 'value' | 'subjectUri' | 'negated' | 'createdAt' | 'expiresAt'>

const toEvent = ({ expiresAt, ...draft }: Draft, id: number): LabelEvent => ({
  id,
  ...draft,
  ...(expiresAt !== undefined && { expiresAt }),
  receivedAt: draft.createdAt,
  batchPosition: 0,
  upstreamSequence: id,
})

/** Histories over a varying slice of each small domain, with unique row ids in an order unrelated to time. */
const historyArb = fc
  .record({
    labelers: fc.integer({ min: 1, max: LABELERS.length }),
    values: fc.integer({ min: 1, max: VALUES.length }),
    subjects: fc.integer({ min: 1, max: SUBJECTS.length }),
    times: fc.integer({ min: 1, max: TIMES.length }),
    length: fc.integer({ min: 0, max: 14 }),
  })
  .chain((domain) =>
    fc.array(
      fc.record({
        labelerDid: fc.constantFrom(...LABELERS.slice(0, domain.labelers)),
        value: fc.constantFrom(...VALUES.slice(0, domain.values)),
        subjectUri: fc.constantFrom(...SUBJECTS.slice(0, domain.subjects)),
        negated: fc.boolean(),
        createdAt: fc.constantFrom(...TIMES.slice(0, domain.times)),
        expiresAt: fc.option(fc.constantFrom(...TIMES), { nil: undefined, freq: 2 }),
      }),
      { minLength: domain.length, maxLength: domain.length },
    ),
  )
  .chain((drafts) => {
    const ids = drafts.map((_, index) => index + 1)
    return fc
      .shuffledSubarray(ids, { minLength: ids.length, maxLength: ids.length })
      .map((order) => drafts.map((draft, index) => toEvent(draft, order[index]!)))
  })

const nowArb = fc.constantFrom(...TIMES, '2026-01-03T12:00:00.000Z', BEFORE_ALL, AFTER_ALL).map((iso) => new Date(iso))

// ---- Reference model: linear scans over instants, written without the production helpers. ----

const instant = (iso: string) => Date.parse(iso)
/** Newer by creation instant; the larger row id wins a tie. */
const isNewer = (a: LabelEvent, b: LabelEvent) =>
  instant(a.createdAt) === instant(b.createdAt) ? a.id > b.id : instant(a.createdAt) > instant(b.createdAt)
const newestOf = (events: LabelEvent[]) => {
  let best = events[0]!
  for (const event of events) if (isNewer(event, best)) best = event
  return best
}
const stands = (event: LabelEvent, now: Date) =>
  !event.negated && !(event.expiresAt !== undefined && instant(event.expiresAt) <= now.getTime())

type Summary = { labeler: string; value: string; status: string; decisive: number; events: number[] }

function modelStates(events: LabelEvent[], now: Date): Summary[] {
  const groups: { labeler: string; value: string; events: LabelEvent[] }[] = []
  for (const event of events) {
    let group = groups.find((each) => each.labeler === event.labelerDid && each.value === event.value)
    if (!group) groups.push((group = { labeler: event.labelerDid, value: event.value, events: [] }))
    group.events.push(event)
  }
  const states = groups.map((group) => {
    const subjects = [...new Set(group.events.map((event) => event.subjectUri))]
    const standing = subjects
      .map((subject) => newestOf(group.events.filter((event) => event.subjectUri === subject)))
      .filter((latest) => stands(latest, now))
    const decisive = standing.length > 0 ? newestOf(standing) : newestOf(group.events)
    const status = standing.length > 0 ? 'in-force' : decisive.negated ? 'removed' : 'expired'
    const oldestFirst = group.events.toSorted((a, b) => (isNewer(a, b) ? 1 : -1))
    return { group, status, decisive, oldestFirst, lastChange: newestOf(group.events) }
  })
  states.sort((a, b) => {
    if ((a.status === 'in-force') !== (b.status === 'in-force')) return a.status === 'in-force' ? -1 : 1
    return isNewer(a.lastChange, b.lastChange) ? -1 : 1
  })
  return states.map((state) => ({
    labeler: state.group.labeler,
    value: state.group.value,
    status: state.status,
    decisive: state.decisive.id,
    events: state.oldestFirst.map((event) => event.id),
  }))
}

const summarize = (states: LabelState[]): Summary[] =>
  states.map((state) => ({
    labeler: state.labelerDid,
    value: state.value,
    status: state.status,
    decisive: state.decisive.id,
    events: state.events.map((event) => event.id),
  }))

const keyOf = (event: { labelerDid: string; value: string }) => JSON.stringify([event.labelerDid, event.value])
const withoutEvents = (states: Summary[]) =>
  states.map(({ labeler, value, status, decisive }) => ({ labeler, value, status, decisive }))
const byNumber = (a: number, b: number) => a - b
/** The first of month `month` in 2026. */
const at = (month: number) => `2026-0${month}-01T00:00:00.000Z`

/** The same instant written as another valid atproto datetime. */
function represent(iso: string, style: number) {
  if (style === 1) return iso.replace('.000Z', 'Z')
  if (style === 2) return iso.replace('.000Z', '.000000+00:00')
  if (style === 3) return `${new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 19)}+05:30`
  return iso
}

describe('label state reference model', () => {
  // Hand-worked expectations that the model must reproduce before it can judge production.
  const now = new Date('2026-06-01T00:00:00.000Z')
  const base = { labelerDid: LABELERS[0], value: 'spam', subjectUri: DID, negated: false, createdAt: at(1) }

  test.each<[string, LabelEvent[], Pick<Summary, 'status' | 'decisive' | 'events'>[]]>([
    [
      'a later removal cancels an earlier application',
      [toEvent({ ...base, negated: true, createdAt: at(2) }, 2), toEvent(base, 1)],
      [{ status: 'removed', decisive: 2, events: [1, 2] }],
    ],
    [
      'a reapplication after removal is in force',
      [toEvent({ ...base, createdAt: at(3) }, 3), toEvent({ ...base, negated: true, createdAt: at(2) }, 2)],
      [{ status: 'in-force', decisive: 3, events: [2, 3] }],
    ],
    [
      'an application past its expiry is expired',
      [toEvent({ ...base, expiresAt: at(5) }, 1)],
      [{ status: 'expired', decisive: 1, events: [1] }],
    ],
    [
      'a label removed from the DID stays in force while it stands on the profile record',
      [
        toEvent({ ...base, negated: true, createdAt: at(3) }, 3),
        toEvent({ ...base, createdAt: at(2) }, 2),
        toEvent({ ...base, subjectUri: PROFILE }, 1),
      ],
      [{ status: 'in-force', decisive: 1, events: [1, 2, 3] }],
    ],
    [
      'equal timestamps fall to the larger row id',
      [toEvent({ ...base, negated: true }, 7), toEvent(base, 4)],
      [{ status: 'removed', decisive: 7, events: [4, 7] }],
    ],
  ])('%s', (_, events, expected) => {
    for (const summary of [modelStates(events, now), summarize(labelStates(events, now))]) {
      expect(
        summary.map((state) => ({ status: state.status, decisive: state.decisive, events: state.events })),
      ).toEqual(expected)
    }
  })

  test('labels in force come first, then the most recently changed', () => {
    const events = [
      toEvent({ ...base, value: 'rude', negated: true, createdAt: at(4) }, 4),
      toEvent({ ...base, value: 'rude', createdAt: at(3) }, 3),
      toEvent({ ...base, value: 'old', negated: true, createdAt: at(2) }, 2),
      toEvent(base, 1),
    ]
    for (const summary of [modelStates(events, now), summarize(labelStates(events, now))]) {
      expect(summary.map((state) => [state.value, state.status])).toEqual([
        ['spam', 'in-force'],
        ['rude', 'removed'],
        ['old', 'removed'],
      ])
    }
  })
})

describe('labelStates', () => {
  test(
    'matches the reference model on generated histories',
    () => {
      fc.assert(
        fc.property(historyArb, nowArb, (events, now) => {
          expect(summarize(labelStates(events, now))).toEqual(modelStates(events, now))
        }),
        params,
      )
    },
    timeout,
  )

  test('matches the reference model on every short history of one label', () => {
    // Bounded exhaustive check: up to 3 events, each one of 24 shapes (expiry before, at and after now), ids in list order.
    const now = new Date(TIMES[1]!)
    const shapes: Draft[] = []
    for (const subjectUri of SUBJECTS)
      for (const createdAt of TIMES.slice(0, 2))
        for (const negated of [false, true])
          for (const expiresAt of [undefined, TIMES[1], TIMES[2]])
            shapes.push({ labelerDid: LABELERS[0], value: 'spam', subjectUri, createdAt, negated, expiresAt })
    let histories: Draft[][] = [[]]
    for (let length = 0; length < 3; length++) {
      for (const history of histories) {
        const events = history.map((draft, index) => toEvent(draft, index + 1))
        expect(summarize(labelStates(events, now))).toEqual(modelStates(events, now))
      }
      histories = histories.flatMap((history) => shapes.map((shape) => [...history, shape]))
    }
    for (const history of histories) {
      const events = history.map((draft, index) => toEvent(draft, index + 1))
      expect(summarize(labelStates(events, now))).toEqual(modelStates(events, now))
    }
  })

  test(
    'does not depend on the order events arrive in',
    () => {
      const arb = historyArb.chain((events) =>
        fc.tuple(fc.constant(events), fc.shuffledSubarray(events, { minLength: events.length })),
      )
      fc.assert(
        fc.property(arb, nowArb, ([events, shuffled], now) => {
          expect(summarize(labelStates(shuffled, now))).toEqual(summarize(labelStates(events, now)))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'every event lands in exactly one state, under its own labeler and value, oldest first',
    () => {
      fc.assert(
        fc.property(historyArb, nowArb, (events, now) => {
          const states = labelStates(events, now)
          expect(states.flatMap((state) => state.events.map((event) => event.id)).toSorted(byNumber)).toEqual(
            events.map((event) => event.id).toSorted(byNumber),
          )
          expect(new Set(states.map(keyOf)).size).toBe(states.length)
          for (const state of states) {
            for (const event of state.events) expect(keyOf(event)).toBe(keyOf(state))
            for (let index = 1; index < state.events.length; index++)
              expect(isNewer(state.events[index]!, state.events[index - 1]!)).toBe(true)
            expect(state.events).toContain(state.decisive)
          }
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'an older event superseded on its own record changes no status',
    () => {
      const arb = historyArb
        .filter((events) => events.length > 0)
        .chain((events) =>
          fc.record({
            events: fc.constant(events),
            anchor: fc.constantFrom(...events),
            time: fc.nat(),
            negated: fc.boolean(),
            expiresAt: fc.option(fc.constantFrom(...TIMES), { nil: undefined }),
          }),
        )
      fc.assert(
        fc.property(arb, nowArb, ({ events, anchor, time, negated, expiresAt }, now) => {
          const earlier = [BEFORE_ALL, ...TIMES.filter((iso) => instant(iso) < instant(anchor.createdAt))]
          const createdAt = earlier[time % earlier.length]!
          // The newest id, but an older creation time: time must outrank arrival order.
          const older = toEvent({ ...anchor, createdAt, negated, expiresAt }, events.length + 1)
          const before = summarize(labelStates(events, now))
          const after = summarize(labelStates([...events, older], now))
          expect(withoutEvents(after)).toEqual(withoutEvents(before))
          const eventsOf = (states: Summary[]) =>
            states.find((state) => keyOf({ labelerDid: state.labeler, value: state.value }) === keyOf(anchor))!.events
          expect(eventsOf(after).toSorted(byNumber)).toEqual([...eventsOf(before), older.id].toSorted(byNumber))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'a fresh permanent application on either record puts the label in force with that event decisive',
    () => {
      const arb = historyArb
        .filter((events) => events.length > 0)
        .chain((events) =>
          fc.tuple(fc.constant(events), fc.constantFrom(...events), fc.constantFrom(...SUBJECTS), nowArb),
        )
      fc.assert(
        fc.property(arb, ([events, anchor, subjectUri, now]) => {
          const fresh = toEvent(
            { ...anchor, subjectUri, negated: false, createdAt: AFTER_ALL, expiresAt: undefined },
            0,
          )
          const state = labelStates([...events, fresh], now).find((each) => keyOf(each) === keyOf(anchor))
          expect(state?.status).toBe('in-force')
          expect(state?.decisive).toBe(fresh)
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'removing a label from every record it was applied to takes it out of force',
    () => {
      const arb = historyArb
        .filter((events) => events.length > 0)
        .chain((events) => fc.tuple(fc.constant(events), fc.constantFrom(...events), nowArb))
      fc.assert(
        fc.property(arb, ([events, anchor, now]) => {
          const subjects = new Set(events.filter((event) => keyOf(event) === keyOf(anchor)).map((e) => e.subjectUri))
          const removals = [...subjects].map((subjectUri, index) =>
            toEvent({ ...anchor, subjectUri, negated: true, createdAt: AFTER_ALL }, events.length + 1 + index),
          )
          const after = labelStates([...events, ...removals], now)
          expect(after.find((each) => keyOf(each) === keyOf(anchor))?.status).toBe('removed')
          expect(activeLabels([...events, ...removals], now).map(keyOf)).not.toContain(keyOf(anchor))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'removing a label from one record leaves it in force while it stands on the other',
    () => {
      const arb = historyArb.chain((events) => fc.tuple(fc.constant(events), fc.constantFrom(...SUBJECTS), nowArb))
      fc.assert(
        fc.property(arb, ([events, removedFrom, now]) => {
          const [kept] = SUBJECTS.filter((subject) => subject !== removedFrom)
          const base = { labelerDid: LABELERS[1], value: 'fresh', createdAt: AFTER_ALL, expiresAt: undefined }
          const application = toEvent({ ...base, subjectUri: kept!, negated: false }, events.length + 1)
          const removal = toEvent({ ...base, subjectUri: removedFrom, negated: true }, events.length + 2)
          const state = labelStates([...events, application, removal], now).find((each) => each.value === 'fresh')
          expect(state?.status).toBe('in-force')
          expect(state?.decisive).toBe(application)
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'labels with disjoint labelers or values do not affect each other',
    () => {
      fc.assert(
        fc.property(historyArb, historyArb, nowArb, (first, second, now) => {
          // Move the second history onto values the first cannot use, and give it distinct ids.
          const moved = second.map((event) => ({ ...event, id: event.id + 100, value: `other ${event.value}` }))
          const combined = summarize(labelStates([...first, ...moved], now))
          const firstKeys = new Set(first.map(keyOf))
          const project = (states: Summary[]) =>
            states.filter((state) => firstKeys.has(keyOf({ labelerDid: state.labeler, value: state.value })))
          expect(project(combined)).toEqual(summarize(labelStates(first, now)))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'the DID and the profile record are interchangeable',
    () => {
      fc.assert(
        fc.property(historyArb, nowArb, (events, now) => {
          const swapped = events.map((event) => ({ ...event, subjectUri: event.subjectUri === DID ? PROFILE : DID }))
          expect(summarize(labelStates(swapped, now))).toEqual(summarize(labelStates(events, now)))
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'as time passes, labels only leave force, never enter it',
    () => {
      fc.assert(
        fc.property(historyArb, nowArb, nowArb, (events, a, b) => {
          const [earlier, later] = a <= b ? [a, b] : [b, a]
          const inForceAt = (now: Date) => new Set(activeLabels(events, now).map(keyOf))
          const atEarlier = inForceAt(earlier)
          for (const key of inForceAt(later)) expect(atEarlier).toContain(key)
        }),
        params,
      )
    },
    timeout,
  )

  // Contract: "newest" is by creation instant. createdAt is any valid datetime (offsets and any fraction
  // precision are allowed), and compareEvents orders the raw strings, so the same history in another
  // representation can flip a label's status.
  test('orders events by instant when timestamps use different valid representations', () => {
    const now = new Date(AFTER_ALL)
    const base = { labelerDid: LABELERS[0], value: 'spam', subjectUri: DID }
    const events = [
      toEvent({ ...base, negated: false, createdAt: '2026-01-01T01:00:00+02:00' }, 1),
      toEvent({ ...base, negated: true, createdAt: '2026-01-01T00:00:00Z' }, 2),
    ]
    expect(activeLabels(events, now)).toEqual([])
  })

  // Run with `bun test --todo` once compareEvents compares instants instead of strings.
  test(
    'matches the reference model when timestamps use varied valid representations',
    () => {
      const arb = historyArb.chain((events) =>
        fc
          .array(fc.integer({ min: 0, max: 3 }), { minLength: events.length * 2, maxLength: events.length * 2 })
          .map((styles) =>
            events.map((event, index) => ({
              ...event,
              createdAt: represent(event.createdAt, styles[index * 2]!),
              ...(event.expiresAt && { expiresAt: represent(event.expiresAt, styles[index * 2 + 1]!) }),
            })),
          ),
      )
      fc.assert(
        fc.property(arb, nowArb, (events, now) => {
          expect(summarize(labelStates(events, now))).toEqual(modelStates(events, now))
        }),
        params,
      )
    },
    timeout,
  )
})

describe('activeLabels', () => {
  test(
    'returns the decisive event of each label in force, in state order',
    () => {
      fc.assert(
        fc.property(historyArb, nowArb, (events, now) => {
          const expected = modelStates(events, now).filter((state) => state.status === 'in-force')
          expect(activeLabels(events, now).map((event) => event.id)).toEqual(expected.map((state) => state.decisive))
          for (const event of activeLabels(events, now)) expect(stands(event, now)).toBe(true)
        }),
        params,
      )
    },
    timeout,
  )
})

// ---- describeLabel ----

/** Bluesky's names for its global values, as social-app shows them. */
const GLOBAL_NAMES = new Map([
  ['!hide', 'Content Blocked'],
  ['!warn', 'Content Warning'],
  ['!no-unauthenticated', 'Sign-in Required'],
  ['porn', 'Adult Content'],
  ['sexual', 'Sexually Suggestive'],
  ['nudity', 'Non-sexual Nudity'],
  ['graphic-media', 'Graphic Media'],
  ['gore', 'Graphic Media'],
])

const LABEL_VALUES = [
  ...GLOBAL_NAMES.keys(),
  'spam',
  '!takedown',
  '',
  'constructor',
  '__proto__',
  'toString',
  'hasOwnProperty',
  'valueOf',
  'isPrototypeOf',
  '__defineGetter__',
]

type Definition = ComAtprotoLabelDefs.LabelValueDefinition

const valueArb = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...LABEL_VALUES) },
  { weight: 1, arbitrary: fc.string() },
)
const definitionArb = (identifier: fc.Arbitrary<string>): fc.Arbitrary<Definition> =>
  fc.record({
    identifier,
    severity: fc.constantFrom('inform', 'alert', 'none'),
    blurs: fc.constantFrom('content', 'media', 'none'),
    locales: fc.array(
      fc.record({
        lang: fc.constantFrom('en', 'en-US', 'en-GB', 'de', 'fr', 'ja'),
        name: fc.string({ maxLength: 8 }),
        description: fc.string({ maxLength: 8 }),
      }),
      { maxLength: 3 },
    ),
  })
const definitionsArb = fc.array(definitionArb(fc.constantFrom(...LABEL_VALUES.slice(7, 13))), { maxLength: 4 })

function modelDescribe(value: string, definitions: Definition[]): LabelInfo {
  const definition = definitions.find((candidate) => candidate.identifier === value)
  if (definition && definition.locales.length > 0) {
    const english = definition.locales.filter((strings) => strings.lang.startsWith('en'))
    const chosen = english.length > 0 ? english[0]! : definition.locales[0]!
    return { name: chosen.name, description: chosen.description, source: 'labeler' }
  }
  const global = GLOBAL_NAMES.get(value)
  return global === undefined ? { name: value, source: 'none' } : { name: global, source: 'global' }
}

describe('describeLabel', () => {
  test('prefers the labeler’s English strings over earlier locales', () => {
    const definition: Definition = {
      identifier: 'spam',
      severity: 'inform',
      blurs: 'none',
      locales: [
        { lang: 'de', name: 'Werbung', description: 'Unerwünscht.' },
        { lang: 'en', name: 'Spam', description: 'Unwanted.' },
      ],
    }
    expect(describeLabel('spam', [definition])).toEqual({ name: 'Spam', description: 'Unwanted.', source: 'labeler' })
  })

  test(
    'matches the reference model: labeler definition, then global name, then raw value',
    () => {
      const arb = fc.oneof(
        fc.tuple(valueArb, definitionsArb),
        // Definitions for the value itself, including ones whose locales are empty.
        valueArb.chain((value) =>
          fc.tuple(fc.constant(value), fc.array(definitionArb(fc.constant(value)), { maxLength: 2 })),
        ),
      )
      fc.assert(
        fc.property(arb, ([value, definitions]) => {
          const info = describeLabel(value, definitions)
          const expected = modelDescribe(value, definitions)
          expect({ name: info.name, source: info.source }).toEqual({ name: expected.name, source: expected.source })
          if (expected.source === 'labeler') expect(info.description).toBe(expected.description)
        }),
        params,
      )
    },
    timeout,
  )

  test(
    'definitions of other values never change a label’s name',
    () => {
      fc.assert(
        fc.property(valueArb, definitionsArb, (value, definitions) => {
          const unrelated = definitions.filter((definition) => definition.identifier !== value)
          expect(describeLabel(value, unrelated)).toEqual(describeLabel(value))
        }),
        params,
      )
    },
    timeout,
  )

  test('a value that names a built-in object property is still a raw value', () => {
    for (const value of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf']) {
      expect(describeLabel(value)).toEqual({ name: value, source: 'none' })
    }
  })
})
