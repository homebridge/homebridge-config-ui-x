import { ChangeDetectionStrategy, Component, inject } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'

@Component({
  selector: 'app-credits',
  imports: [TranslatePipe],
  standalone: true,
  templateUrl: './credits.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreditsComponent {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)

  public translators = [
    { language: 'Finnish', github: 'l1500s' },
    { language: 'Hebrew', github: 'seidnerj' },
    { language: 'Polish', github: 'mkz212' },
    { language: 'Thai', github: 'tomzt' },
    { language: 'Traditional Chinese', github: 'rncchen' },
    { language: 'Ukrainian', github: 'xrust83' },
    { language: 'Vietnam', github: 'khanhnd88' },
  ]

  // Names and links stay the same in every language. Each sentence is translated
  // with a {{ link }} in it, where the link goes
  public readonly links = {
    nfarina: link('https://twitter.com/nfarina', 'Nick Farina'),
    khaost: link('https://twitter.com/khaost', 'Khaos Tian'),
    hapNodeJs: link('https://github.com/homebridge/HAP-NodeJS', 'HAP-NodeJS'),
    supereg: link('https://github.com/Supereg', 'Supereg'),
    oznu: link('https://github.com/oznu', 'oznu'),
    rfiorentino1: link('https://github.com/rfiorentino1', 'rfiorentino1'),
    appletechy: link('https://github.com/appletechy', 'appletechy'),
  }

  public readonly hbService = '<span class="font-monospace">hb-service</span>'
  public readonly homebridgeContributors = 'https://github.com/homebridge/homebridge/graphs/contributors'
  public readonly uiContributors = 'https://github.com/homebridge/homebridge-config-ui-x/graphs/contributors'

  /** The "all contributors" link, with its words in the user's language */
  public contributorsLink(url: string, text: string): string {
    return link(url, text)
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }
}

function link(url: string, text: string): string {
  return `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`
}
