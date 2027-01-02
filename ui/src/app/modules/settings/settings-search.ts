import { TranslateService } from '@ngx-translate/core'

import { MATTER_PORT_MAX, MATTER_PORT_MIN } from '@/app/core/port-limits'

/** Which items belong to which section of the settings page */
export const SETTINGS_SECTION_ITEMS: Record<string, string[]> = {
  general: [
    'setting-name',
    'setting-backup',
    'setting-restore',
    'setting-users',
    'setting-logout-all',
  ],
  display: [
    'setting-lang',
    'setting-theme',
    'setting-lighting',
    'setting-menu',
    'setting-temp',
    'setting-cameras',
    'setting-terminal-font-size',
    'setting-terminal-font-weight',
    'setting-terminal-lighting-mode',
    'setting-wallpaper',
  ],
  startup: [
    'setting-debug',
    'setting-keep',
    'setting-insecure',
    'setting-security-control',
    'setting-scheduled-restart',
    'setting-metrics-startup',
    'setting-package-path',
    'setting-linux-shutdown',
    'setting-linux-restart',
    'setting-linux-temp',
    'setting-env-debug-manual',
    'setting-env-node',
    'setting-docker-startup',
  ],
  network: [
    'setting-interfaces',
    'setting-mdns',
    'setting-mdns-advertise',
    'setting-port-hb',
    'setting-port-range',
    'setting-network-host',
    'setting-network-proxy',
    'setting-network-web-root',
    'setting-ui-port-network',
    'setting-port-overview',
  ],
  hap: [
    'setting-hap-enabled',
    'setting-hap-disable-identifying-material',
  ],
  matter: [
    'setting-matter-enabled',
    'setting-matter-port',
    'setting-matter-port-range',
    'setting-matter-disable-ipv4',
  ],
  terminal: [
    'setting-terminal-log-max',
    'setting-terminal-log-truncate',
    'setting-terminal-persistence',
    'setting-terminal-warning',
    'setting-terminal-buffer',
  ],
  security: [
    'setting-security-auth',
    'setting-session-inactivity',
    'setting-security-session',
    'setting-security-https',
  ],
  cache: [
    'setting-accessory-debug',
    'setting-reset-accessory-ind',
    'setting-reset-bridge-accessories',
    'setting-reset-accessory-all',
  ],
  reset: [
    'setting-reset-bridge-ind',
    'setting-reset-bridge-all',
  ],
}

/**
 * The text of each section that the search of the settings page looks in
 * @param translate - The translation service for localized strings
 * @returns The text by section name
 */
export function getSettingsSectionContent(translate: TranslateService): Record<string, string> {
  return {
    general: translate.instant('settings.general.title_general'),
    display: translate.instant('settings.general.title_display'),
    startup: translate.instant('settings.title_startup_options'),
    network: translate.instant('settings.network.title_network'),
    hap: `${translate.instant('settings.hap.title')} ${translate.instant('settings.hap.desc')}`,
    matter: `${translate.instant('settings.matter.title')} ${translate.instant('settings.matter.desc')}`,
    terminal: translate.instant('settings.network.title_terminal'),
    security: translate.instant('settings.network.title_security'),
    cache: `${translate.instant('menu.label_accessories')} ${translate.instant('settings.cache.desc')}`,
    reset: `${translate.instant('reset.bridges.title')} ${translate.instant('reset.bridges.desc')}`,
  }
}

/**
 * The text of each item that the search of the settings page looks in
 * @param translate - The translation service for localized strings
 * @returns The text by item id
 */
