import { Link } from '@tanstack/solid-router'
import { children, createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack, type JSX } from 'solid-js'
import { formatCount } from '../lib/format'

type Section = {
  id: string
  title: string
  /** A cheap total shown on the tab, when the source can report one. */
  count?: () => number | undefined
  render: () => JSX.Element
}

/** Tabs grouped under a heading. A page with only a few tabs can leave the title out. */
export type SectionGroup = { title?: string; sections: Section[] }

/**
 * Every entity page has a header naming the subject, then vertical tabs grouped by kind
 * of data beside the selected tab's panel. The `section` search parameter selects the tab, so every
 * tab has its own URL. Below the `md` breakpoint the tabs fold into a single button.
 */
export function TabbedPage(props: { header: JSX.Element; groups: SectionGroup[]; section?: string }) {
  const sections = () => props.groups.flatMap((group) => group.sections)
  const active = () => sections().find((section) => section.id === props.section) ?? sections()[0]

  return (
    <article>
      <header class="border-b border-line">{props.header}</header>
      <MobileTabs groups={props.groups} active={active()} />
      {/* The tab column's border meets the header's divider, so the page reads as one ruled sheet. */}
      <div class="mt-6 md:mt-0 md:grid md:grid-cols-[13rem_minmax(0,1fr)]">
        <div class="hidden border-r border-line pt-6 pr-6 md:block">
          <TabList groups={props.groups} active={active()} />
        </div>
        {/* Keyed by id, not by section object, so rebuilding the tab list does not remount the panel. */}
        <Show when={active()?.id} keyed>
          {(id) => (
            <section
              aria-label={sections().find((section) => section.id === id)?.title}
              class="min-w-0 md:pt-6 md:pl-10"
            >
              {untrack(() => active()?.render())}
            </section>
          )}
        </Show>
      </div>
    </article>
  )
}

/** The grouped tabs, shared by the desktop sidebar and the phone fold-out. */
function TabList(props: { groups: SectionGroup[]; active?: Section; onSelect?: () => void }) {
  return (
    <div>
      <For each={props.groups}>
        {(group) => (
          <>
            <Show when={group.title}>
              <p class="pt-5 pb-1.5 pl-3.5 text-xs font-semibold tracking-wide text-muted uppercase first:pt-0">
                {group.title}
              </p>
            </Show>
            <For each={group.sections}>
              {(section) => (
                <Tab section={section} selected={section.id === props.active?.id} onSelect={props.onSelect} />
              )}
            </For>
          </>
        )}
      </For>
    </div>
  )
}

/**
 * Below the `md` breakpoint the sidebar folds into one button naming the group and tab, which opens
 * the same grouped list.
 */
