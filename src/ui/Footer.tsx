import { Link } from '@tanstack/solid-router'

const LINK = 'hover:text-accent hover:underline'

/** The site footer, fixed to the bottom: the FAQ and SkyTrace on Bluesky, its author, and its source. */
export function Footer() {
  return (
    <footer class="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] text-xs text-muted">
      <div class="mx-auto grid h-11 max-w-5xl grid-cols-[1fr_auto_1fr] items-center gap-3 px-6">
        <nav aria-label="About SkyTrace" class="flex gap-4">
          <Link to="/faq" class={LINK}>
            FAQ
          </Link>
          <a href="https://bsky.app/profile/skytrace.aly.town" target="_blank" rel="noreferrer" class={LINK}>
            Bluesky
          </a>
        </nav>
        <span>
          Made by{' '}
          <a href="https://aly.codes" target="_blank" rel="noreferrer" class={`font-medium text-fg ${LINK}`}>
            Aly Raffauf
          </a>
        </span>
        <a
          href="https://tangled.org/aly.codes/skytrace"
          target="_blank"
          rel="noreferrer"
          class={`justify-self-end ${LINK}`}
        >
          Source
        </a>
      </div>
    </footer>
  )
}
