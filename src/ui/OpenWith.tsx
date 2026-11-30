import { isDid } from '@atcute/lexicons/syntax'
import { createSignal, For, onCleanup, onMount } from 'solid-js'
import { describeSubject, openWithApps, parseSubject } from '../lib/subject'

const MENU_GAP_PX = 4
const VIEWPORT_MARGIN_PX = 8

/** The one Open with menu. Any "⋯" button opens it beside itself by setting the subject. */
const [subject, setSubject] = createSignal<string>()
const [copied, setCopied] = createSignal(false)
const [menu, setMenu] = createSignal<HTMLDivElement>()
/** Counts openings, so a copy that finishes after the menu reopened leaves the new menu alone. */
let opening = 0
let closeTimer: ReturnType<typeof setTimeout> | undefined

function openWith(value: string, anchor: HTMLElement) {
  const element = menu()
  if (!element) return
  opening++
  clearTimeout(closeTimer)
  setSubject(value)
  setCopied(false)
  element.showPopover()
  placeBeside(element, anchor.getBoundingClientRect())
}

const close = () => menu()?.hidePopover()

/** Right-aligns the menu under the button, or above it when there is no room below. */
function placeBeside(element: HTMLElement, anchor: DOMRect) {
  const { width, height } = element.getBoundingClientRect()
  const fitsBelow = anchor.bottom + MENU_GAP_PX + height <= window.innerHeight - VIEWPORT_MARGIN_PX
  const top = fitsBelow ? anchor.bottom + MENU_GAP_PX : anchor.top - MENU_GAP_PX - height
  const left = Math.min(
    Math.max(anchor.right - width, VIEWPORT_MARGIN_PX),
    window.innerWidth - width - VIEWPORT_MARGIN_PX,
  )
  element.style.top = `${Math.max(top, VIEWPORT_MARGIN_PX)}px`
  element.style.left = `${left}px`
}

/** The one way to open anything elsewhere: the same "⋯" button on page headers and on every row. */
export function OpenWithButton(props: { subject: string }) {
  return (
    <button
      type="button"
      title="Open with…"
      aria-label="Open with…"
      aria-haspopup="menu"
      class="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-tint hover:text-accent"
      onClick={(event) => openWith(props.subject, event.currentTarget)}
    >
      <svg viewBox="0 0 16 16" class="size-4" fill="currentColor" aria-hidden="true">
        <circle cx="3" cy="8" r="1.5" />
        <circle cx="8" cy="8" r="1.5" />
        <circle cx="13" cy="8" r="1.5" />
      </svg>
    </button>
  )
}

const ITEM = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-tint'

export function OpenWithMenu() {
  const links = () => {
    const value = subject()
    if (!value) return []
    const parsed = parseSubject(value)
    return openWithApps.flatMap((app) => {
      const url = app.url(parsed)
      return url ? [{ ...app, url }] : []
    })
  }
  const copy = async () => {
    const copying = opening
    const copiedOk = await navigator.clipboard.writeText(subject() ?? '').then(
      () => true,
      () => false,
    )
    if (copying !== opening || !copiedOk) return
    setCopied(true)
    closeTimer = setTimeout(close, 600)
  }

  // A fixed-position menu would drift away from its button, so scrolling closes it.
  onMount(() => window.addEventListener('scroll', close, { passive: true }))
  onCleanup(() => {
    window.removeEventListener('scroll', close)
    clearTimeout(closeTimer)
  })

  return (
    <div
      ref={setMenu}
      popover="auto"
      role="menu"
      class="fixed m-0 w-max max-w-64 min-w-44 rounded-lg border border-line bg-panel p-1 text-sm text-fg shadow-xl"
    >
      <p class="px-2 pt-1.5 pb-1 text-xs text-muted">Open {describeSubject(subject() ?? '').toLowerCase()} in</p>
      <For each={links()}>
        {(app) => (
          <a href={app.url} target="_blank" rel="noreferrer" role="menuitem" class={ITEM} onClick={close}>
            <img src={app.icon} alt="" class="size-4" />
            {app.name}
          </a>
        )}
      </For>
      <div class="-mx-1 my-1 border-t border-line" />
      <button type="button" role="menuitem" class={`${ITEM} text-xs text-muted hover:text-fg`} onClick={copy}>
        <svg viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" />
        </svg>
        {copied() ? 'Copied' : isDid(subject() ?? '') ? 'Copy DID' : 'Copy AT URI'}
      </button>
    </div>
  )
}
