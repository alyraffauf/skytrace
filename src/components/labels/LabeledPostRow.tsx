import { FeedRow } from '../feed/FeedRow'
import type { LabeledPost } from '../../types'
import type { PublicDataService } from '../../data/publicData'
import { RecordLabels } from './RecordLabels'

export function LabeledPostRow({
  item,
  displayNames,
  service,
}: {
  item: LabeledPost
  displayNames?: ReadonlyMap<string, string>
  service: PublicDataService
}) {
  return (
    <FeedRow
      item={item.post}
      service={service}
      footer={
        <RecordLabels
          title="Post labels"
          labels={item.labels}
          hasUnavailableLabels={item.hasUnavailableLabels}
          displayNames={displayNames}
        />
      }
    />
  )
}
