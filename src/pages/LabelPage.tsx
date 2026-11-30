import type { Did } from '@atcute/lexicons'
import { useQueryClient } from '@tanstack/solid-query'
import { Show } from 'solid-js'
import { getLabelTargets, type TargetKind } from '../api/labels'
import { formatDate } from '../lib/format'
import { describeLabel, type LabelInfo } from '../lib/labels'
import { cdnImageUrl } from '../lib/subject'
import { accountQuery, labelerQuery, useInfiniteQuery, useQuery, verifiedPagedQuery } from '../queries'
import { TabbedPage, EntityHeader, Fact, Facts, HeaderGlyph } from '../ui/TabbedPage'
import { Paged } from '../ui/Paged'
import { AccountName, Row } from '../ui/rows'
import { SubjectSummary } from '../ui/Subject'
import { usePageTitle } from '../ui/pageTitle'

/**
 * What a labeler's settings for a label do in Bluesky, in words, from the label definition spec.
 * Labels Bluesky defines for every app, and values the labeler never defined, say so instead.
 */
const SOURCE_NOTES: Partial<Record<LabelInfo['source'], string>> = {
  global: 'Bluesky defines this label, so it works the same in every Bluesky app.',
  none: 'The labeler’s declaration does not define this label, so apps treat it as plain information.',
}
const SEVERITY: Record<string, string> = { alert: 'A warning', inform: 'A neutral note', none: 'Nothing' }
const BLURS: Record<string, string> = {
  content: 'The whole post or profile',
  media: 'Only images and video',
  none: 'Nothing',
}
const DEFAULT_SETTING: Record<string, string> = {
  hide: 'Hidden',
  warn: 'Shown behind a warning',
  ignore: 'Shown normally',
}
/** A setting in words, or as written when the labeler uses a value the spec does not name. */
const described = (words: Record<string, string>, value: string) => (Object.hasOwn(words, value) ? words[value] : value)

export function LabelPage(props: { labeler: Did; value: string; section?: string }) {
  const declaration = useQuery(() => labelerQuery(props.labeler))
  const definitions = () => declaration.data?.policies.labelValueDefinitions
  const definition = () => definitions()?.find((candidate) => candidate.identifier === props.value)
  const info = () => describeLabel(props.value, definitions())
  usePageTitle(() => info().name)
  const targets = (kind: TargetKind) => () => <LabelTargets labeler={props.labeler} value={props.value} kind={kind} />

  const labeler = useQuery(() => accountQuery(props.labeler))

  return (
    <TabbedPage
      section={props.section}
      header={
        <EntityHeader
          banner={labeler.data?.bannerCid && cdnImageUrl('banner', props.labeler, labeler.data.bannerCid)}
          avatar={
            <HeaderGlyph>
              <path d="M3.5 3.5h7.8l9.2 9.2-7.8 7.8-9.2-9.2Z" stroke-linejoin="round" />
              <circle cx="8" cy="8" r="1.4" />
            </HeaderGlyph>
          }
          title={info().name}
          details={
            <>
              <span class="inline-flex min-w-0 items-center gap-2">
                from <AccountName did={props.labeler} />
              </span>
            </>
          }
          body={<Show when={info().description}>{(description) => <p>{description()}</p>}</Show>}
        />
      }
      groups={[
        {
          sections: [
            { id: 'accounts', title: 'Accounts', render: targets('account') },
            { id: 'posts', title: 'Posts', render: targets('post') },
            { id: 'lists', title: 'Lists', render: targets('list') },
            {
              id: 'info',
              title: 'Info',
              render: () => (
                <>
                  <Show when={SOURCE_NOTES[info().source]}>{(note) => <p class="mb-4 text-muted">{note()}</p>}</Show>
                  <Show when={definition()}>
                    {(found) => (
                      <Facts>
                        <Fact term="Marked with">{described(SEVERITY, found().severity)}</Fact>
                        <Fact term="Covers">{described(BLURS, found().blurs)}</Fact>
                        <Fact term="By default">{described(DEFAULT_SETTING, found().defaultSetting ?? 'warn')}</Fact>
                        <Fact term="Who can see it">
                          {found().adultOnly ? 'Only people who allow adult content' : 'Anyone who chooses to'}
                        </Fact>
                      </Facts>
                    )}
                  </Show>
                </>
              ),
            },
          ],
        },
      ]}
    />
  )
}

function LabelTargets(props: { labeler: Did; value: string; kind: TargetKind }) {
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() =>
    verifiedPagedQuery(
      queryClient,
      ['label-targets', props.labeler, props.value, props.kind],
      (cursor) => getLabelTargets({ labeler: props.labeler, value: props.value, kind: props.kind }, cursor),
      (target) => [target.subject],
    ),
  )
  return (
    <Paged query={query} empty={`No ${props.kind}s currently carry this label.`}>
      {(target) => (
        <Row meta={`since ${formatDate(target.latestActivityAt)}`} subject={target.subject}>
          <SubjectSummary subject={target.subject} />
        </Row>
      )}
    </Paged>
  )
}
