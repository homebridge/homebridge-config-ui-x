import type { ChildBridge, ConfigSaveResponse } from '@/app/core/plugins/manage-plugins.interfaces'

import { createEnvironmentInjector, EnvironmentInjector, inject, Injectable } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'

import { TtlCacheService } from '@/app/core/caching/ttl-cache.service'
import { ApiService } from '@/app/core/communication/api.service'
import { RestartChildBridgesComponent } from '@/app/core/components/restart-child-bridges/restart-child-bridges.component'
import { RestartHomebridgeComponent } from '@/app/core/components/restart-homebridge/restart-homebridge.component'
import { RESTART_CHILD_BRIDGES_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'

const CACHE_KEY = 'status-child-bridges'

@Injectable({
  providedIn: 'root',
})
export class ChildBridgesService {
  private $api = inject(ApiService)
  private $cache = inject(TtlCacheService)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private injector = inject(EnvironmentInjector)

  /**
   * What the plugin settings windows show once a save is written. A strict
   * `false` is the server's word that the running plugin takes up the change, and
   * a toast says it is saved. Any other answer, one without the field among them,
   * asks for the restart.
   */
  public afterPluginSave(response: ConfigSaveResponse) {
    if (response.restartRequired === false) {
      this.$toastr.success(
        this.$translate.instant('plugins.settings.plugin_config_saved'),
        this.$translate.instant('toast.title_success'),
      )
      return
    }
    this.openCorrectRestartModalWithBridges(response.affectedBridges)
  }

  /**
   * Opens the correct restart modal based on whether the plugin has child bridges
   * @param pluginName - The name of the plugin to get child bridges for
   */
  public async openCorrectRestartModalForPlugin(pluginName: string) {
    const childBridges = await this.getChildBridgesForPlugin(pluginName)
    this.openCorrectRestartModalWithBridges(childBridges)
  }

  /**
   * Variant of `openCorrectRestartModalForPlugin` that uses a caller-supplied
   * bridge list — the config-editor mutation endpoints now return
   * `affectedBridges` inline (Phase 7), so callers no longer need to make
   * a separate `/status/homebridge/child-bridges` round-trip.
   */
  public openCorrectRestartModalWithBridges(childBridges: ChildBridge[] = []) {
    // Default to [] so callers passing through an absent `affectedBridges`
    // field (e.g. when the wrapped restart-info endpoint failed) fall
    // through to the full-Homebridge restart prompt instead of throwing
    // and silently losing the restart-required notice altogether.
    if (childBridges.length) {
      const injector = createEnvironmentInjector([
        {
          provide: RESTART_CHILD_BRIDGES_MODAL_DATA,
          useValue: {
            bridges: childBridges.map(childBridge => ({
              name: childBridge.name,
              username: childBridge.username,
              matterSerialNumber: childBridge.matterSerialNumber,
            })),
          },
        },
      ], this.injector)

      this.$modal.open(RestartChildBridgesComponent, {
        size: 'lg',
        backdrop: 'static',
        keyboard: false,
        injector,
      })
    } else {
      this.$modal.open(RestartHomebridgeComponent, {
        size: 'lg',
        backdrop: 'static',
        keyboard: false,
      })
    }
  }

  /**
   * Gets the full list of child bridges, cached.
   */
  public getAll(): Promise<ChildBridge[]> {
    return this.$cache.get<ChildBridge[]>(CACHE_KEY, () => this.$api.get<ChildBridge[]>('/status/homebridge/child-bridges'))
  }

  public invalidate(): void {
    this.$cache.invalidate(CACHE_KEY)
  }

  /**
   * Gets child bridges for a specific plugin
   * @param pluginName - The name of the plugin to get child bridges for
   * @returns Array of child bridges for the plugin
   */
  private async getChildBridgesForPlugin(pluginName: string): Promise<ChildBridge[]> {
    try {
      const data = await this.getAll()
      return data.filter(bridge => pluginName === bridge.plugin)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      return []
    }
  }
}
