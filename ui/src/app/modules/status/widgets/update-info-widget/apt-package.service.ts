import { computed, inject, Injectable, signal } from '@angular/core'
import { TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { concatMap, debounceTime, Subject } from 'rxjs'

import { ApiService } from '@/app/core/communication/api.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { AptPackageChannel, AptPackageDetails } from '@/app/modules/status/widgets/widgets.interfaces'

/** The names are the same in every language. */
export const APT_CHANNEL_NAMES: Record<AptPackageChannel, string> = {
  stable: 'Stable',
  beta: 'Beta',
  alpha: 'Alpha',
  legacy: 'Legacy',
}

/**
 * The homebridge apt package, for the widget and its window.
 *
 * A channel change can take longer than the window is open. So it is kept here: a window that is opened again must show
 * the change that is still going on.
 */
@Injectable({
  providedIn: 'root',
})
export class AptPackageService {
  // Injected dependencies
  private $api = inject(ApiService)
  private $errors = inject(HttpErrorService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  // Signals
  private readonly requestRunning = signal(false)
  /** A change failed, and the channel that is in use now could not be loaded. */
  private readonly channelUnknown = signal(false)
  private readonly details = signal<AptPackageDetails | null>(null)
  private readonly chosenChannel = signal<AptPackageChannel | null>(null)

  /** Null while it is loading, and when the check failed. */
  public readonly aptPackage = this.details.asReadonly()
  /** The channel that the user has chosen, which may still have to be saved. */
  public readonly selectedChannel = this.chosenChannel.asReadonly()

  /** An update now could come from another channel than the one that is shown. */
  public readonly saving = computed(() =>
    this.requestRunning() || this.channelUnknown() || this.isOtherChosen(),
  )

  private readonly choices = new Subject<AptPackageChannel>()

  constructor() {
    this.choices
      .pipe(debounceTime(500), concatMap(channel => this.setChannel(channel)))
      .subscribe()
  }

  /** Takes over what the server sent, but not during a change: it may be from before it. */
  public load(aptPackage: AptPackageDetails | null): void {
    if (!this.requestRunning() && !this.isOtherChosen()) {
      this.show(aptPackage)
    }
  }

  /** Changes where updates come from. Nothing is installed: when there is an update, the button for it appears. */
  public chooseChannel(channel: AptPackageChannel): void {
    this.chosenChannel.set(channel)
    this.choices.next(channel)
  }

  private isOtherChosen(): boolean {
    return this.chosenChannel() !== (this.details()?.channel ?? null)
  }

  private show(aptPackage: AptPackageDetails | null): void {
    this.details.set(aptPackage)
    this.chosenChannel.set(aptPackage?.channel ?? null)
    this.channelUnknown.set(false)
  }

  private async setChannel(channel: AptPackageChannel): Promise<void> {
    if (channel === this.details()?.channel && !this.channelUnknown()) {
      return
    }
    this.requestRunning.set(true)
    try {
      this.showResult(await this.$api.put('/platform-tools/linux/apt-package-channel', { channel }), channel)
      this.sayChanged(channel)
    } catch (error) {
      console.error(error)
      await this.afterError(error, channel)
    } finally {
      this.requestRunning.set(false)
    }
  }

  /** The change can be made although the request failed, such as when the answer was lost. So look what is in use now. */
  private async afterError(error: unknown, channel: AptPackageChannel): Promise<void> {
    try {
      const aptPackage: AptPackageDetails = await this.$api.get('/platform-tools/linux/apt-package')
      this.showResult(aptPackage, channel)
      if (aptPackage.channel === channel) {
        this.sayChanged(channel)
        return
      }
    } catch (loadError) {
      console.error(loadError)
      this.showResult(this.details()!, channel)
      this.channelUnknown.set(true)
    }
    this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
  }

  /** The row goes to the channel that is in use, unless the user has already chosen another one. */
  private showResult(aptPackage: AptPackageDetails, requested: AptPackageChannel): void {
    const chosen = this.chosenChannel()
    this.show(aptPackage)
    if (chosen !== requested) {
      this.chosenChannel.set(chosen)
    }
  }

  private sayChanged(channel: AptPackageChannel): void {
    this.$toastr.success(
      this.$translate.instant('status.widget.info.apt_channel_changed', { channel: APT_CHANNEL_NAMES[channel] }),
      this.$translate.instant('toast.title_success'),
    )
  }
}
