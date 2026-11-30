// The pure pieces FacetedText and DetectedText in RichText.tsx render from: `segmentize` splits a
// post's text at its facets' UTF-8 byte offsets, and `tokenize` finds mentions, links and hashtags
// in text without facets. Every segment or token is rendered, so together they must reproduce the
// text exactly.
import type { AppBskyRichtextFacet } from '@atcute/bluesky'
import { tokenize } from '@atcute/bluesky-richtext-parser'
import { segmentize } from '@atcute/bluesky-richtext-segmenter'
import { describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'
import { isWebUrl, sortFacets } from '../lib/richtext'

// PROPTEST_RUNS=20000 bun test src/ui/richtext.test.ts for a long search.
const numRuns = Number(process.env.PROPTEST_RUNS) || 300

type Facet = AppBskyRichtextFacet.Main
type Feature = Facet['features'][number]

const encoder = new TextEncoder()
/** UTF-8 length as a PDS counts it; TextEncoder writes a lone surrogate as U+FFFD, three bytes. */
const utf8Length = (text: string) => encoder.encode(text).length

/** Code point boundaries of a string: its UTF-16 index and UTF-8 byte offset, from start to end. */
function boundaries(text: string) {
  const points = [{ utf16: 0, utf8: 0 }]
  for (const char of text) {
    const last = points[points.length - 1]!
    points.push({ utf16: last.utf16 + char.length, utf8: last.utf8 + utf8Length(char) })
  }
  return points
}

// ---------------------------------------------------------------------------------------------
// Generators

/** Characters a post can hold, weighted towards the UTF-8 width boundaries the segmenter counts by. */
const unit = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...'abc xyz.@#/:\n'.split('')) },
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      '\u007f',
      '\u0080',
      'é',
      '߿',
      'ࠀ',
      '日本語',
      '퟿',
      '',
      '￿',
      '\u{10000}',
      '\u{10ffff}',
      '😀',
      '👍🏽',
      '👨‍👩‍👧',
      '🇺🇸',
      '❤️',
      'é',
      'กั',
      '＠',
      '​',
    ),
  },
  // Lone surrogates cannot travel in a CBOR record but can in JSON, and two in a row may pair up.
  { weight: 1, arbitrary: fc.constantFrom('\ud800', '\udbff', '\udc00', '\udfff') },
  // ASCII runs long enough for the segmenter's eight-at-a-time fast path.
  { weight: 2, arbitrary: fc.string({ unit: fc.constantFrom(...'abcdefgh '.split('')), minLength: 7, maxLength: 20 }) },
  { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 3 }) },
)
const text = fc.array(unit, { maxLength: 25 }).map((units) => units.join(''))

/** Distinct feature lists, so each facet's features identify it by reference. */
const features: fc.Arbitrary<Feature[]> = fc
  .array(
    fc.oneof(
      fc.constant<Feature>({ $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:abc' }),
      fc.constant<Feature>({ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com' }),
      fc.constant<Feature>({ $type: 'app.bsky.richtext.facet#tag', tag: 'tag' }),
    ),
    { minLength: 1, maxLength: 2 },
  )
  .map((list) => list.map((feature) => ({ ...feature })))

const facet = (byteStart: number, byteEnd: number, list: Feature[]): Facet => ({
  index: { byteStart, byteEnd },
  features: list,
})

/** Facets as a record may hold them: in or out of range, reversed, zero-length, mid-character, fractional or negative. */
const anyFacets = (length: number) => {
  const offset = fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 0, max: length + 4 }) },
    { weight: 1, arbitrary: fc.integer({ min: -4, max: -1 }) },
    { weight: 1, arbitrary: fc.constantFrom(2 ** 31, Number.MAX_SAFE_INTEGER, 0.5, length + 0.5) },
  )
  const list = fc.oneof({ weight: 5, arbitrary: features }, { weight: 1, arbitrary: fc.constant<Feature[]>([]) })
  return fc.array(
    fc.tuple(offset, offset, list).map(([start, end, featureList]) => facet(start, end, featureList)),
    { maxLength: 6 },
  )
}

/** Facets on code point boundaries, with no constraint on order or overlap. */
const alignedFacets = (value: string) => {
  const offsets = boundaries(value).map((point) => point.utf8)
  return fc.array(
    fc
      .tuple(fc.constantFrom(...offsets), fc.constantFrom(...offsets), features)
      .map(([a, b, list]) => facet(Math.min(a, b), Math.max(a, b), list)),
    { maxLength: 6 },
  )
}

/** Facets on code point boundaries, sorted and non-overlapping, as Bluesky's own client writes them. */
const wellFormedFacets = (value: string) => {
  const offsets = boundaries(value).map((point) => point.utf8)
  return fc
    .tuple(fc.uniqueArray(fc.constantFrom(...offsets), { maxLength: 8 }), fc.array(features, { minLength: 4 }))
    .map(([cuts, lists]) => {
      const sorted = cuts.toSorted((a, b) => a - b)
      const facets: Facet[] = []
      for (let i = 0; i + 1 < sorted.length; i += 2) facets.push(facet(sorted[i]!, sorted[i + 1]!, lists[i / 2]!))
      return facets
    })
}

// ---------------------------------------------------------------------------------------------

