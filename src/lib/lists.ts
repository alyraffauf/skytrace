import type { ListType } from '../../runtime-config'

/**
 * Each kind of list SkyTrace shows, keyed by its `SKYTRACE_LIST_TYPES` name: the list purpose it is
 * built on, its name, its plural title, and the id its profile sections share.
 */
export const LIST_KINDS: Record<ListType, { purpose: string; name: string; title: string; section: string }> = {
  moderation: {
    purpose: 'app.bsky.graph.defs#modlist',
    name: 'Moderation list',
    title: 'Moderation lists',
    section: 'moderation-lists',
  },
  'starter-pack': {
    purpose: 'app.bsky.graph.defs#referencelist',
    name: 'Starter pack',
    title: 'Starter packs',
    section: 'starter-packs',
  },
  curation: {
    purpose: 'app.bsky.graph.defs#curatelist',
    name: 'Curation list',
    title: 'Curation lists',
    section: 'curation-lists',
  },
}

/** The kind of list a list purpose makes, if SkyTrace knows it. */
export const listKindOf = (purpose: string) => Object.values(LIST_KINDS).find((kind) => kind.purpose === purpose)
