import type { Plugin, PluginCheckLine } from '@/app/core/plugins/manage-plugins.interfaces'

import { gt, prerelease, valid } from 'semver'

/**
 * - `passed`: certified, so it meets all requirements
 * - `awaiting`: in the program, but something is still open
 * - `unknown`: not in the program
 * - `local`: a private package, which cannot be published, so it cannot be in the program
 */
export type CheckResult = 'passed' | 'awaiting' | 'unknown' | 'local'

export function getCheckResult({ checks, private: isPrivate }: Plugin): CheckResult {
  if (isPrivate) {
    return 'local'
  }
  if (!checks?.open) {
    return 'unknown'
  }
  return checks.open.length ? 'awaiting' : 'passed'
}

/** Both versions, when there is a newer one than the result is about. A beta is never checked. */
export function getUncheckedVersion({ checks, latestVersion }: Plugin): { version: string, checked: string } | null {
  const checked = checks?.hold
    ? undefined
    : checks?.version
  if (!checked || !latestVersion || !valid(checked) || !valid(latestVersion)) {
    return null
  }
  return gt(latestVersion, checked) && !prerelease(latestVersion)
    ? { version: latestVersion, checked }
    : null
}

/** The translation key of what the result means, for the info window. */
export function getCheckMessage(plugin: Plugin): string {
  const result = getCheckResult(plugin)
  if (result !== 'awaiting') {
    return `plugins.checks.${result}_message`
  }
  if (plugin.checks?.open?.includes('first-check')) {
    return 'plugins.checks.awaiting_first'
  }
  return Object.values(plugin.checks?.list ?? {}).includes('fix')
    ? 'plugins.checks.awaiting_author'
    : 'plugins.checks.waiting_message'
}

const LINES: Record<PluginCheckLine, string> = {
  install: 'plugins.checks.line_install',
  versions: 'plugins.checks.line_versions',
  start: 'plugins.checks.line_start',
  crash: 'plugins.checks.line_crash',
  settings: 'plugins.checks.line_settings',
  safe: 'plugins.checks.line_safe',
  open: 'plugins.checks.line_open',
  details: 'plugins.checks.line_details',
  current: 'plugins.checks.line_current',
  review: 'plugins.checks.line_review',
}

export interface CheckLine {
  /** Its translation key */
  label: string
  /** The translation key of what is still open, or nothing when the line is fine */
  open?: string
}

/** The official list, with the result of each line. Empty when the plugin was never checked. */
export function getCheckLines({ checks }: Plugin): CheckLine[] {
  return checks?.open && checks.version
    ? (Object.keys(LINES) as PluginCheckLine[]).map((id) => {
        const state = checks.list?.[id]
        return {
          label: LINES[id],
          ...(state && { open: `plugins.checks.state_${state}` }),
        }
      })
    : []
}

/** The translation keys of the lines where the author has to change something. */
export function getLinesToFix({ checks }: Plugin): string[] {
  return (Object.keys(LINES) as PluginCheckLine[])
    .filter(id => checks?.list?.[id] === 'fix')
    .map(id => LINES[id])
}
