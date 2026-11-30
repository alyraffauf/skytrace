const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const countFormat = new Intl.NumberFormat()
const compactFormat = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 })

/** A date such as `Nov 29, 2026`, in the viewer's locale and time zone. */
export const formatDate = (iso: string) => dateFormat.format(new Date(iso))

/** A date and time such as `Nov 29, 2026, 9:09 AM`, in the viewer's locale and time zone. */
export const formatDateTime = (iso: string) => dateTimeFormat.format(new Date(iso))

export const formatCount = (count: number) => countFormat.format(count)

/** `44.5M`, `3.98M`: big counts at a glance. Counts under 100,000 stay exact, such as `9,970`. */
export const formatCompact = (count: number) =>
  count < 100_000 ? countFormat.format(count) : compactFormat.format(count)

/** `1 member`, `1,772 members`. */
export const plural = (count: number, noun: string) => `${formatCount(count)} ${noun}${count === 1 ? '' : 's'}`

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * The first character of a name as a person sees it (a whole emoji, not half of one), uppercased
 * when that keeps it one character (`ß` stays `ß`, since it uppercases to `SS`), or `?` for an empty name.
 */
export function initialOf(name: string) {
  const first = graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment
  if (!first) return '?'
  const upper = first.toUpperCase()
  return [...graphemes.segment(upper)].length === 1 ? upper : first
}
