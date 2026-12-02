import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'

import { ApiService } from '@/app/core/communication/api.service'
import { LogViewComponent } from '@/app/core/components/log-view/log-view.component'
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
  imports: [LogViewComponent, NgbTooltip, TranslatePipe],
  standalone: true,
  templateUrl: './plugin-logs.component.html',
  styleUrl: './plugin-logs.component.scss',
  // The window's own log, filtered to the plugin, which closes with it.
  providers: [LogService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginLogsComponent implements OnInit {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $log = inject(LogService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $settings = inject(SettingsService)
  private modalData = inject(PLUGIN_LOGS_MODAL_DATA)

  // Public properties (from injected data)
  public plugin = this.modalData.plugin
  public childBridges: ChildBridge[] = this.modalData.childBridges ?? []
  private editorContext = this.modalData.editorContext

  // Signals
  public readonly midAction = signal(false)

  public get isLightTerminalTheme(): boolean {
    return this.$settings.getEffectiveTerminalLightingMode() === 'light'
  }

  // Lifecycle
  public ngOnInit(): void {
    void this.getPluginLog()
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
      // The window also shows the lines Homebridge writes itself straight after the plugin's, where it reports a child
      // bridge that cannot load the plugin, and the download reads through the same filter.
      this.$log.startLog({
        search: null,
        sources: new Set(sources),
        withHomebridgeAfter: true,
      })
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
