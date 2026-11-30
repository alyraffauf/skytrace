import { ok } from '@atcute/client'
import { typeahead } from './clients'

type ActorSuggestion = { did: string; handle: string; displayName?: string; avatar?: string }

export async function searchActors(query: string): Promise<ActorSuggestion[]> {
  const { actors } = await ok(typeahead.get('app.bsky.actor.searchActorsTypeahead', { params: { q: query, limit: 8 } }))
  return actors.map((actor) => ({
    did: actor.did,
    handle: actor.handle,
    displayName: actor.displayName || undefined,
    avatar: actor.avatar?.startsWith('https://') ? actor.avatar : undefined,
  }))
}
