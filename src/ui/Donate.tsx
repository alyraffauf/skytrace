import { createSignal, onMount, Show } from 'solid-js'
import { config } from '../config'

const LAST_SHOWN_KEY = 'skytrace-donate-last-shown'
const DAY_MS = 86_400_000

function Heart(props: { class: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      class={props.class}
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      aria-hidden="true"
    >
      <path d="M8 13.5S2 10 2 5.75A3.25 3.25 0 0 1 8 4a3.25 3.25 0 0 1 6 1.75C14 10 8 13.5 8 13.5Z" />
    </svg>
  )
}

/** The Donate link, when this instance has somewhere to send donations. `large` is the home page's. */
export function DonateButton(props: { large?: boolean }) {
  return (
    <Show when={config.donateUrl}>
      {(url) => (
        <a
          href={url()}
          target="_blank"
          rel="noreferrer"
          aria-label="Donate"
          class={`inline-flex shrink-0 items-center gap-1.5 rounded-md bg-accent font-medium text-surface hover:opacity-90 ${props.large ? 'min-h-11 px-5 font-semibold' : 'p-2 text-sm sm:px-2.5 sm:py-1.5'}`}
        >
          <Heart class="size-4" />
          {/* In the header on phones the heart stands alone, leaving the room to the search. */}
          <span class={props.large ? undefined : 'hidden sm:inline'}>Donate</span>
        </a>
      )}
    </Show>
  )
}

/** Whether the reminder is due, recording that it was shown. Storage failures mean no reminder. */
function claimReminder() {
  try {
    const lastShown = Number(localStorage.getItem(LAST_SHOWN_KEY))
    const now = Date.now()
    const due = !(lastShown > 0 && lastShown <= now && now - lastShown < config.donateReminderDays * DAY_MS)
    if (due) localStorage.setItem(LAST_SHOWN_KEY, String(now))
    return due
  } catch {
    return false
  }
}

/**
 * A popup asking for support, shown when a page other than home is loaded and the configured number
 * of days has passed since the last one. Off unless both a donate URL and a cadence are set.
 */
export function DonateReminder() {
  const [dialog, setDialog] = createSignal<HTMLDialogElement>()
  const close = () => dialog()?.close()
  onMount(() => {
    const enabled = config.donateUrl && config.donateReminderDays > 0
    if (enabled && window.location.pathname !== '/' && claimReminder()) dialog()?.showModal()
  })
  return (
    <Show when={config.donateUrl}>
      {(url) => (
        <dialog
          ref={setDialog}
          aria-labelledby="donate-title"
          class="m-auto w-full max-w-sm rounded-lg border border-line bg-panel p-6 text-center text-fg backdrop:bg-black/50 backdrop:backdrop-blur-sm"
          // A click on the backdrop lands on the dialog itself.
          onClick={(event) => event.target === event.currentTarget && close()}
        >
          <button
            type="button"
            aria-label="Dismiss"
            class="absolute top-3 right-3 rounded p-1 text-muted hover:text-fg"
            onClick={close}
          >
            <svg
              viewBox="0 0 16 16"
              class="size-4"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              aria-hidden="true"
            >
              <path d="m4 4 8 8m0-8-8 8" />
            </svg>
          </button>
          <Heart class="mx-auto size-6 text-accent" />
          <h2 id="donate-title" class="mt-3 font-semibold">
            Love SkyTrace?
          </h2>
          <p class="mt-1.5 text-muted">
            It’s free and open source, but maintaining it takes time and servers cost money.
          </p>
          <a
            href={url()}
            target="_blank"
            rel="noreferrer"
            class="mt-4 inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 font-medium text-surface hover:opacity-90"
            onClick={close}
          >
            <Heart class="size-4" />
            Donate
          </a>
        </dialog>
      )}
    </Show>
  )
}
