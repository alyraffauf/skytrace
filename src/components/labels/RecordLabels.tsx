import { actorReference } from '../../data/recordResults'
import { MiniActor } from '../actors/ActorIdentity'
import { useLabelState } from '../../hooks/useLabelState'
import { LabelDetails, LabelDetail } from './LabelDetails'
import type { LabelEvent } from '../../types'

export function RecordLabels({
  title,
  labels,
  hasUnavailableLabels,
  displayNames,
}: {
  title: string
  hasUnavailableLabels?: boolean
  labels: LabelEvent[]
  displayNames?: ReadonlyMap<string, string>
}) {
  return (
    <LabelDetails title={title}>
      {labels.map((label) => (
        <RecordLabel key={label.id} label={label} displayName={displayNames?.get(label.id)} />
      ))}
      {hasUnavailableLabels && (
        <li className="py-0.5 text-xs text-zinc-500 dark:text-zinc-400">Some label events are unavailable.</li>
      )}
    </LabelDetails>
  )
}

function RecordLabel({ label, displayName }: { label: LabelEvent; displayName?: string }) {
  const state = useLabelState(label)
  return (
    <LabelDetail label={label} displayName={displayName} status={state === 'Active' ? undefined : state}>
      <MiniActor actor={actorReference(label.sourceDid)} label="By" />
    </LabelDetail>
  )
}
