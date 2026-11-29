import { labelviewOrigin } from '../config/labelview'

export const PROFILE_TABS = [
  { id: 'feed', label: 'Feed' },
  { id: 'labels', label: 'Account labels' },
  { id: 'labeled-posts', label: 'Labeled posts' },
  { id: 'labeling-activity', label: 'Labeling activity' },
  { id: 'label-values', label: 'Label catalog' },
  { id: 'blocking', label: 'Blocked' },
  { id: 'blocked-by', label: 'Blocked by' },
  { id: 'lists', label: 'Lists' },
  { id: 'listed-on', label: 'Listed on' },
] as const

export type ProfileTabId = (typeof PROFILE_TABS)[number]['id']
export type ProfileTabSlug = Exclude<ProfileTabId, 'feed'>

export function isLabelerTab(id: ProfileTabId): boolean {
  return id === 'labeling-activity' || id === 'label-values'
}

export function isProfileTabEnabled(id: ProfileTabId): boolean {
  if ((isLabelerTab(id) || id === 'labels' || id === 'labeled-posts') && !labelviewOrigin()) return false
  return !window.__SKYTRACE_CONFIG__?.disabledTabs?.includes(id)
}

export function visibleProfileTabs(isLabeler: boolean | undefined) {
  return PROFILE_TABS.filter((tab) => isProfileTabEnabled(tab.id) && (!isLabelerTab(tab.id) || isLabeler))
}
