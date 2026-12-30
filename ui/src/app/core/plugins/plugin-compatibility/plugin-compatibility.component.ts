import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core'
import { NgbAlert } from '@ng-bootstrap/ng-bootstrap/alert'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'
import { minVersion, SemVer } from 'semver'

import { PLUGIN_COMPATIBILITY_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SettingsService } from '@/app/core/ui/settings.service'

@Component({
  selector: 'app-plugin-compatibility',
  imports: [TranslatePipe, NgbAlert],
  standalone: true,
  templateUrl: './plugin-compatibility.component.html',
  styleUrl: './plugin-compatibility.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginCompatibilityComponent implements OnInit {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $settings = inject(SettingsService)
  private modalData = inject(PLUGIN_COMPATIBILITY_MODAL_DATA)

  // Public properties (from injected data)
  public plugin = this.modalData.plugin
  public isValidNode = this.modalData.isValidNode ?? false
  public isValidHb = this.modalData.isValidHb ?? false
  public action = this.modalData.action ?? null

  // Other properties
  public nodeMinVersion!: SemVer | null
  public nodeInstalledVersion!: string
  public hbMinVersion!: SemVer | null
  public hbInstalledVersion!: string

  public ngOnInit(): void {
    const plugin = this.plugin
    if (!plugin) {
      console.error('PluginCompatibilityComponent: plugin not provided')
      this.$activeModal.dismiss('Missing required data')
      return
    }

    // A package can name only one of these (homebridge has no homebridge version), and minVersion throws on undefined
    const engines = plugin.updateEngines
    this.nodeMinVersion = engines?.node
      ? minVersion(engines.node)
      : null
    this.nodeInstalledVersion = this.$settings.env.nodeVersion
    this.hbMinVersion = engines?.homebridge
      ? minVersion(engines.homebridge)
      : null
    this.hbInstalledVersion = this.$settings.env.homebridgeVersion!
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  public closeModal(): void {
    this.$activeModal.close(true)
  }
}
