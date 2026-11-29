import { LoadingRowContents } from '../records/LoadingRowContents'
import { ExclamationTriangleIcon, InboxIcon } from '@heroicons/react/24/outline'
import { ClientResponseError } from '@atcute/client'

export function LoadingRows({ count = 3 }: { count?: number }) {
  return (
    <div
      aria-label="Loading"
      aria-live="polite"
      className="divide-y divide-zinc-200 border-b border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800"
    >
      <span className="sr-only" role="status">
        Loading public records…
      </span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex min-h-14 items-center gap-2.5 py-2">
          <LoadingRowContents />
        </div>
      ))}
    </div>
  )
}

export function EmptyState({
  title,
  children,
  action,
  className = '',
}: {
  title: string
  children?: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  return (
    <section className={`border-b border-zinc-200 px-6 py-8 text-center dark:border-zinc-800 ${className}`}>
      <InboxIcon className="mx-auto size-6 text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
      <h2 className="mt-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
      {children && (
        <p className="mx-auto mt-1 max-w-md text-sm leading-5 text-zinc-600 dark:text-zinc-400">{children}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </section>
  )
}

export function ErrorState({
  resourceLabel,
  error,
  mode = 'initial',
  retry,
  isRetrying = false,
}: {
  resourceLabel: string
  error?: Error
  mode?: 'initial' | 'refresh'
  retry?: () => void
  isRetrying?: boolean
}) {
  const refreshing = mode === 'refresh'
  const message = refreshing
    ? `Showing previously loaded ${resourceLabel}. Try again in a moment.`
    : error
      ? readableError(error)
      : 'Try again in a moment.'
  return (
    <div role="alert">
      <EmptyState
        title={`Couldn't ${refreshing ? 'refresh' : 'load'} ${resourceLabel}`}
        className={refreshing ? '' : 'mt-8 border-none py-12 sm:mt-12'}
        action={
          retry && (
            <button
              type="button"
              disabled={isRetrying}
              onClick={retry}
              className="inline-flex min-h-9 items-center justify-center rounded-sm border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              {isRetrying ? 'Trying again…' : 'Retry'}
            </button>
          )
        }
      >
        {message}
      </EmptyState>
    </div>
  )
}

function readableError(error: Error): string {
  if (!(error instanceof ClientResponseError)) return error.message
  if (error.status === 404) return "We couldn't find that account or public record."
  if (error.status === 429) return 'The public service is busy. Wait a moment, then retry.'
  if (error.status >= 500) return 'A public data service is temporarily unavailable.'
  return error.description || 'The public service rejected this request.'
}

export function UnavailableCard({ reason }: { reason: string }) {
  return (
    <div className="flex min-h-12 items-center gap-2.5 py-2 text-sm text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800">
      <ExclamationTriangleIcon className="size-4 shrink-0 text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
      <span>{reason}</span>
    </div>
  )
}
