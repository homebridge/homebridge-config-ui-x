import { ChangeDetectionStrategy, Component, ElementRef, inject, OnDestroy, OnInit, signal, viewChild } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { Subject } from 'rxjs'

import { ApiService } from '@/app/core/communication/api.service'
import { PLUGIN_LOGS_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { ChildBridge } from '@/app/core/plugins/manage-plugins.interfaces'
import { SettingsService } from '@/app/core/ui/settings.service'
import { LogService } from '@/app/core/utilities/log.service'

// The fields of a config block that Homebridge names a logger after.
interface LoggedConfigBlock {
  name?: string
  platform?: string
}

@Component({
  selector: 'app-plugin-logs',
  imports: [TranslatePipe, NgbTooltip],
  standalone: true,
  templateUrl: './plugin-logs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:resize)': 'onWindowResize()',
  },
})
export class PluginLogsComponent implements OnInit, OnDestroy {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $log = inject(LogService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $settings = inject(SettingsService)
  private modalData = inject(PLUGIN_LOGS_MODAL_DATA)

  // ViewChild queries
  readonly termTarget = viewChild<ElementRef>('pluginlogoutput')

  // Public properties (from injected data)
  public plugin = this.modalData.plugin
  public childBridges: ChildBridge[] = this.modalData.childBridges ?? []
  private editorContext = this.modalData.editorContext

  // Signals
  public readonly midAction = signal(false)

  // Other properties
  private resizeEvent = new Subject<void>()

  public get isLightTerminalTheme(): boolean {
    return this.$settings.getEffectiveTerminalLightingMode() === 'light'
  }

  // Lifecycle
  public ngOnInit(): void {
    void this.getPluginLog()
  }

  public ngOnDestroy(): void {
    this.$log.destroyTerminal()
  }

  onWindowResize(): void {
    this.resizeEvent.next(undefined)
  }

  private patchXtermLiveRegion(): void {
    const host = this.termTarget()?.nativeElement as HTMLElement | undefined
    if (!host) {
      return
    }

    const live = host.querySelector('[aria-live]') as HTMLElement | null
    if (!live) {
      return
    }

    live.setAttribute('role', 'status')
    live.setAttribute('aria-live', 'polite')
    live.setAttribute('aria-atomic', 'true')
  }

  // Public methods
  public async restartChildBridges(): Promise<void> {
    this.midAction.set(true)
    try {
      for (const bridge of this.childBridges) {
        await this.$api.put(`/server/restart/${bridge.username}`, {})
      }
      this.$toastr.success(
        this.$translate.instant('plugins.manage.child_bridge_restart'),
        this.$translate.instant('toast.title_success'),
      )
      this.midAction.set(false)
    } catch (error) {
      console.error(error)
      this.$toastr.error(this.$translate.instant('plugins.manage.child_bridge_restart_failed'), this.$translate.instant('toast.title_error'))
      this.midAction.set(false)
    }
  }

  public async downloadLogFile(): Promise<void> {
    // The log service saves the lines this window shows, through the same filter, after its own warning.
    this.midAction.set(true)
    try {
      await this.$log.downloadLogFile(`${this.plugin.name}.log.txt`)
    } finally {
      this.midAction.set(false)
    }
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  // Private methods
  private async getPluginLog(): Promise<void> {
    // Get the plugin name as configured in the config file
    if (!this.plugin) {
      return
    }
    try {
      const blocks: LoggedConfigBlock[] = this.editorContext?.config
        ?? await this.$api.get(`/config-editor/plugin/${encodeURIComponent(this.plugin.name)}`)
      if (!this.plugin) {
        return
      }
      // Homebridge names each block's logger by the block's `name`, or else its platform, and skips an accessory with no
      // name. It logs a child bridge's own lines, and those of a child bridge platform with no name, under the package
      // name. The UI logs under a fixed name that never appears in its config.
      const sources = this.plugin.name === 'homebridge-config-ui-x'
        ? ['Homebridge UI']
        : [
            ...blocks.flatMap(block => block.name || block.platform || []),
            this.plugin.name,
          ]
      // Plugin logs are read-only - disable stdin so the xterm textarea is not a tab stop. The window also shows the lines
      // Homebridge writes itself straight after the plugin's, where it reports a child bridge that cannot load the
      // plugin, and the download reads through the same filter.
      this.$log.startTerminal(this.termTarget()!, this.$settings.getTerminalOptions({ disableStdin: true }), this.resizeEvent, {
        search: null,
        sources: new Set(sources),
        withHomebridgeAfter: true,
      })
      // Configure xterm's screen-reader live region for log announcements
      requestAnimationFrame(() => this.patchXtermLiveRegion())
    } catch (error) {
      console.error(error)
      const message = error instanceof Error
        ? (error as any).error?.message || error.message
        : this.$translate.instant('toast.title_error')
      this.$toastr.error(message, this.$translate.instant('toast.title_error'))
      this.$activeModal.dismiss()
    }
  }
}