export function getSettingsItemsContent(translate: TranslateService): Record<string, string> {
  // Map each setting item to its translated text (must match sectionItems)
  return {
    // General section
    'setting-name': translate.instant('settings.name'),
    'setting-backup': translate.instant('backup.title_backup'),
    'setting-restore': translate.instant('config.restore.title'),
    'setting-users': translate.instant('menu.tooltip_user_accounts'),
    'setting-logout-all': translate.instant('menu.tooltip_logout_all'),

    // Display section
    'setting-lang': translate.instant('settings.display.lang'),
    'setting-theme': translate.instant('settings.display.theme'),
    'setting-lighting': translate.instant('settings.display.lighting_mode'),
    'setting-menu': translate.instant('settings.display.menu_mode'),
    'setting-temp': translate.instant('settings.display.temp_units'),
    'setting-cameras': translate.instant('settings.display.cameras'),
    'setting-terminal-font-size': translate.instant('settings.terminal.theme'),
    'setting-terminal-font-weight': translate.instant('settings.terminal.theme'),
    'setting-terminal-lighting-mode': translate.instant('settings.terminal.theme'),
    'setting-wallpaper': translate.instant('settings.display.wallpaper'),

    // Startup section
    'setting-debug': translate.instant('settings.startup.debug'),
    'setting-keep': translate.instant('settings.startup.keep_accessories'),
    'setting-insecure': translate.instant('settings.startup.insecure'),
    'setting-security-control': translate.instant('settings.security.ui_control'),
    'setting-scheduled-restart': translate.instant('settings.startup.scheduled_restart'),
    'setting-metrics-startup': translate.instant('settings.startup.metrics'),
    'setting-package-path': translate.instant('settings.network.hb_package'),
    'setting-linux-shutdown': translate.instant('settings.linux.shutdown'),
    'setting-linux-restart': translate.instant('settings.linux.restart'),
    'setting-linux-temp': translate.instant('settings.linux.temp'),
    'setting-env-debug-manual': 'DEBUG',
    'setting-env-node': 'NODE OPTIONS',
    'setting-docker-startup': translate.instant('menu.docker.startup_script'),

    // Network section
    'setting-interfaces': translate.instant('settings.network.title_network_interfaces'),
    'setting-mdns': translate.instant('settings.mdns_advertiser'),
    'setting-mdns-advertise': translate.instant('settings.network.mdns_advertise'),
    'setting-port-hb': translate.instant('settings.network.port_hb'),
    'setting-port-range': translate.instant('settings.network.port_range'),
    'setting-network-host': translate.instant('settings.network.host'),
    'setting-network-proxy': translate.instant('settings.network.proxy'),
    'setting-network-web-root': translate.instant('settings.network.web_root'),
    'setting-ui-port-network': translate.instant('settings.network.port_ui'),
    'setting-port-overview': translate.instant('settings.ports.title'),

    // HAP section
    'setting-hap-enabled': `${translate.instant('common.labels.enabled')} ${translate.instant('settings.hap.enabled_desc')}`,
    'setting-hap-disable-identifying-material': `${translate.instant('settings.hap.disable_identifying_material')} ${translate.instant('settings.hap.disable_identifying_material_desc')}`,

    // Matter section
    'setting-matter-enabled': `${translate.instant('common.labels.enabled')} ${translate.instant('settings.matter.enabled_desc')}`,
    'setting-matter-port': `${translate.instant('settings.matter.port')} ${translate.instant('settings.matter.port_desc', { min: MATTER_PORT_MIN, max: MATTER_PORT_MAX })}`,
    'setting-matter-port-range': `${translate.instant('settings.network.port_range')} ${translate.instant('settings.matter.port_range_desc')}`,
    'setting-matter-disable-ipv4': `${translate.instant('settings.matter.disable_ipv4')} ${translate.instant('settings.matter.disable_ipv4_desc')}`,

    // Terminal section
    'setting-terminal-log-max': translate.instant('settings.terminal.log_max'),
    'setting-terminal-log-truncate': translate.instant('settings.terminal.log_truncate'),
    'setting-terminal-persistence': translate.instant('settings.terminal.persistence'),
    'setting-terminal-warning': translate.instant('settings.terminal.warning'),
    'setting-terminal-buffer': translate.instant('settings.terminal.buffer_size'),

    // Security section
    'setting-security-auth': translate.instant('settings.security.auth'),
    'setting-session-inactivity': translate.instant('settings.startup.session_inactivity_based'),
    'setting-security-session': translate.instant('settings.startup.session'),
    'setting-security-https': translate.instant('settings.security.https_enable'),

    // Cache section
    'setting-accessory-debug': translate.instant('settings.accessory.debug'),
    'setting-reset-accessory-ind': translate.instant('reset.accessory_ind.title'),
    'setting-reset-bridge-accessories': translate.instant('reset.bridge_accessories.title'),
    'setting-reset-accessory-all': translate.instant('reset.accessory_all.title'),

    // Reset section
    'setting-reset-bridge-ind': translate.instant('reset.bridge_ind.title'),
    'setting-reset-bridge-all': translate.instant('reset.bridge_all.title'),
  }
}
