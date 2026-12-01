import {
  AppBskyEmbedExternal,
  AppBskyEmbedImages,
  AppBskyEmbedRecord,
  AppBskyEmbedVideo,
  AppBskyFeedPost,
  type AppBskyEmbedGallery,
} from '@atcute/bluesky'
import { createSignal, For, Match, Show, Switch, type JSX } from 'solid-js'
import { formatDateTime } from '../lib/format'
import { activeLabels, labelStates } from '../lib/labels'
import type { Blob, LegacyBlob } from '@atcute/lexicons/interfaces'
import { blobCid, blobUrl, cdnImageUrl, parseSubject, recordLocation } from '../lib/subject'
import { accountQuery, hidesPosts, recordQuery, subjectEventsQuery, useQuery } from '../queries'
import { OpenWithButton } from './OpenWith'
import { FacetedText } from './RichText'
import { AccountLink, ImageOr, LabelCredits, ListLink, StarterPackLink } from './rows'

type Embed = NonNullable<AppBskyFeedPost.Main['embed']>
type Media = AppBskyEmbedImages.Main | AppBskyEmbedGallery.Main | AppBskyEmbedVideo.Main | AppBskyEmbedExternal.Main

/**
 * A post as its record describes it: author, rich text, embeds, and the labels in force on it.
 * `history` also credits labels that were removed or expired, for lists of posts that were ever labeled.
 * A quoted post renders one level deep, without its own quote.
 */
export function Post(props: { uri: string; quoted?: boolean; history?: boolean }) {
  const did = () => recordLocation(props.uri)?.did
  const post = useQuery(() => recordQuery(props.uri, AppBskyFeedPost.mainSchema))
  const events = useQuery(() => subjectEventsQuery(props.uri))
  const labels = () => activeLabels(events.data ?? [], new Date())
  const ended = () =>
    props.history ? labelStates(events.data ?? [], new Date()).filter((state) => state.status !== 'in-force') : []
  // Labeled or self-labeled posts often carry explicit or graphic media, so it starts hidden, as it
  // does while the labels are still loading.
  const isSensitive = () => !events.data || labels().length > 0 || (post.data?.labels?.values.length ?? 0) > 0

  return (
    <article class="flex min-w-0 flex-col gap-2">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Show when={did()}>{(author) => <AccountLink did={author()} />}</Show>
        <Show when={post.data}>
          {(record) => <time class="text-xs text-muted">{formatDateTime(record().createdAt)}</time>}
        </Show>
      </div>
      <Switch>
        <Match when={post.isPending}>
          <p class="text-muted">…</p>
        </Match>
        <Match when={!post.data}>
          <p class="text-muted italic">Deleted or unavailable post</p>
        </Match>
        <Match when={post.data}>
          {(record) => (
            <>
              <Show when={record().text}>
                <p class="leading-relaxed">
                  <FacetedText text={record().text} facets={record().facets} />
                </p>
              </Show>
              <Show when={record().embed && did()}>
                <PostEmbed embed={record().embed!} did={did()!} sensitive={isSensitive()} quoted={props.quoted} />
              </Show>
            </>
          )}
        </Match>
      </Switch>
      <Show when={!props.quoted && labels().length + ended().length > 0}>
        <LabelCredits labels={labels()} ended={ended()} />
      </Show>
    </article>
  )
}

function PostEmbed(props: { embed: Embed; did: string; sensitive: boolean; quoted?: boolean }) {
  return (
    <Switch>
      <Match when={props.embed.$type === 'app.bsky.embed.recordWithMedia' && props.embed}>
        {(embed) => (
          <>
            <MediaEmbed media={embed().media} did={props.did} sensitive={props.sensitive} />
            <QuotedRecord uri={embed().record.record.uri} quoted={props.quoted} />
          </>
        )}
      </Match>
      <Match when={props.embed.$type === 'app.bsky.embed.record' && (props.embed as AppBskyEmbedRecord.Main)}>
        {(embed) => <QuotedRecord uri={embed().record.uri} quoted={props.quoted} />}
      </Match>
      <Match when={props.embed}>
        {(embed) => <MediaEmbed media={embed() as Media} did={props.did} sensitive={props.sensitive} />}
      </Match>
    </Switch>
  )
}

function MediaEmbed(props: { media: Media; did: string; sensitive: boolean }) {
  return (
    <Switch>
      <Match when={props.media.$type === 'app.bsky.embed.images' && (props.media as AppBskyEmbedImages.Main)}>
        {(media) => (
          <Hideable hidden={props.sensitive}>
            <ImageGrid did={props.did} images={media().images.map(({ image, alt }) => ({ image, alt }))} />
          </Hideable>
        )}
      </Match>
      <Match when={props.media.$type === 'app.bsky.embed.gallery' && (props.media as AppBskyEmbedGallery.Main)}>
        {(media) => (
          <Hideable hidden={props.sensitive}>
            <ImageGrid did={props.did} images={media().items.map(({ image, alt }) => ({ image, alt }))} />
          </Hideable>
        )}
      </Match>
      <Match when={props.media.$type === 'app.bsky.embed.video' && (props.media as AppBskyEmbedVideo.Main)}>
        {(media) => (
          <Hideable hidden={props.sensitive}>
            <Video did={props.did} video={media()} />
          </Hideable>
        )}
      </Match>
      <Match when={props.media.$type === 'app.bsky.embed.external' && (props.media as AppBskyEmbedExternal.Main)}>
        {(media) => <LinkCard did={props.did} external={media().external} sensitive={props.sensitive} />}
      </Match>
    </Switch>
  )
}

