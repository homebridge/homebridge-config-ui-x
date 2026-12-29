import type { Plugin, PluginSort } from '@/app/core/plugins/manage-plugins.interfaces'

import { getCheckResult } from '@/app/core/plugins/plugin-checks'

const STORAGE_KEY = 'plugins-search-v1'

export const SORT_OPTIONS: { value: PluginSort, labelKey: string }[] = [
  { value: 'best', labelKey: 'plugins.sort.best' },
  { value: 'downloads', labelKey: 'plugins.sort.downloads_week' },
  { value: 'total', labelKey: 'plugins.sort.downloads_total' },
  { value: 'stars', labelKey: 'plugins.sort.stars' },
  { value: 'updated', labelKey: 'plugins.sort.updated' },
]

export type PluginFilter = 'all' | 'checked' | 'certified' | 'coMaintained'

export const FILTER_OPTIONS: { value: PluginFilter, labelKey: string, matches: (plugin: Plugin) => boolean }[] = [
  {
    value: 'all',
    labelKey: 'accessories.toolbar.show_all',
    matches: () => true,
  },
  {
    value: 'checked',
    labelKey: 'plugins.filter.in_program',
    matches: plugin => ['passed', 'awaiting'].includes(getCheckResult(plugin)),
  },
  {
    value: 'certified',
    labelKey: 'plugins.filter.certified',
    matches: plugin => getCheckResult(plugin) === 'passed',
  },
  {
    value: 'coMaintained',
    labelKey: 'plugins.filter.co_maintained',
    matches: plugin => plugin.name.startsWith('@homebridge-plugins/'),
  },
]

/** How the user wants to see the results of a search */
export interface PluginSearchView {
  sortBy: PluginSort
  filter: PluginFilter
}

export function saveSearchView(view: PluginSearchView): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(view))
  } catch {
    // Storage unavailable (private window or blocked): the choice still works until the user leaves the page
  }
}

export function loadSearchView(): PluginSearchView {
  let saved: Partial<Record<keyof PluginSearchView, unknown>> | null = null
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
  } catch {
    // Corrupt or unavailable storage: start from the defaults
  }
  // Keep only the values that the page still knows
  return {
    sortBy: SORT_OPTIONS.find(x => x.value === saved?.sortBy)?.value ?? 'best',
    filter: FILTER_OPTIONS.find(x => x.value === saved?.filter)?.value ?? 'all',
  }
}
