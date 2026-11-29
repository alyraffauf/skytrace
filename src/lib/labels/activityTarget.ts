import { isDid, isResourceUri, parseResourceUri, type ActorIdentifier } from '@atcute/lexicons/syntax'

type ActivityTarget =
  { kind: 'account'; actor: ActorIdentifier } | { kind: 'post' | 'list'; actor: ActorIdentifier; rkey: string }

export function activityTarget(subject: string): ActivityTarget | undefined {
  if (isDid(subject)) return { kind: 'account', actor: subject }
  if (!isResourceUri(subject)) return
  const { repo, collection, rkey, fragment } = parseResourceUri(subject)
  if (!rkey || fragment) return
  if (collection === 'app.bsky.actor.profile' && rkey === 'self') return { kind: 'account', actor: repo }
  if (collection === 'app.bsky.feed.post') return { kind: 'post', actor: repo, rkey }
  if (collection === 'app.bsky.graph.list') return { kind: 'list', actor: repo, rkey }
}
