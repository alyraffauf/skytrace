import type { AppBskyRichtextFacet } from '@atcute/bluesky'

/**
 * Facets in text order. Records from other clients can list them in any order, and the segmenter
 * expects them sorted, as Bluesky's own client sorts them before rendering.
 */
export const sortFacets = (facets: AppBskyRichtextFacet.Main[] | undefined) =>
  facets?.toSorted((a, b) => a.index.byteStart - b.index.byteStart)

/** Whether a link goes to a web page: an http(s) URL that parses, so not a bare `http://`. */
export const isWebUrl = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url)
