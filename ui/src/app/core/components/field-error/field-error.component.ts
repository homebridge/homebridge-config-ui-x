import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

/**
 * The text under a form field that says what is wrong with it. Every form of the UI uses this one, so they all
 * look and read the same:
 *
 *     <input id="form-name" aria-describedby="form-name-error" [class.is-invalid]="..." [attr.aria-invalid]="..." />
 *     <app-field-error id="form-name-error" [text]="errorText(form.controls.name)" />
 *
 * - `text` is the key of a translation, or nothing while the field is fine. For a field of a reactive form,
 *   `fieldErrorText()` (in `field-error.ts`) picks it, and only after the user has been in the field.
 * - The `id` goes on this element, and the field points at it with `aria-describedby`, so a screen reader reads
 *   the text together with the field.
 * - This element is always on the page, also with no text in it, and is a polite live region. A screen reader
 *   then reads a text once, when it comes up. Typing on does not change the text, so it is not read at each key.
 */
@Component({
  selector: 'app-field-error',
  imports: [TranslatePipe],
  standalone: true,
  templateUrl: './field-error.component.html',
  styleUrl: './field-error.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-live': 'polite' },
})
export class FieldErrorComponent {
  /** The key of the translation to show, or nothing while the field is fine */
  public readonly text = input<string | false | null | undefined>(null)

  /** The values for the `{{ }}` places in the translation, such as the lowest and highest number */
  public readonly params = input<Record<string, unknown> | undefined>(undefined)
}