/** Media the viewer reveals on purpose. */
function Hideable(props: { hidden: boolean; children: JSX.Element }) {
  const [revealed, setRevealed] = createSignal(false)
  return (
    <Show
      when={!props.hidden || revealed()}
      fallback={
        <button
          type="button"
          class="flex w-full items-center justify-between rounded-md border border-line px-4 py-3 text-left text-muted hover:border-accent"
          onClick={() => setRevealed(true)}
        >
          Media hidden
          <span class="text-accent">Show</span>
        </button>
      }
    >
      {props.children}
    </Show>
  )
}

type ImageItem = { image: Blob | LegacyBlob; alt: string }

function ImageGrid(props: { did: string; images: ImageItem[] }) {
  return (
    <div class={`grid gap-1.5 ${props.images.length > 1 ? 'grid-cols-2' : ''}`}>
      <For each={props.images}>
        {(item) => (
          <a href={cdnImageUrl('feed_fullsize', props.did, blobCid(item.image))} target="_blank" rel="noreferrer">
            <ImageOr
              src={cdnImageUrl('feed_thumbnail', props.did, blobCid(item.image))}
              alt={item.alt}
              title={item.alt || undefined}
              loading="lazy"
              class={`w-full rounded-md border border-line bg-line object-cover ${props.images.length > 1 ? 'aspect-square' : 'max-h-96'}`}
              fallback={
                <span class="flex aspect-video w-full items-center justify-center rounded-md border border-line text-xs text-muted">
                  Image unavailable
                </span>
              }
            />
          </a>
        )}
      </For>
    </div>
  )
}

/** Plays the video blob from the author's PDS, with any caption tracks the record lists. */
function Video(props: { did: string; video: AppBskyEmbedVideo.Main }) {
  const author = useQuery(() => accountQuery(props.did))
  return (
    <Show
      when={author.data}
      fallback={<p class="text-muted">{author.isError ? 'Video unavailable.' : 'Loading video…'}</p>}
    >
      {(account) => (
        <video
          controls
          preload="metadata"
          aria-label={props.video.alt}
          class="max-h-96 w-full rounded-md border border-line bg-black"
        >
          <source
            src={blobUrl(account().pds, props.did, blobCid(props.video.video))}
            type={props.video.video.mimeType}
          />
          <For each={props.video.captions ?? []}>
            {(caption) => (
              <track
                kind="captions"
                srclang={caption.lang}
                label={caption.lang}
                src={blobUrl(account().pds, props.did, blobCid(caption.file))}
              />
            )}
          </For>
        </video>
      )}
    </Show>
  )
}

function LinkCard(props: { did: string; external: AppBskyEmbedExternal.External; sensitive: boolean }) {
  const host = () => {
    try {
      return new URL(props.external.uri).host
    } catch {
      return props.external.uri
    }
  }
  return (
    <a
      href={/^https?:\/\//i.test(props.external.uri) ? props.external.uri : undefined}
      target="_blank"
      rel="noreferrer ugc"
      class="flex overflow-hidden rounded-md border border-line hover:border-accent"
    >
      <Show when={!props.sensitive && props.external.thumb}>
        {(thumb) => (
          <ImageOr
            src={cdnImageUrl('feed_thumbnail', props.did, blobCid(thumb()))}
            alt=""
            loading="lazy"
            class="w-28 shrink-0 bg-line object-cover"
          />
        )}
      </Show>
      <div class="min-w-0 px-4 py-3">
        <p class="truncate text-xs text-muted">{host()}</p>
        <p class="truncate font-medium">{props.external.title || props.external.uri}</p>
        <Show when={props.external.description}>
          <p class="line-clamp-2 text-muted">{props.external.description}</p>
        </Show>
      </div>
    </a>
  )
}

/**
 * A quoted record: another post, a list, or a starter pack. A quote inside a quote shows only an
 * Open with button, as does a post whose author this instance keeps out of view.
 */
function QuotedRecord(props: { uri: string; quoted?: boolean }) {
  const subject = () => parseSubject(props.uri)
  const authorDid = () => recordLocation(props.uri)?.did
  const author = useQuery(() => ({
    ...accountQuery(authorDid() ?? ''),
    enabled: subject().kind === 'post' && !props.quoted && authorDid() !== undefined,
  }))
  const shown = () => !props.quoted && author.data !== undefined && !hidesPosts(author.data)
  return (
    <div class="rounded-md border border-line px-4 py-3">
      <Switch fallback={<span class="font-mono text-xs break-all text-muted">{props.uri}</span>}>
        <Match when={subject().kind === 'post' && shown()}>
          <Post uri={props.uri} quoted />
        </Match>
        <Match when={subject().kind === 'post'}>
          <span class="flex items-center justify-between gap-2 text-muted">
            {author.isPending && !props.quoted ? '…' : 'Quoted post'}
            <OpenWithButton subject={props.uri} />
          </span>
        </Match>
        <Match when={subject().kind === 'list'}>
          <ListLink uri={props.uri} />
        </Match>
        <Match when={subject().kind === 'starter-pack'}>
          <StarterPackLink uri={props.uri} />
        </Match>
      </Switch>
    </div>
  )
}