function MobileTabs(props: { groups: SectionGroup[]; active?: Section }) {
  const [open, setOpen] = createSignal(false)
  const group = () =>
    props.groups.find((candidate) => candidate.sections.some((section) => section.id === props.active?.id))
  return (
    <nav aria-label="Sections" class="border-b border-line py-3 md:hidden">
      <button
        type="button"
        aria-expanded={open()}
        class="flex w-full items-center gap-2 text-left"
        onClick={() => setOpen(!open())}
      >
        <Show when={group()?.title}>{(title) => <span class="text-muted">{title()}</span>}</Show>
        <span class="font-medium">{props.active?.title}</span>
        <svg
          viewBox="0 0 16 16"
          class={`ml-auto size-4 text-muted ${open() ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      <Show when={open()}>
        <div class="pt-4">
          <TabList groups={props.groups} active={props.active} onSelect={() => setOpen(false)} />
        </div>
      </Show>
    </nav>
  )
}

/** A tab keeps the page's scroll position, so switching sections doesn't jump back to the header. */
function Tab(props: { section: Section; selected: boolean; onSelect?: () => void }) {
  return (
    <Link
      to="."
      search={{ section: props.section.id }}
      resetScroll={false}
      aria-current={props.selected ? 'page' : undefined}
      onClick={() => props.onSelect?.()}
      class={`flex justify-between gap-2 border-l-2 py-1.5 pr-1 pl-3 ${props.selected ? 'border-accent font-medium text-fg' : 'border-transparent text-muted hover:text-fg'}`}
    >
      <span>{props.section.title}</span>
      <Show when={props.section.count?.() !== undefined}>
        <span class="text-muted tabular-nums">{formatCount(props.section.count?.() ?? 0)}</span>
      </Show>
    </Link>
  )
}

/**
 * Where the blurred banner glow fades out: downward and toward both sides, as one ellipse from the
 * top centre. A single mask, because combining two needs `mask-composite`, which not every browser
 * applies, and without it the glow ends in hard vertical edges.
 */
const GLOW_MASK = 'radial-gradient(50% 100% at 50% 0%, #000 35%, transparent)'

/** An entity header's icon when its subject has no picture of its own, the same size as an avatar. */
export function HeaderGlyph(props: { children: JSX.Element }) {
  return (
    <span class="inline-flex size-12 shrink-0 items-center justify-center rounded-md border border-line text-muted sm:size-16">
      <svg
        viewBox="0 0 24 24"
        class="size-5 sm:size-6"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        aria-hidden="true"
      >
        {props.children}
      </svg>
    </span>
  )
}

/**
 * A page's subject: avatar, name, a line of identifying details and a body. Facts such as counts
 * and dates go in the page's Info tab, not here.
 * A banner is not shown as a picture; it is blurred into a soft glow behind the header, so the
 * account's colors come through without its artwork competing with the page. Clicking the header
 * away from its links and buttons sharpens the banner in place; clicking again or Esc blurs it back.
 * `glowOnly` keeps a picture that was never meant to be seen large, such as a list's avatar, blurred.
 */
export function EntityHeader(props: {
  banner?: string
  glowOnly?: boolean
  avatar: JSX.Element
  title: JSX.Element
  details: JSX.Element
  body?: JSX.Element
  action?: JSX.Element
}) {
  const body = children(() => props.body)
  const [sharp, setSharp] = createSignal(false)
  const canSharpen = createMemo(() => Boolean(props.banner) && !props.glowOnly)
  const toggle = (event: MouseEvent) => {
    const interactive = (event.target as Element).closest('a, button, input, select, textarea, summary')
    if (canSharpen() && !interactive && !window.getSelection()?.toString()) setSharp(!sharp())
  }
  // Another subject's header starts blurred again.
  createEffect(
    on(
      () => props.banner,
      () => setSharp(false),
      { defer: true },
    ),
  )
  const blurOnEscape = (event: KeyboardEvent) => event.key === 'Escape' && setSharp(false)
  createEffect(() => {
    if (!sharp()) return
    window.addEventListener('keydown', blurOnEscape)
    onCleanup(() => window.removeEventListener('keydown', blurOnEscape))
  })
  return (
    <div class="relative pb-6" onClick={toggle}>
      <Show when={props.banner}>
        {(banner) => (
          <div
            aria-hidden="true"
            class="pointer-events-none absolute -inset-x-6 -top-8 bottom-0 overflow-hidden"
            style={{ 'mask-image': GLOW_MASK }}
          >
            <img
              src={banner()}
              alt=""
              class={`size-full object-cover transition-[filter,opacity,scale] duration-500 ${sharp() ? 'scale-100 opacity-60' : 'scale-125 opacity-50 blur-3xl saturate-125'}`}
            />
          </div>
        )}
      </Show>
      <div class="relative flex items-start gap-4 pt-2">
        {props.avatar}
        <div class="min-w-0 flex-1">
          <h1 class="text-lg leading-snug font-semibold break-words">{props.title}</h1>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted">{props.details}</p>
        </div>
        {props.action}
      </div>
      {/* On wide screens the body lines up under the name; on phones it takes the full width. */}
      <Show when={body()}>
        <div class="relative mt-3 max-w-prose leading-relaxed sm:pl-20">{body()}</div>
      </Show>
    </div>
  )
}

/** A two-column list of facts, for a page's descriptive tab. */
export function Facts(props: { children: JSX.Element }) {
  return <dl class="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-6 gap-y-3 py-1">{props.children}</dl>
}

export function Fact(props: { term: string; children: JSX.Element }) {
  return (
    <>
      <dt class="text-muted">{props.term}</dt>
      <dd class="break-words">{props.children}</dd>
    </>
  )
}
