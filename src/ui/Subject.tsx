import type { JSX } from 'solid-js'
import { parseSubject, type Subject } from '../lib/subject'
import { Post } from './Post'
import { AccountLink, ListLink, StarterPackLink } from './rows'

const subjectKindNames: Record<Subject['kind'], string> = {
  account: 'account',
  profile: 'profile',
  post: 'post',
  list: 'list',
  'starter-pack': 'starter pack',
  other: 'record',
}

export const subjectKindName = (subject: string) => subjectKindNames[parseSubject(subject).kind]

/** Whatever a label or link points at, hydrated: the account, the whole post, or the list. */
export function SubjectSummary(props: { subject: string }) {
  return <>{summaryOf(parseSubject(props.subject))}</>
}

function summaryOf(subject: Subject): JSX.Element {
  switch (subject.kind) {
    case 'account':
    case 'profile':
      return <AccountLink did={subject.did} />
    case 'post':
      return <Post uri={subject.uri} />
    case 'list':
      return <ListLink uri={subject.uri} />
    case 'starter-pack':
      return <StarterPackLink uri={subject.uri} />
    case 'other':
      return <span class="truncate font-mono text-xs">{subject.uri}</span>
  }
}
