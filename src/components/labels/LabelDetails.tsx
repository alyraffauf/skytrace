import type { ReactNode } from 'react'
import { LabelValue } from './LabelValue'
import type { LabelEvent } from '../../types'
import { formatDate, formatDateTime } from '../../lib/dates'

export function LabelDetails({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-2 border-l-2 border-violet-200 pl-2.5 dark:border-violet-900">
      <h3 className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{title}</h3>
      <ul className="mt-0.5">{children}</ul>
    </section>
  )
}

export function LabelDetail({
  label,
  displayName,
  status,
  showTime = false,
  children,
}: {
  label: LabelEvent
  displayName?: string
  status?: string
  showTime?: boolean
  children?: ReactNode
}) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-0.5 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <LabelValue
          issuer={label.sourceDid}
          value={label.value}
          displayName={displayName}
          className="truncate font-semibold text-zinc-900 dark:text-zinc-100"
        />
        {status && <span className="shrink-0 text-zinc-500 dark:text-zinc-400">{status}</span>}
      </div>
      <time dateTime={label.createdAt} className="text-zinc-500 dark:text-zinc-400">
        {(showTime ? formatDateTime : formatDate)(label.createdAt) ?? 'Date unknown'}
      </time>
      {children && <div className="col-span-2 mt-0.5 min-w-0">{children}</div>}
    </li>
  )
}
