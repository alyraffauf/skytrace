import type { LabelEvent } from '../api/labels'
import type { ComAtprotoLabelDefs } from '@atcute/atproto'

type LabelStatus = 'in-force' | 'removed' | 'expired'

/**
 * One label from one labeler on a subject: where it stands now, and every event that got it there.
 * An account's history covers its DID and its profile record. A labeler can apply and remove a
 * label on each separately, so the label counts as in force while it stands on either one.
 */
export type LabelState = {
  labelerDid: string
  value: string
  status: LabelStatus
  /** The event the status and its date come from: the newest application still in force, or else the newest event. */
  decisive: LabelEvent
  /** Oldest first, across every record the label was applied to. */
  events: LabelEvent[]
}

/** Groups events by labeler and value. Labels in force come first, then the most recently changed. */
export function labelStates(events: LabelEvent[], now: Date): LabelState[] {
  const groups = Map.groupBy(events, (event) => `${event.labelerDid} ${event.value}`)
  const states = [...groups.values()].map((group): LabelState => {
    const sorted = group.toSorted(compareEvents)
    // Each record's own newest event decides whether the label still stands on that record.
    const perRecord = [...Map.groupBy(sorted, (event) => event.subjectUri).values()].map((record) => record.at(-1)!)
    const inForce = perRecord.filter((latest) => statusOf(latest, now) === 'in-force')
    const decisive = inForce.length > 0 ? newest(inForce) : sorted.at(-1)!
    return {
      labelerDid: decisive.labelerDid,
      value: decisive.value,
      status: statusOf(decisive, now),
      decisive,
      events: sorted,
    }
  })
  return states.toSorted((a, b) => {
    if ((a.status === 'in-force') !== (b.status === 'in-force')) return a.status === 'in-force' ? -1 : 1
    return compareEvents(b.events.at(-1)!, a.events.at(-1)!)
  })
}

const newest = (events: LabelEvent[]) => events.reduce((best, event) => (compareEvents(event, best) > 0 ? event : best))

function statusOf(latest: LabelEvent, now: Date): LabelStatus {
  if (latest.negated) return 'removed'
  if (latest.expiresAt && new Date(latest.expiresAt) <= now) return 'expired'
  return 'in-force'
}

/** The newest application of every label currently in force. */
export const activeLabels = (events: LabelEvent[], now: Date): LabelEvent[] =>
  labelStates(events, now)
    .filter((state) => state.status === 'in-force')
    .map((state) => state.decisive)

/**
 * Orders events oldest first, with the event id breaking ties between events created at the same
 * instant. Labelers write `createdAt` with any offset and fraction length, so compare instants, not text.
 */
const compareEvents = (a: LabelEvent, b: LabelEvent) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id

export type LabelInfo = { name: string; description?: string; source: 'labeler' | 'global' | 'none' }

/**
 * Display strings for Bluesky's global label values. `@atproto/api` defines their behavior but ships no
 * names; these match social-app's `useGlobalLabelStrings`.
 */
const GLOBAL_LABELS: Record<string, { name: string; description: string }> = {
  '!hide': { name: 'Content Blocked', description: 'This content has been hidden by the moderators.' },
  '!warn': { name: 'Content Warning', description: 'This content has received a general warning from moderators.' },
  '!no-unauthenticated': {
    name: 'Sign-in Required',
    description: 'This user has requested that their content only be shown to signed-in users.',
  },
  porn: { name: 'Adult Content', description: 'Explicit sexual images.' },
  sexual: { name: 'Sexually Suggestive', description: 'Does not include nudity.' },
  nudity: { name: 'Non-sexual Nudity', description: 'E.g. artistic nudes.' },
  'graphic-media': { name: 'Graphic Media', description: 'Explicit or potentially disturbing media.' },
  gore: { name: 'Graphic Media', description: 'Explicit or potentially disturbing media.' },
}

/** The labeler's own definition wins, then Bluesky's global strings, then the raw value. */
export function describeLabel(value: string, definitions: ComAtprotoLabelDefs.LabelValueDefinition[] = []): LabelInfo {
  const definition = definitions.find((candidate) => candidate.identifier === value)
  const locale =
    definition?.locales.find((strings) => strings.lang.toLowerCase().startsWith('en')) ?? definition?.locales[0]
  if (locale) return { name: locale.name, description: locale.description, source: 'labeler' }
  if (Object.hasOwn(GLOBAL_LABELS, value)) return { ...GLOBAL_LABELS[value]!, source: 'global' }
  return { name: value, source: 'none' }
}
