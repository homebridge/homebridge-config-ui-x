import { formatDate } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'

import { AuthService } from '@/app/core/auth/auth.service'
import { ApiService } from '@/app/core/communication/api.service'
import { PLUGIN_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { CheckShieldComponent } from '@/app/core/plugins/check-shield/check-shield.component'
import { getCheckReasons, getCheckResult, getCheckWarnings } from '@/app/core/plugins/plugin-checks'

interface InfoRow {
  /** Its translation key */
  label: string
  /** Text that is the same in all languages */
  lines?: string[]
  /** Translation keys */
  keys?: string[]
  /** A picture before the text */
  logo?: string
}

@Component({
  selector: 'app-plugin-info',
  imports: [CheckShieldComponent, TranslatePipe],
  standalone: true,
  templateUrl: './plugin-info.component.html',
  styleUrl: './plugin-info.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginInfoComponent implements OnInit {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $auth = inject(AuthService)
  private modalData = inject(PLUGIN_MODAL_DATA)

  // Public properties for component use
  public plugin = this.modalData.plugin
  public readonly result = getCheckResult(this.plugin)
  public readonly warnings = getCheckWarnings(this.plugin).filter(x => x !== 'plugins.checks.warning_held')

  // Signals
  private readonly iconError = signal(false)
  private readonly weeklyDownloads = signal(this.plugin.weeklyDownloads ?? null)
  public readonly pluginIcon = computed(() => {
    return (this.plugin?.icon && !this.iconError())
      ? this.plugin.icon
      : this.defaultIcon
  })

  /** Only what is known about this plugin */
  public readonly rows = computed<InfoRow[]>(() => {
    const { checks, isHbScoped, isUnmaintained, lastUpdated, latestVersion, stars, totalDownloads } = this.plugin
    const version = (x?: { version: string, date?: string }) => x && `v${x.version}${x.date
      ? ` (${x.date})`
      : ''}`
    const count = (x?: number | null) => x?.toLocaleString()
    // A hold is not about one version, and has its own reason
    const { last, passed } = checks?.hold
      ? {}
      : checks ?? {}
    const row = (label: string, ...lines: (string | undefined)[]) => ({
      label,
      lines: lines.filter(x => x !== undefined),
    })

    const rows: InfoRow[] = [
      row('plugins.info.latest_version', version(latestVersion
        ? { version: latestVersion, date: lastUpdated && formatDate(lastUpdated, 'yyyy-MM-dd', 'en-US') }
        : undefined)),
      row('plugins.info.last_check', version(last)),
      {
        label: 'plugins.info.problem',
        keys: checks?.hold
          ? []
          : getCheckReasons(this.plugin),
      },
      row('plugins.info.last_passed', version(passed)),
      row('plugins.info.reviewed', checks?.reviewed),
      {
        label: 'plugins.info.care',
        keys: isUnmaintained
          ? []
          : [
              isHbScoped ? 'plugins.info.care_team' : 'plugins.info.care_author',
            ],
        logo: isHbScoped ? 'assets/co-maintained.svg' : undefined,
      },
      row('plugins.info.fork_of', checks?.forkOf, checks?.forkNote),
      row('plugins.info.stars', count(stars)),
      row('plugins.info.downloads_week', count(this.weeklyDownloads())),
      row('plugins.info.downloads_total', count(totalDownloads)),
    ]
    return rows.filter(x => x.lines?.length || x.keys?.length)
  })

  // Other properties
  public readonly defaultIcon = 'assets/hb-icon.png'
  public readonly linkChecks = '<a href="https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge" target="_blank"><i class="fas fa-external-link-alt primary-text"></i></a>'
  public readonly linkUnmaintained = '<a href="https://github.com/homebridge/plugins/wiki/Unmaintained-Plugins" target="_blank"><i class="fas fa-external-link-alt primary-text"></i></a>'

  // Angular lifecycle hooks
  public ngOnInit(): void {
    // A search result already has them
    if (this.weeklyDownloads() === null) {
      void this.loadDownloads()
    }
  }

  // Public methods
  public handleIconError(): void {
    this.iconError.set(true)
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  // Private methods
  private async loadDownloads(): Promise<void> {
    if (!this.$auth.user.admin || !this.plugin.publicPackage) {
      return
    }
    try {
      const { downloads } = await this.$api.get(`/plugins/lookup/${encodeURIComponent(this.plugin.name)}/downloads`)
      this.weeklyDownloads.set(downloads)
    } catch {
      // It is only an extra fact, so without it the rest is still fine
    }
  }
}
