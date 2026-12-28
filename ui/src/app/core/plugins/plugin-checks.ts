import type { Plugin } from '@/app/core/plugins/manage-plugins.interfaces'

/** `unknown` is for a plugin that was never checked, and for one that waits for a person. */
export type CheckResult = 'passed' | 'failed' | 'unknown'

export function getCheckResult({ checks }: Plugin): CheckResult {
  if (checks?.hold || checks?.last?.ok === false) {
    return 'failed'
  }
  return checks?.last?.ok ? 'passed' : 'unknown'
}

// The checks of the plugins repo, in the words of a user. Several checks can have the same reason
const REASONS: Record<string, string> = {
  'installs': 'plugins.checks.why_install',
  'no-install-scripts': 'plugins.checks.why_install_script',
  'node-versions': 'plugins.checks.why_node',
  'homebridge-version': 'plugins.checks.why_homebridge',
  'loads': 'plugins.checks.why_start',
  'starts-without-settings': 'plugins.checks.why_start',
  'starts-with-settings': 'plugins.checks.why_start',
  'survives-network-failure': 'plugins.checks.why_network',
  'schema-exists': 'plugins.checks.why_settings',
  'schema-valid': 'plugins.checks.why_settings',
  'schema-required-list': 'plugins.checks.why_settings',
  'plugin-alias': 'plugins.checks.why_settings',
  'alias-matches-code': 'plugins.checks.why_settings',
  'name-setting': 'plugins.checks.why_settings',
  'transport-keywords': 'plugins.checks.why_transport',
  'source-public': 'plugins.checks.why_source',
  'issues-enabled': 'plugins.checks.why_issues',
  'fork-alias': 'plugins.checks.why_fork',
}

/** The translation keys of what was wrong, each one only once. */
export function getCheckReasons({ checks }: Plugin): string[] {
  return [
    ...new Set((checks?.last?.why ?? []).map(x => REASONS[x] ?? 'plugins.checks.why_other')),
  ]
}

const WARNINGS = {
  held: 'plugins.checks.warning_held',
  deprecated: 'plugins.checks.warning_deprecated',
  archived: 'plugins.checks.warning_archived',
  old: 'plugins.checks.warning_old',
  security: 'plugins.checks.warning_security',
}

/** The translation keys of the warnings. A later version of the plugin list can have ones that are not known here. */
export function getCheckWarnings({ checks }: Plugin): string[] {
  return (checks?.warnings ?? []).map(x => WARNINGS[x]).filter(Boolean)
}
