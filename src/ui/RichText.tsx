import type { AppBskyRichtextFacet } from '@atcute/bluesky'
import { tokenize } from '@atcute/bluesky-richtext-parser'
import { segmentize } from '@atcute/bluesky-richtext-segmenter'
import { Link } from '@tanstack/solid-router'
import { For, Match, Switch, type JSX } from 'solid-js'
import { isWebUrl, sortFacets } from '../lib/richtext'

const TEXT = 'whitespace-pre-line break-words'
const LINK = 'text-accent hover:underline'

const hashtagUrl = (tag: string) => `https://bsky.app/hashtag/${encodeURIComponent(tag)}`

function ExternalLink(props: { href: string; children: JSX.Element }) {
  return (
    <a href={props.href} target="_blank" rel="noreferrer ugc" class={LINK}>
      {props.children}
    </a>
  )
}

/** Text whose author marked up mentions, links and hashtags with facets, as posts and lists do. */
export function FacetedText(props: { text: string; facets?: AppBskyRichtextFacet.Main[] }) {
  return (
    <span class={TEXT}>
      <For each={segmentize(props.text, sortFacets(props.facets))}>
        {(segment) => {
          const feature = segment.features?.[0]
          switch (feature?.$type) {
            case 'app.bsky.richtext.facet#mention':
              return (
                <Link to="/profile/$actor" params={{ actor: feature.did }} class={LINK}>
                  {segment.text}
                </Link>
              )
            case 'app.bsky.richtext.facet#link':
              return isWebUrl(feature.uri) ? (
                <ExternalLink href={feature.uri}>{segment.text}</ExternalLink>
              ) : (
                segment.text
              )
            case 'app.bsky.richtext.facet#tag':
              return <ExternalLink href={hashtagUrl(feature.tag)}>{segment.text}</ExternalLink>
            default:
              return segment.text
          }
        }}
      </For>
    </span>
  )
}

/**
 * Text with no facets, such as a profile description, where clients detect mentions, links and
 * hashtags themselves. Bluesky renders no Markdown, so every other token keeps its raw text.
 */
export function DetectedText(props: { text: string }) {
  return (
    <span class={TEXT}>
      <For each={tokenize(props.text)}>
        {(token) => (
          <Switch fallback={token.raw}>
            <Match when={token.type === 'mention' && token}>
              {(mention) => (
                <Link to="/profile/$actor" params={{ actor: mention().handle }} class={LINK}>
                  {mention().raw}
                </Link>
              )}
            </Match>
            <Match when={token.type === 'autolink' && isWebUrl(token.url) && token}>
              {(autolink) => <ExternalLink href={autolink().url}>{autolink().raw}</ExternalLink>}
            </Match>
            <Match when={token.type === 'topic' && token}>
              {(topic) => <ExternalLink href={hashtagUrl(topic().name)}>{topic().raw}</ExternalLink>}
            </Match>
          </Switch>
        )}
      </For>
    </span>
  )
}
