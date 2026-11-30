import { AppBskyGraphStarterpack } from '@atcute/bluesky'
import { isDid } from '@atcute/lexicons/syntax'
import { useQueryClient, type QueryClient } from '@tanstack/solid-query'
import { useNavigate } from '@tanstack/solid-router'
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { searchActors } from '../api/search'
import { parseLookup, recordLocation, type Lookup } from '../lib/subject'
import { accountQuery, recordQuery, useQuery } from '../queries'
import { ImageOr } from './rows'

const SEARCH_DELAY_MS = 200
const MIN_QUERY_LENGTH = 2

const normalize = (value: string) => value.trim().replace(/^@/, '')

/** Handle, DID or link input with account suggestions, navigating to the page it names. `large` is the home page's. */
export function SearchBox(props: { large?: boolean; autofocus?: boolean }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [text, setText] = createSignal('')
  const [term, setTerm] = createSignal('')
  const [highlighted, setHighlighted] = createSignal(-1)
  const [open, setOpen] = createSignal(false)

  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))
  const onInput = (value: string) => {
    setText(value)
    setHighlighted(-1)
    setOpen(true)
    clearTimeout(timer)
    timer = setTimeout(() => setTerm(normalize(value)), SEARCH_DELAY_MS)
  }

  const results = useQuery(() => ({
    queryKey: ['search', term()],
    queryFn: () => searchActors(term()),
    enabled: term().length >= MIN_QUERY_LENGTH,
    staleTime: 60_000,
  }))
  // Suggestions for an older input stay hidden, so Enter never picks an account the input no longer names.
  const suggestions = () =>
    term().length >= MIN_QUERY_LENGTH && term() === normalize(text()) ? (results.data ?? []) : []

  const go = async (lookup: Lookup | undefined) => {
    if (!lookup) return
    clearTimeout(timer)
    setOpen(false)
    setText('')
    setTerm('')
    const list = await listLocation(queryClient, lookup).catch(() => undefined)
    if (list) navigate({ to: '/list/$did/$rkey', params: list })
    else navigate({ to: '/profile/$actor', params: { actor: lookup.actor } })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const count = suggestions().length
    if (event.key === 'ArrowDown' && count) {
      event.preventDefault()
      setOpen(true)
      setHighlighted((index) => (index + 1) % count)
    } else if (event.key === 'ArrowUp' && count) {
      event.preventDefault()
      setHighlighted((index) => (index <= 0 ? count - 1 : index - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const suggestion = suggestions()[highlighted()]
      void go(suggestion ? { kind: 'account', actor: suggestion.did } : parseLookup(text()))
    } else if (event.key === 'Escape') {
      setOpen(false)
      setHighlighted(-1)
    }
  }

  return (
    <div class="relative w-full">
      <svg
        viewBox="0 0 16 16"
        class={`pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted ${props.large ? 'left-4' : 'left-3'}`}
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        aria-hidden="true"
      >
        <circle cx="7" cy="7" r="4.5" />
        <path d="m10.5 10.5 3 3" />
      </svg>
      <input
        type="search"
        role="combobox"
        aria-label="Search accounts"
        aria-expanded={open() && suggestions().length > 0}
        aria-controls="search-suggestions"
        aria-activedescendant={highlighted() >= 0 ? `suggestion-${highlighted()}` : undefined}
        autocomplete="off"
        spellcheck={false}
        placeholder="Handle, DID or link"
        // The home page's main search takes focus as soon as it appears.
        ref={(input) => props.autofocus && onMount(() => input.focus())}
        class={`w-full rounded-md border border-line outline-none focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-accent)_15%,transparent)] ${props.large ? 'bg-panel py-4 pr-4 pl-11 text-base' : 'min-w-0 bg-surface py-1.5 pr-3 pl-9'}`}
        value={text()}
        onInput={(event) => onInput(event.currentTarget.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      />
      <Show when={open() && suggestions().length > 0}>
        <ul
          id="search-suggestions"
          role="listbox"
          class="absolute inset-x-0 top-full z-10 mt-1 rounded-lg border border-line bg-surface p-1 shadow-lg"
        >
          <For each={suggestions()}>
            {(actor, index) => (
              <li
                id={`suggestion-${index()}`}
                role="option"
                aria-selected={highlighted() === index()}
                class="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5"
                classList={{ 'bg-tint': highlighted() === index() }}
                onMouseEnter={() => setHighlighted(index())}
                // Mousedown fires before the input's blur closes the list.
                onMouseDown={(event) => {
                  event.preventDefault()
                  void go({ kind: 'account', actor: actor.did })
                }}
              >
                <ImageOr
                  src={actor.avatar}
                  alt=""
                  class="size-6 shrink-0 rounded-full bg-line"
                  fallback={<span class="size-6 shrink-0 rounded-full bg-line" />}
                />
                <Show when={actor.displayName}>{(name) => <span class="truncate">{name()}</span>}</Show>
                <span class="truncate text-muted">@{actor.handle}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

/**
 * The list page a lookup leads to, if any. List pages are keyed by DID, so a handle is resolved
 * first, and a starter pack leads to the list it wraps. Anything unresolvable opens the account.
 */
async function listLocation(queryClient: QueryClient, lookup: Lookup) {
  if (lookup.kind === 'account') return undefined
  const did = isDid(lookup.actor) ? lookup.actor : (await queryClient.fetchQuery(accountQuery(lookup.actor))).did
  if (lookup.kind === 'list') return { did, rkey: lookup.rkey }
  const uri = `at://${did}/app.bsky.graph.starterpack/${lookup.rkey}`
  const pack = await queryClient.fetchQuery(recordQuery(uri, AppBskyGraphStarterpack.mainSchema))
  return pack ? recordLocation(pack.list) : undefined
}
