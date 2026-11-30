import { AppBskyGraphDefs } from '@atcute/bluesky'
import { describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'
import { LIST_TYPES } from '../../runtime-config'
import { LIST_KINDS, listKindOf } from './lists'

const numRuns = Number(process.env.PROPTEST_RUNS) || 200

// The list purposes the Bluesky lexicon defines, taken from the lexicon itself rather than from lists.ts.
const LEXICON_PURPOSES: string[] = [
  AppBskyGraphDefs.modlistSchema.expected,
  AppBskyGraphDefs.curatelistSchema.expected,
  AppBskyGraphDefs.referencelistSchema.expected,
]

describe('LIST_KINDS', () => {
  test('every configurable list type has a kind, and no kind exists without a type', () => {
    expect(Object.keys(LIST_KINDS).toSorted()).toEqual([...LIST_TYPES].toSorted())
  })

  test('each kind is built on a distinct purpose from the Bluesky lexicon', () => {
    const purposes = LIST_TYPES.map((type) => LIST_KINDS[type].purpose)
    expect(new Set(purposes).size).toBe(purposes.length)
    for (const purpose of purposes) expect(LEXICON_PURPOSES).toContain(purpose)
  })

  // Section ids become element ids on the profile page, and names are what a list's badge shows.
  test('section ids, names and titles are unique and non-empty', () => {
    for (const field of ['section', 'name', 'title'] as const) {
      const values = LIST_TYPES.map((type) => LIST_KINDS[type][field])
      expect(new Set(values).size).toBe(values.length)
      for (const value of values) expect(value.trim()).not.toBe('')
    }
  })
})

describe('listKindOf', () => {
  test('is the inverse of each kind’s purpose', () => {
    for (const type of LIST_TYPES) expect(listKindOf(LIST_KINDS[type].purpose)).toBe(LIST_KINDS[type])
  })

  test('knows nothing about any other purpose', () => {
    const known = new Set(LIST_TYPES.map((type) => LIST_KINDS[type].purpose))
    const nearMisses = fc
      .constantFrom(...known)
      .chain((purpose) =>
        fc.oneof(
          fc.constant(purpose.toUpperCase()),
          fc.constant(` ${purpose}`),
          fc.constant(purpose.replace('#', '.')),
          fc.constant(purpose.slice(0, -1)),
          fc.constant(`${purpose}x`),
        ),
      )
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' }), nearMisses), (purpose) => {
        fc.pre(!known.has(purpose))
        expect(listKindOf(purpose)).toBeUndefined()
      }),
      { numRuns },
    )
  })
})
