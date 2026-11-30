import type { InfiniteData, UseInfiniteQueryResult, UseQueryResult } from '@tanstack/solid-query'
import {
  children,
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  type Accessor,
  type JSX,
} from 'solid-js'
import { ReadableError, type Page } from '../api/clients'
import { pagedQuery, useInfiniteQuery } from '../queries'

/**
 * Shows a query's loading and error states, then its content. Children render once and read the
 * data through an accessor, so new data (such as another page) updates the DOM in place instead of
 * rebuilding it. Data already shown stays up even if a later refetch fails.
 */
export function Loaded<T>(props: {
  query: UseQueryResult<T> | UseInfiniteQueryResult<T>
  children: (data: Accessor<T>) => JSX.Element
}) {
  return (
    <Switch fallback={<p class="py-2 text-muted">Loading…</p>}>
      <Match when={props.query.data !== undefined && { data: props.query.data as T }}>
        {(result) => props.children(() => result().data)}
      </Match>
      <Match when={props.query.isError}>
        <p class="py-2 text-muted">
          {props.query.error instanceof ReadableError ? props.query.error.message : 'Couldn’t load this.'}{' '}
          <button type="button" class="text-accent" onClick={() => props.query.refetch()}>
            Retry
          </button>
        </p>
      </Match>
    </Switch>
  )
}

/**
 * A tab's total. Sources count records before SkyTrace checks them, so the raw count can include
 * rows that are then left out. Once the tab's list (`options`) has loaded every page, its total
 * becomes the number of rows shown, so the tab and its list agree.
 */
export function useSettledCount<P extends Page<unknown>>(
  options: () => ReturnType<typeof pagedQuery<P>>,
  raw: () => number | undefined,
) {
  // A disabled observer of the same query: it never fetches, but sees the pages the tab loads.
  const loaded = useInfiniteQuery(() => ({ ...options(), enabled: false }))
  return () =>
    loaded.data && !loaded.hasNextPage ? loaded.data.pages.reduce((total, page) => total + page.items.length, 0) : raw()
}

/**
 * A cursor-paginated list that fetches the next page whenever its end scrolls into view.
 * A page that adds no rows (such as a scan that found nothing) leaves the end in view, so loading continues.
 */
export function Paged<P extends Page<unknown>>(props: {
  query: UseInfiniteQueryResult<InfiniteData<P>>
  empty: string
  children: (item: P['items'][number]) => JSX.Element
  /** Column headings shown above the rows. */
  header?: JSX.Element
  /** A short status line, such as how much of a scan has been checked. */
  progress?: (pages: P[]) => string | undefined
}) {
  const header = children(() => props.header)
  const [endInView, setEndInView] = createSignal(false)
  const observeEnd = (sentinel: HTMLElement) => {
    const observer = new IntersectionObserver(([entry]) => setEndInView(entry?.isIntersecting ?? false), {
      rootMargin: '600px 0px',
    })
    observer.observe(sentinel)
    onCleanup(() => observer.disconnect())
  }
  createEffect(() => {
    const query = props.query
    if (endInView() && query.hasNextPage && !query.isFetching && !query.isError) void query.fetchNextPage()
  })

  return (
    <Loaded query={props.query}>
      {(data) => {
        const items = () => data().pages.flatMap((page) => page.items)
        return (
          <>
            {header()}
            <Show
              when={items().length > 0 || props.query.hasNextPage}
              fallback={<p class="py-2 text-muted">{props.empty}</p>}
            >
              <ul class="divide-y divide-line">
                <For each={items()}>{(item) => props.children(item)}</For>
              </ul>
            </Show>
            <div class="flex items-center gap-4 text-muted empty:hidden">
              <Show when={props.progress?.(data().pages)}>{(text) => <span class="pt-4">{text()}</span>}</Show>
              <Show when={props.query.isFetchingNextPage}>
                <span class="pt-4">Loading…</span>
              </Show>
              <Show when={props.query.isFetchNextPageError}>
                <span class="pt-4">
                  Couldn’t load more.{' '}
                  <button type="button" class="text-accent" onClick={() => props.query.fetchNextPage()}>
                    Retry
                  </button>
                </span>
              </Show>
            </div>
            <div ref={observeEnd} aria-hidden="true" class="h-px" />
          </>
        )
      }}
    </Loaded>
  )
}
