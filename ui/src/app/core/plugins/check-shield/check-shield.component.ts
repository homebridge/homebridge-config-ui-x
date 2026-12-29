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
  /** For one line of the list of checks: the translation key for screen readers, as the line is not the whole plugin */
  readonly label = input<string>()

  public readonly text = computed(() => this.label() ?? `plugins.checks.${this.result()}`)
}
