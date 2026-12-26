import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'
import { gt } from 'semver'

import { CopyButtonComponent } from '@/app/core/components/copy-button/copy-button.component'
import { MarkdownComponent } from '@/app/core/components/markdown/markdown.component'
import { APT_CHANNEL_NAMES, AptPackageService } from '@/app/modules/status/widgets/update-info-widget/apt-package.service'
import { AptPackageChannel, AptPackageDetails } from '@/app/modules/status/widgets/widgets.interfaces'

interface ChannelRow {
  id: AptPackageChannel
  name: string
  icon: string
  description: string
  version?: string
  isSelected: boolean
  /** The newest version is older than the installed one: apt keeps the installed version until there is a newer one. */
  isOlder: boolean
}

@Component({
  selector: 'app-apt-package-modal',
  imports: [
    TranslatePipe,
    CopyButtonComponent,
    MarkdownComponent,
  ],
  standalone: true,
  templateUrl: './apt-package-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AptPackageModalComponent {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $aptPackage = inject(AptPackageService)

  // Signals
  /** The window opens when the details are there. It keeps the last ones when a later check fails. */
  public readonly aptPackage = linkedSignal<AptPackageDetails | null, AptPackageDetails>({
    source: this.$aptPackage.aptPackage,
    computation: (aptPackage, previous) => aptPackage ?? previous!.value,
  })

  public readonly channels = computed(() => this.getChannels())
  public readonly saving = this.$aptPackage.saving
  /** For systems where the UI may not change the channel. */
  public readonly channelCommands = computed(() => this.channels()
    .filter(({ id }) => id !== 'legacy' && id !== this.aptPackage().channel)
    .map(({ id }) => `sudo systemctl start homebridge-package-channel@${id}`))

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  /** Closes as confirmed: the widget then starts the update. */
  public update(): void {
    this.$activeModal.close()
  }

  public chooseChannel(channel: AptPackageChannel): void {
    this.$aptPackage.chooseChannel(channel)
  }

  private getChannels(): ChannelRow[] {
    const { channel: current, channelVersions, currentVersion } = this.aptPackage()
    const channels: Array<Pick<ChannelRow, 'id' | 'icon' | 'description'>> = [
      {
        id: 'stable',
        icon: 'fa-shield-halved',
        description: 'status.widget.info.apt_stable_desc',
      },
      {
        id: 'beta',
        icon: 'fa-flask',
        description: 'status.widget.info.apt_beta_desc',
      },
      {
        id: 'alpha',
        icon: 'fa-triangle-exclamation',
        description: 'status.widget.info.apt_alpha_desc',
      },
    ]
    // Legacy has Homebridge 1.x, but apt sees it as newer than the others. So it is not offered, only shown to its users
    if (current === 'legacy') {
      channels.push({
        id: 'legacy',
        icon: 'fa-clock-rotate-left',
        description: 'status.widget.info.apt_legacy_desc',
      })
    }

    return channels.map((channel) => {
      const version = channelVersions[channel.id]
      return {
        ...channel,
        name: APT_CHANNEL_NAMES[channel.id],
        version,
        isSelected: channel.id === this.$aptPackage.selectedChannel(),
        isOlder: Boolean(version && gt(currentVersion, version)),
      }
    })
  }
}
