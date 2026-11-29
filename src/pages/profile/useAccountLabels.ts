import { useEffect } from 'react'
import type { PublicDataService } from '../../data/publicData'
import type { Did } from '@atcute/lexicons/syntax'
import type { LabelPagingState } from '../../data/labels/labelPaging'
import { queryKeys } from '../../data/queryKeys'
import type { LabelEvent, UnavailableItem } from '../../types'
import { usePagedRecords } from '../../hooks/usePagedRecords'

export function useAccountLabels(did: Did, service: PublicDataService) {
  const index = service.labelview
  const key = queryKeys.profileTab(did, 'labels')
  const query = usePagedRecords<LabelEvent | UnavailableItem, LabelPagingState | string>(
    index ? [...key, index.origin] : key,
    (cursor, signal) =>
      index
        ? index.subjectEvents(did, typeof cursor === 'string' ? cursor : undefined, signal)
        : service.labelHistory.page(did, typeof cursor === 'object' ? cursor : undefined, signal),
  )
  const shouldLoadNextPage =
    !index && query.data?.pages.length === 1 && query.hasNextPage && !query.isFetching && !query.isError
  const { fetchNextPage } = query
  useEffect(() => {
    if (shouldLoadNextPage) void fetchNextPage()
  }, [shouldLoadNextPage, fetchNextPage])
  return query
}
