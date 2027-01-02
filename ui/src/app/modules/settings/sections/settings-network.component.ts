import type { NetworkAdapterAvailable, NetworkAdapterSelected, ResolvedBindEntry } from '@/app/modules/settings/settings.interfaces'

import { ChangeDetectionStrategy, Component, createEnvironmentInjector, DestroyRef, EnvironmentInjector, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { isStandalonePWA } from 'is-standalone-pwa'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { ApiService } from '@/app/core/communication/api.service'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { readWebRoot } from '@/app/core/helpers/web-root.helper'
import { NETWORK_INTERFACES_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { PortOverviewModalComponent } from '@/app/modules/settings/port-overview-modal/port-overview-modal.component'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'
import { SelectNetworkInterfacesComponent } from '@/app/modules/settings/select-network-interfaces/select-network-interfaces.component'
import { PORT_MAX, PORT_MIN } from '@/app/modules/settings/settings-limits'

@Component({
  selector: 'app-settings-network',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './settings-network.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsNetworkComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private injector = inject(EnvironmentInjector)
  private $api = inject(ApiService)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  public isMatterSupported = this.$settings.isFeatureEnabled('matterSupport')
  public isPwa = Boolean(isStandalonePWA())
  // The numbers for the texts under the fields that are not valid
  protected readonly portLimits = { min: PORT_MIN, max: PORT_MAX }

  public readonly showAvahiMdnsOption = signal(false)
  public readonly showResolvedMdnsOption = signal(false)
  public readonly adaptersAvailable = signal<NetworkAdapterAvailable[]>([])
  public readonly adaptersSelected = signal<NetworkAdapterSelected[]>([])
  public readonly hbMDnsIsSaving = signal(false)
  public hbMDnsFormControl = new FormControl('')
  public enableMdnsAdvertiseFormControl = new FormControl(false)
  public readonly enableMdnsAdvertiseIsSaving = signal(false)
  public readonly hbPortIsInvalid = signal(false)
  public readonly hbPortIsSaving = signal(false)
  public hbPortFormControl = new FormControl(0)
  public readonly uiPortIsInvalid = signal(false)
  public readonly uiPortIsSaving = signal(false)
  public uiPortFormControl = new FormControl(0)
  public readonly hbStartPortIsInvalid = signal(false)
  public readonly hbStartPortIsSaving = signal(false)
  public hbStartPortFormControl = new FormControl(0)
  public readonly hbEndPortIsInvalid = signal(false)
  public readonly hbEndPortIsSaving = signal(false)
  public hbEndPortFormControl = new FormControl(0)
  public readonly uiHostIsSaving = signal(false)
  public uiHostFormControl = new FormControl('')
  public readonly uiProxyHostIsSaving = signal(false)
  public uiProxyHostFormControl = new FormControl('')
  public readonly uiWebRootIsSaving = signal(false)
  public readonly uiWebRootIsInvalid = signal(false)
  public uiWebRootFormControl = new FormControl('')

  /**
   * Fill the fields of this section from the saved settings, and save each field when it changes.
   */
  public init(): void {
    // (2) Disable some settings that can modify the URL from being changed from a PWA
    //     This is to stop users from getting stuck if they change the host or port
    if (this.isPwa) {
      this.uiPortFormControl.disable()
      this.uiHostFormControl.disable()
      this.uiProxyHostFormControl.disable()
      this.uiWebRootFormControl.disable()
    }

    this.uiPortFormControl.patchValue(this.$settings.env.port, { emitEvent: false })
    this.uiPortFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.uiPortSave(value!))

    this.uiHostFormControl.patchValue(this.$settings.host || '', { emitEvent: false })
    this.uiHostFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.uiHostSave(value!))

    this.uiProxyHostFormControl.patchValue(this.$settings.proxyHost || '', { emitEvent: false })
    this.uiProxyHostFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.uiProxyHostSave(value!))

    this.uiWebRootFormControl.patchValue(this.$settings.webRoot || '', { emitEvent: false })
    this.uiWebRootFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.uiWebRootSave(value!))

    this.enableMdnsAdvertiseFormControl.patchValue(this.$settings.env.enableMdnsAdvertise || false, { emitEvent: false })
    this.enableMdnsAdvertiseFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.enableMdnsAdvertiseSave(value!))
  }

  public async selectNetworkInterfaces(): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: NETWORK_INTERFACES_MODAL_DATA,
        useValue: {
          adaptersAvailable: this.adaptersAvailable(),
          adaptersSelected: this.adaptersSelected(),
          // Before v2.5.1, Homebridge fails to start Matter when bridge.bind holds an address
          canBindByAddress: this.$settings.isFeatureEnabled('bridgeBindByAddress'),
        },
      },
    ], this.injector)

    const ref = this.$modal.open(SelectNetworkInterfacesComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })

    try {
      // Adapter names, or the IP address chosen in place of a name
      const adapters: string[] = await ref.result
      await this.$api.put('/server/network-interfaces/bridge', { adapters })
      this.$settings.showRestartToast()
      this.buildBridgeNetworkAdapterList(
        await this.$api.get<ResolvedBindEntry[]>('/server/network-interfaces/bridge/resolved'),
      )
    } catch (error: any) {
      if (error !== 'Dismiss') {
        console.error(error)
        this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      }
    }
  }

  public openPortOverview(): void {
    this.$modal.open(PortOverviewModalComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  public async initNetworkingOptions(): Promise<void> {
    try {
      await this.getNetworkSettings()
      const onLinux = (
        this.$settings.env.runningInLinux
        || this.$settings.env.runningInDocker
        || this.$settings.env.runningInSynologyPackage
        || this.$settings.env.runningInPackageMode
      )
      if (onLinux) {
        this.showAvahiMdnsOption.set(true)
        this.showResolvedMdnsOption.set(true)
      }
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
    }
  }

  private async getNetworkSettings(): Promise<void> {
    const [system, adapters, mdnsAdvertiser, port, ports] = await Promise.all([
      this.$api.get<NetworkAdapterAvailable[]>('/server/network-interfaces/system'),
      this.$api.get<ResolvedBindEntry[]>('/server/network-interfaces/bridge/resolved'),
      this.$api.get<{ advertiser: string }>('/server/mdns-advertiser'),
      this.$api.get<{ port: number }>('/server/port'),
      this.$api.get<{ start?: number, end?: number }>('/server/ports'),
    ])

    this.adaptersAvailable.set(system)
    this.buildBridgeNetworkAdapterList(adapters)

    this.hbMDnsFormControl.patchValue(mdnsAdvertiser.advertiser, { emitEvent: false })
    this.hbMDnsFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.hbMDnsSave(value!))

    this.hbPortFormControl.patchValue(port.port, { emitEvent: false })
    this.hbPortFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(port => this.hbPortSave(port!))

    this.hbStartPortFormControl.patchValue(ports.start ?? null, { emitEvent: false })
    this.hbStartPortFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(port => this.hbStartPortSave(port!))

    this.hbEndPortFormControl.patchValue(ports.end ?? null, { emitEvent: false })
    this.hbEndPortFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(port => this.hbEndPortSave(port!))
  }

  private async hbMDnsSave(value: string): Promise<void> {
    try {
      this.hbMDnsIsSaving.set(true)
      await this.$api.put('/server/mdns-advertiser', { advertiser: value })
      setTimeout(() => {
        this.hbMDnsIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbMDnsIsSaving.set(false)
    }
  }

  private async hbPortSave(value: number): Promise<void> {
    // The same limits as the server has, so a port out of range gets the text under the field, not only a message
    if (!value || typeof value !== 'number' || value < PORT_MIN || value > PORT_MAX || Number.isInteger(value) === false || value === this.uiPortFormControl.value) {
      this.hbPortIsInvalid.set(true)
      return
    }

    try {
      this.hbPortIsSaving.set(true)
      await this.$api.put('/server/port', { port: value })
      this.hbPortIsInvalid.set(false)
      setTimeout(() => {
        this.hbPortIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbPortIsSaving.set(false)
    }
  }

  private async hbStartPortSave(value: number): Promise<void> {
    if (value && (typeof value !== 'number' || !Number.isInteger(value) || value < PORT_MIN || value > PORT_MAX)) {
      this.hbStartPortIsInvalid.set(true)
      return
    }
    const end = this.hbEndPortFormControl.value
    if (value && end && value >= end) {
      this.hbStartPortIsInvalid.set(true)
      return
    }
    try {
      this.hbStartPortIsSaving.set(true)
      this.hbStartPortIsInvalid.set(false)
      await this.$api.put('/server/ports', { start: value || undefined, end: end || undefined })
      setTimeout(() => {
        this.hbStartPortIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbStartPortIsSaving.set(false)
      this.hbStartPortIsInvalid.set(true)
    }
  }

  private async hbEndPortSave(value: number): Promise<void> {
    if (value && (typeof value !== 'number' || !Number.isInteger(value) || value < PORT_MIN || value > PORT_MAX)) {
      this.hbEndPortIsInvalid.set(true)
      return
    }
    const start = this.hbStartPortFormControl.value
    if (value && start && start >= value) {
      this.hbEndPortIsInvalid.set(true)
      return
    }
    try {
      this.hbEndPortIsSaving.set(true)
      this.hbEndPortIsInvalid.set(false)
      await this.$api.put('/server/ports', { start: start || undefined, end: value || undefined })
      setTimeout(() => {
        this.hbEndPortIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbEndPortIsSaving.set(false)
      this.hbEndPortIsInvalid.set(true)
    }
  }

  private async uiPortSave(value: number): Promise<void> {
    if (!value || typeof value !== 'number' || value < PORT_MIN || value > PORT_MAX || Number.isInteger(value) === false || value === this.hbPortFormControl.value) {
      this.uiPortIsInvalid.set(true)
      return
    }

    try {
      this.uiPortIsSaving.set(true)
      this.$settings.setEnvItem('port', value)
      await this.queueUiSettingChange('port', value)
      this.uiPortIsInvalid.set(false)
      setTimeout(() => {
        this.uiPortIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiPortIsSaving.set(false)
    }
  }

  private async uiHostSave(value: string): Promise<void> {
    try {
      this.uiHostIsSaving.set(true)
      this.$settings.setItem('host', value)
      await this.queueUiSettingChange('host', value)
      setTimeout(() => {
        this.uiHostIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiHostIsSaving.set(false)
    }
  }

  private async uiProxyHostSave(value: string): Promise<void> {
    try {
      this.uiProxyHostIsSaving.set(true)
      this.$settings.setItem('proxyHost', value)
      await this.queueUiSettingChange('proxyHost', value)
      setTimeout(() => {
        this.uiProxyHostIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiProxyHostIsSaving.set(false)
    }
  }

  private async uiWebRootSave(typed: string): Promise<void> {
    // The server starts at the root when it reads a path it cannot use, so that one is never saved
    const value = readWebRoot(typed)
    if (value === null) {
      this.uiWebRootIsInvalid.set(true)
      return
    }

    try {
      this.uiWebRootIsSaving.set(true)
      this.$settings.setItem('webRoot', value)
      await this.queueUiSettingChange('webRoot', value)
      this.uiWebRootIsInvalid.set(false)
      setTimeout(() => {
        this.uiWebRootIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiWebRootIsSaving.set(false)
    }
  }

  private async enableMdnsAdvertiseSave(value: boolean): Promise<void> {
    try {
      this.enableMdnsAdvertiseIsSaving.set(true)
      this.$settings.setEnvItem('enableMdnsAdvertise', value)
      await this.queueUiSettingChange('enableMdnsAdvertise', value)
      setTimeout(() => {
        this.enableMdnsAdvertiseIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.enableMdnsAdvertiseIsSaving.set(false)
    }
  }

  // A bridge.bind entry is an adapter name or an IP address. The server works out which adapter an
  // address belongs to now, as Homebridge does at start, so an address is shown against its adapter
  private buildBridgeNetworkAdapterList(entries: ResolvedBindEntry[]) {
    if (!entries?.length) {
      this.adaptersSelected.set([])
      return
    }

    this.adaptersSelected.set(entries.map(({ entry, iface, isAddress }) => {
      const i = this.adaptersAvailable().find(x => x.iface === iface)
      if (i) {
        return {
          entry,
          byAddress: isAddress,
          iface: i.iface,
          selected: true,
          missing: false,
          ip4: i.ip4,
          ip6: i.ip6,
        }
      } else {
        return {
          entry,
          byAddress: isAddress,
          iface: entry,
          selected: true,
          missing: true,
        }
      }
    }))
  }
}
