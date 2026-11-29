import type { UseInfiniteQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { InfiniteScroll } from './InfiniteScroll'
import { ErrorState, LoadingRows } from '../ui/States'

export function PagedQueryView({
  query,
  resourceLabel,
  loadingCount = 3,
  children,
  paginationClassName,
  hasMore = query.hasNextPage,
}: {
  query: UseInfiniteQueryResult<unknown, Error>
  resourceLabel: string
  loadingCount?: number
  children: ReactNode
  hasMore?: boolean
  paginationClassName?: string
}) {
  const paginationError = query.isFetchNextPageError ? query.error : undefined
  if (query.isPending) return <LoadingRows count={loadingCount} />
  if (!query.data) {
    return (
      <ErrorState
        resourceLabel={resourceLabel}
        mode="initial"
        isRetrying={query.isFetching}
        retry={() => void query.refetch()}
      />
    )
  }
  return (
    <>
      {query.isRefetchError && (
        <ErrorState
          resourceLabel={resourceLabel}
          mode="refresh"
          isRetrying={query.isFetching}
          retry={() => void query.refetch()}
        />
      )}
      {children}
      {!query.isRefetchError && (
        <div className={paginationClassName}>
          <InfiniteScroll
            hasMore={hasMore}
            resetKey={query.data}
            disabled={query.isFetching}
            loading={query.isFetchingNextPage}
            error={paginationError}
            load={() => void query.fetchNextPage()}
          />
        </div>
      )}
    </>
  )
}
