/** XRPC requests use paths relative to the configured origin. */
export function labelviewOrigin(): string | undefined {
  const { labelviewUrl: value = 'https://labelview.cute.haus' } = globalThis.window?.__SKYTRACE_CONFIG__ ?? {}
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    return undefined
  return url.origin
}
