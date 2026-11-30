import { createEffect, onCleanup } from 'solid-js'

/** The site-wide title from `index.html`, used on pages without a subject of their own. */
const SITE_TITLE = typeof document === 'undefined' ? 'SkyTrace' : document.title

/** Names the page after its subject, such as `@jay.bsky.team — SkyTrace`, so tabs and history are readable. */
export function usePageTitle(title: () => string | undefined) {
  createEffect(() => {
    const subject = title()
    document.title = subject ? `${subject} — SkyTrace` : SITE_TITLE
  })
  onCleanup(() => (document.title = SITE_TITLE))
}