describe('segmentize', () => {
  test('segments are non-empty, and concatenate back to the text, whatever the facets', () => {
    fc.assert(
      fc.property(
        text.chain((value) => fc.tuple(fc.constant(value), anyFacets(utf8Length(value)))),
        ([value, facets]) => {
          const segments = segmentize(value, facets)
          expect(segments.map((segment) => segment.text).join('')).toBe(value)
          if (value !== '') for (const segment of segments) expect(segment.text).not.toBe('')
        },
      ),
      { numRuns },
    )
  })

  test('sorted, non-overlapping facets mark exactly the bytes they cover', () => {
    fc.assert(
      fc.property(
        text.chain((value) => fc.tuple(fc.constant(value), wellFormedFacets(value))),
        ([value, facets]) => {
          const points = boundaries(value)
          const at = (utf8: number) => points.find((point) => point.utf8 === utf8)!.utf16
          // Expected segments, worked out from TextEncoder's byte offsets.
          const expected: { text: string; features: Feature[] | undefined }[] = []
          let cursor = 0
          for (const { index, features: list } of facets) {
            if (index.byteStart > cursor)
              expected.push({ text: value.slice(at(cursor), at(index.byteStart)), features: undefined })
            if (index.byteEnd > index.byteStart)
              expected.push({ text: value.slice(at(index.byteStart), at(index.byteEnd)), features: list })
            cursor = index.byteEnd
          }
          if (at(cursor) < value.length) expected.push({ text: value.slice(at(cursor)), features: undefined })
          if (expected.length === 0) expected.push({ text: value, features: undefined })
          const segments = segmentize(value, facets)
          expect(segments).toEqual(expected)
          segments.forEach((segment, i) => expect(segment.features).toBe(expected[i]!.features))
        },
      ),
      { numRuns },
    )
  })

  test('a segment carries a facet’s features only for text inside that facet’s byte range', () => {
    fc.assert(
      fc.property(
        text.chain((value) => fc.tuple(fc.constant(value), alignedFacets(value))),
        ([value, facets]) => {
          let byte = 0
          for (const segment of segmentize(value, facets)) {
            const start = byte
            byte += utf8Length(segment.text)
            if (!segment.features) continue
            const owner = facets.find((candidate) => candidate.features === segment.features)!
            expect({ start, end: byte }).toEqual({
              start: Math.max(start, owner.index.byteStart),
              end: Math.min(byte, owner.index.byteEnd),
            })
          }
        },
      ),
      { numRuns },
    )
  })

  // Bluesky's client discards these before segmenting; they must not shift any other facet.
  test('reversed facets and facets without features change nothing', () => {
    fc.assert(
      fc.property(
        text.chain((value) =>
          fc.tuple(
            fc.constant(value),
            wellFormedFacets(value),
            fc.array(fc.tuple(fc.nat({ max: utf8Length(value) + 4 }), fc.nat({ max: 4 }), fc.boolean(), features), {
              minLength: 1,
              maxLength: 3,
            }),
            fc.array(fc.nat(), { minLength: 3, maxLength: 3 }),
          ),
        ),
        ([value, facets, extras, positions]) => {
          const ignored = extras.map(([start, width, reversed, list]) =>
            reversed ? facet(start + width + 1, start, list) : facet(start, start + width, []),
          )
          const mixed = [...facets]
          ignored.forEach((extra, i) => mixed.splice(positions[i]! % (mixed.length + 1), 0, extra))
          // An empty text may come back as one empty segment or none; both render nothing.
          const rendered = (list: Facet[]) => segmentize(value, list).filter((segment) => segment.text !== '')
          expect(rendered(mixed)).toEqual(rendered(facets))
        },
      ),
      { numRuns },
    )
  })

  // Contract: a facet marks its text wherever it sits in the list. Bluesky's client sorts facets by
  // byteStart before segmenting; atcute's segmenter assumes they are sorted, so a record listing a
  // later facet first renders the earlier mention as plain text. Guard: sort in FacetedText.
  test('facets listed out of order still mark their text once sorted', () => {
    const value = '@alice.test hi #tag'
    const mention = facet(0, 11, [{ $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:alice' }])
    const tag = facet(15, 19, [{ $type: 'app.bsky.richtext.facet#tag', tag: 'tag' }])
    expect(segmentize(value, sortFacets([tag, mention]))).toEqual(segmentize(value, [mention, tag]))
  })
})

describe('tokenize', () => {
  const markdown = fc.constantFrom(...'*_~`[]()<>\\@＠#＃$:!"\' \n'.split(''), 'http://', 'https://x.y', '.test', '](')
  const input = fc.oneof(
    fc.string({ maxLength: 80 }),
    fc.string({ unit: 'binary', maxLength: 40 }),
    fc.array(fc.oneof(markdown, unit), { maxLength: 60 }).map((parts) => parts.join('')),
  )

  test('tokens’ raw text concatenates back to the input, and nothing throws', () => {
    fc.assert(
      fc.property(input, (value) => {
        expect(
          tokenize(value)
            .map((token) => token.raw)
            .join(''),
        ).toBe(value)
      }),
      { numRuns },
    )
  })

  test('the tokens DetectedText links are what their raw text says', () => {
    fc.assert(
      fc.property(input, (value) => {
        for (const token of tokenize(value)) {
          if (token.type === 'mention') expect(token.raw.slice(1)).toBe(token.handle)
          if (token.type === 'autolink') {
            expect(token.url).toBe(token.raw)
            expect(token.url).toMatch(/^https?:\/\/\S*$/)
          }
          if (token.type === 'topic') expect(token.raw.slice(1)).toBe(token.name)
        }
      }),
      { numRuns },
    )
  })

  // Contract: DetectedText links only web addresses. Trimming trailing punctuation can leave a bare
  // scheme, which passes RichText's isWebUrl check and renders as a link to "http://".
  test('a bare scheme that the tokenizer calls an autolink is not linked', () => {
    for (const value of ['see http://. ok', 'https://),'])
      for (const token of tokenize(value)) if (token.type === 'autolink') expect(isWebUrl(token.url)).toBe(false)
  })
})
