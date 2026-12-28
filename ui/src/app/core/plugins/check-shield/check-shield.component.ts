import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { CheckResult } from '@/app/core/plugins/plugin-checks'

/**
 * The result of the checks of a plugin. Each result has its own symbol, so the colour is not the only sign.
 */
@Component({
  selector: 'app-check-shield',
  imports: [TranslatePipe],
  standalone: true,
  templateUrl: './check-shield.component.html',
  styleUrl: './check-shield.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckShieldComponent {
  readonly result = input.required<CheckResult>()
  /** The place that shows the shield also shows the text of the warning */
  readonly warning = input<boolean>(false)

  // There is only one icon, and a failed check is worse than a warning
  public readonly symbol = computed(() => this.warning() && this.result() !== 'failed'
    ? 'warning'
    : this.result())
}
