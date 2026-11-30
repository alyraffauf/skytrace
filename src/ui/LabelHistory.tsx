import { Link } from '@tanstack/solid-router'
import { For, Show } from 'solid-js'
import { formatDate } from '../lib/format'
import { labelStates, type LabelState } from '../lib/labels'
import { subjectEventsQuery, useQuery } from '../queries'
import { Loaded } from './Paged'
import { AccountName, Badge, StatusMeta, useLabelInfo } from './rows'

/** Every label any labeler has put on a subject, one row per label: in force first, then the rest. */
export function LabelHistory(props: { subject: string }) {
  const events = useQuery(() => subjectEventsQuery(props.subject))
  return (
    <Loaded query={events}>
      {(history) => (
        <Show when={history().length > 0} fallback={<p class="py-2 text-muted">No label events indexed.</p>}>
          <ul class="divide-y divide-line">
            <For each={labelStates(history(), new Date())}>{(state) => <LabelStateRow state={state} />}</For>
          </ul>
        </Show>
      )}
    </Loaded>
  )
}

function LabelStateRow(props: { state: LabelState }) {
  const info = useLabelInfo(
    () => props.state.labelerDid,
    () => props.state.value,
  )
  return (
    <li class="flex items-start gap-4 py-4">
      <div class="min-w-0 flex-1">
        <Link
          to="/label/$labeler/$value"
          params={{ labeler: props.state.labelerDid, value: props.state.value }}
          class="font-medium hover:text-accent"
        >
          {info().name}
        </Link>
        <p class="mt-1 flex items-center gap-2 text-muted">
          by <AccountName did={props.state.labelerDid} />
        </p>
        <Show when={props.state.events.length > 1}>
          <ol class="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs text-muted">
            <For each={props.state.events}>
              {(event) => (
                <li class="col-span-2 grid grid-cols-subgrid">
                  <span>{event.negated ? 'Removed' : 'Applied'}</span>
                  <span>{formatDate(event.createdAt)}</span>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </div>
      <StatusMeta badge={statusBadge(props.state)} date={statusDate(props.state)} />
    </li>
  )
}

function statusBadge(state: LabelState) {
  switch (state.status) {
    case 'in-force':
      return <Badge tone="accent">Active</Badge>
    case 'removed':
      return <Badge>Removed</Badge>
    case 'expired':
      return <Badge>Expired</Badge>
  }
}

/** The date that explains the status: when the label took effect, was removed, or lapsed. */
function statusDate(state: LabelState): string {
  const { decisive } = state
  if (state.status === 'expired' && decisive.expiresAt) return formatDate(decisive.expiresAt)
  return state.status === 'in-force' ? `since ${formatDate(decisive.createdAt)}` : formatDate(decisive.createdAt)
}
