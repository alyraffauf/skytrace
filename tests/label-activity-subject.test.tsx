import type { ActorProfile } from '../src/types'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { LabelActivitySubject } from '../src/components/labels/LabelActivitySubject'
import { PublicDataService } from '../src/data/publicData'
import { queryKeys } from '../src/data/queryKeys'
import { actorReference, cid, did, identity, profile } from './actorFixtures'
import { createTestQueryClient } from './testUtils'

const uri = `at://${did}/app.bsky.feed.post/example` as const

function renderSubject(subject: string, hidePosts = false, subjectCid?: string) {
  const client = createTestQueryClient()
  const service = new PublicDataService(client)
  const author: ActorProfile = { ...profile, avatarCid: cid, hasNoUnauthenticatedSelfLabel: hidePosts }
  client.setQueryData(queryKeys.identity(identity.handle), identity)
  client.setQueryData(queryKeys.profileView(did), author)
  client.setQueryData(queryKeys.profileVisibility(did, undefined, []), { visible: true, profile: author })
  client.setQueryData(queryKeys.profileVisibility(identity.handle, undefined, []), { visible: true, profile: author })
  const listUri = `at://${did}/app.bsky.graph.list/example`
  client.setQueryData(queryKeys.listSummary(listUri), {
    kind: 'list',
    cid,
    uri: listUri,
    owner: actorReference,
    name: 'Example moderation list',
    purpose: 'app.bsky.graph.defs#modlist',
  })
  const quoteUri = `at://${did}/app.bsky.feed.post/quoted` as const
  const post = {
    kind: 'post' as const,
    cid,
    uri,
    author: actorReference,
    text: 'Labeled post body',
    facets: [],
    createdAt: '2026-11-21T12:00:00Z',
  }
  client.setQueryData(queryKeys.feedPost(uri), { ...post, quoteUri, images: [{ cid, alt: 'Attached image' }] })
  client.setQueryData(queryKeys.feedPost(quoteUri), {
    ...post,
    uri: quoteUri,
    text: 'Quoted post body',
    images: [{ cid, alt: 'Image in the quoted post' }],
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LabelActivitySubject service={service} subject={subject} subjectCid={subjectCid} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('renders account subjects with the resolved handle and avatar', () => {
  const view = renderSubject(did)
  expect(screen.getByRole('link', { name: 'AT Protocol @atproto.com' })).toBeVisible()
  expect(view.container.querySelector('img')?.src).toContain(cid)
})

it.each([uri, 'at://atproto.com/app.bsky.feed.post/example'])('renders the post and author for %s', (subject) => {
  renderSubject(subject, false, cid)
  expect(screen.getByText('Labeled post body')).toBeVisible()
  expect(screen.getByRole('link', { name: 'AT Protocol @atproto.com' })).toBeVisible()
  expect(screen.getByText('Quoted post body')).toBeVisible()
  expect(screen.getByAltText('Attached image')).toBeVisible()
  expect(screen.getByAltText('Image in the quoted post')).toBeVisible()
})

it('shows the labeled post when its author limits their own profile feed', () => {
  renderSubject(uri, true, cid)
  expect(screen.getByText('Labeled post body')).toBeVisible()
})

it('keeps the link when the available post differs from the labeled version', () => {
  renderSubject(uri, false, 'bafyreihyrpefhacm6kkp4qlmq6jpv4xpcxc36w2ihawobk335ptnmbk57y')
  expect(screen.queryByText('Labeled post body')).toBeNull()
  expect(screen.getByRole('link', { name: uri })).toBeVisible()
})

it('keeps a hidden account subject unhydrated even if its profile is cached', async () => {
  vi.stubGlobal('__SKYTRACE_CONFIG__', { hiddenDids: [did] })
  const view = renderSubject(did)
  expect(await screen.findByText(did)).toBeVisible()
  expect(screen.queryByText('@atproto.com')).toBeNull()
  expect(view.container.querySelector('img')).toBeNull()
})

it('preserves a historical handle URI without attributing it to the current owner', () => {
  const subject = 'at://atproto.com/app.bsky.feed.post/example'
  renderSubject(subject)
  expect(screen.getByRole('link', { name: subject })).toBeVisible()
  expect(screen.queryByText('Labeled post body')).toBeNull()
  expect(screen.queryByText('@atproto.com')).toBeNull()
})

it.each([
  [did, `at://${did}/app.bsky.actor.profile/self`, `/profile/${did}`],
  [uri, uri, `/profile/${did}/post/example`],
  [
    'at://atproto.com/app.bsky.feed.post/example',
    'at://atproto.com/app.bsky.feed.post/example',
    '/profile/atproto.com/post/example',
  ],
])('opens the original activity subject %s in PDSls and Bluesky clients', async (subject, record, path) => {
  renderSubject(subject)
  fireEvent.click(
    screen.getByRole('button', { name: subject === uri ? 'Open links for post' : `Open links for ${subject}` }),
  )
  expect(await screen.findByRole('menuitem', { name: 'PDSls' })).toHaveAttribute('href', `https://pdsls.dev/${record}`)
  expect(screen.getByRole('menuitem', { name: 'Bluesky' })).toHaveAttribute('href', `https://bsky.app${path}`)
})

it('keeps the actor reference and record menu when the post author cannot be resolved', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Profile not found')))
  const missingDid = 'did:plc:unavailable'
  const subject = `at://${missingDid}/app.bsky.feed.post/example`
  renderSubject(subject)
  expect(await screen.findByText('Post unavailable')).toBeVisible()
  expect(screen.getByRole('link', { name: missingDid })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: `Open links for ${subject}` }))
  expect(await screen.findByRole('menuitem', { name: 'PDSls' })).toHaveAttribute('href', `https://pdsls.dev/${subject}`)
})

it('links a labeled list to its detail page when the indexed version matches', () => {
  renderSubject(`at://${did}/app.bsky.graph.list/example`, false, cid)
  expect(screen.getByRole('link', { name: /Example moderation list/ })).toHaveAttribute(
    'href',
    `/list/${encodeURIComponent(did)}/example`,
  )
})
