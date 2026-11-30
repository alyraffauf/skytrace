import { describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'
import { initialOf, formatCompact, formatCount, formatDate, formatDateTime, plural } from './format'

// PROPTEST_RUNS scales every property (try 20000 with `--timeout 0`); PROPTEST_SEED replays the seed fast-check prints.
const runs = Number(process.env.PROPTEST_RUNS ?? 300)
const seed = process.env.PROPTEST_SEED ? Number(process.env.PROPTEST_SEED) : undefined
const params = { numRuns: runs, ...(seed !== undefined && { seed }) }
const timeout = Math.max(5_000, runs * 5)

/** The number written in a formatted count, ignoring grouping separators. */
const digitsOf = (text: string) => Number(text.replace(/\D/g, ''))

// Formatters follow the viewer's locale; the abbreviation checks are written for English suffixes.
const english = new Intl.NumberFormat().resolvedOptions().locale.startsWith('en')
const SUFFIXES: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }

/** Reads an English compact count such as `44.5M` back into a number, with its significant digits. */
function readCompact(text: string) {
  const match = /^(\d+(?:\.\d+)?)([KMBT])$/.exec(text)
  if (!match) throw new Error(`not a compact count: ${text}`)
  return {
    value: Number(match[1]) * SUFFIXES[match[2]!]!,
    significantDigits: match[1]!.replace('.', '').replace(/^0+/, '').replace(/0+$/, '').length,
    mantissa: Number(match[1]),
  }
}

/** The count a reader takes from `formatCompact`, exact or abbreviated. */
const readCount = (count: number) => {
  const text = formatCompact(count)
  return count < 100_000 ? digitsOf(text) : readCompact(text).value
}

const smallCountArb = fc.oneof(
  fc.integer({ min: 0, max: 99_999 }),
  fc.constantFrom(0, 1, 999, 1_000, 9_970, 9_999, 10_000, 99_998, 99_999),
)
const bigCountArb = fc.oneof(
  fc.integer({ min: 100_000, max: 999_999_999_999 }),
  fc.constantFrom(100_000, 100_001, 999_499, 999_500, 999_999, 1_000_000, 9_995_000, 44_500_000, 999_500_000),
)

describe('formatCompact', () => {
  test(
    'counts under 100,000 stay exact',
    () => {
      fc.assert(
        fc.property(smallCountArb, (count) => {
          expect(formatCompact(count)).toBe(formatCount(count))
          expect(digitsOf(formatCompact(count))).toBe(count)
        }),
        params,
      )
    },
    timeout,
  )

  test.skipIf(!english)('abbreviates from exactly 100,000', () => {
    expect(formatCompact(99_999)).toBe('99,999')
    expect(formatCompact(100_000)).toBe('100K')
    expect(formatCompact(44_500_000)).toBe('44.5M')
    expect(formatCompact(3_980_000)).toBe('3.98M')
  })

  test.skipIf(!english)(
    'a big count reads back within half a unit of its third significant digit',
    () => {
      fc.assert(
        fc.property(bigCountArb, (count) => {
          const { value, significantDigits, mantissa } = readCompact(formatCompact(count))
          const halfUnit = 0.5 * 10 ** (Math.floor(Math.log10(count)) - 2)
          expect(Math.abs(value - count)).toBeLessThanOrEqual(halfUnit + 1e-6 * count)
          expect(significantDigits).toBeLessThanOrEqual(3)
          // Rounding up rolls into the next suffix: 999,999 is 1M, not 1000K.
          expect(mantissa).toBeLessThan(1000)
        }),
        params,
      )
    },
    timeout,
  )

  test.skipIf(!english)(
    'never shows a larger count as a smaller number, across the exact/abbreviated boundary',
    () => {
      fc.assert(
        fc.property(fc.oneof(smallCountArb, bigCountArb), fc.oneof(smallCountArb, bigCountArb), (a, b) => {
          const [low, high] = a <= b ? [a, b] : [b, a]
          expect(readCount(low)).toBeLessThanOrEqual(readCount(high))
        }),
        params,
      )
    },
    timeout,
  )
})

describe('plural', () => {
  test.each([
    [1, 'member', `${formatCount(1)} member`],
    [0, 'member', `${formatCount(0)} members`],
    [2, 'member', `${formatCount(2)} members`],
    [1_772, 'member', `${formatCount(1_772)} members`],
  ])('plural(%p, %p)', (count, noun, expected) => {
    expect(plural(count, noun)).toBe(expected)
  })

  test(
    'uses the singular noun only for exactly one, after the exact count',
    () => {
      const countArb = fc.oneof(fc.integer({ min: -3, max: 3 }), fc.nat(), fc.constantFrom(0.5, 1.5, 2.25))
      fc.assert(
        fc.property(countArb, fc.string({ minLength: 1, maxLength: 10 }), (count, noun) => {
          const text = plural(count, noun)
          expect(text.startsWith(`${formatCount(count)} `)).toBe(true)
          expect(text.slice(formatCount(count).length + 1)).toBe(count === 1 ? noun : `${noun}s`)
        }),
        params,
      )
    },
    timeout,
  )
})

describe('formatDate and formatDateTime', () => {
  test(
    'depend only on the instant, not on how the timestamp is written',
    () => {
      const instantArb = fc
        .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2040, 0, 1) })
        .map((ms) => ms - (ms % 1000))
      const offsetArb = fc.constantFrom(-480, -300, 0, 60, 330, 840)
      fc.assert(
        fc.property(instantArb, offsetArb, (ms, offsetMinutes) => {
          const utc = new Date(ms).toISOString()
          const local = new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 19)
          const sign = offsetMinutes < 0 ? '-' : '+'
          const hours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, '0')
          const minutes = String(Math.abs(offsetMinutes) % 60).padStart(2, '0')
          const offset = `${local}${sign}${hours}:${minutes}`
          for (const format of [formatDate, formatDateTime]) {
            expect(format(offset)).toBe(format(utc))
            expect(format(utc.replace('.000Z', 'Z'))).toBe(format(utc))
          }
        }),
        params,
      )
    },
    timeout,
  )
})

describe('initialOf', () => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const firstGrapheme = (text: string) => [...segmenter.segment(text)][0]?.segment

  test('is the first character as a person sees it, never a broken half of one', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 12 }), (name) => {
        const initial = initialOf(name)
        const first = firstGrapheme(name.trim())
        if (first === undefined) return expect(initial).toBe('?')
        expect([...segmenter.segment(initial)]).toHaveLength(1)
        expect([first, first.toUpperCase()]).toContain(initial)
        if (!name.includes('\uFFFD')) expect(initial).not.toContain('\uFFFD')
      }),
      params,
    )
  })

  test('an emoji name keeps its whole emoji, as in the avatar that showed a replacement character', () => {
    expect(initialOf('🦌≈')).toBe('🦌')
    expect(initialOf('👩‍👩‍👧 family')).toBe('👩‍👩‍👧')
  })
})
