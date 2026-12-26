import { ChangeDetectionStrategy, Component, input, OnDestroy, signal } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

/** An icon that copies a text, and then shows a tick for a few seconds. */
@Component({
  selector: 'app-copy-button',
  imports: [TranslatePipe],
  standalone: true,
  templateUrl: './copy-button.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CopyButtonComponent implements OnDestroy {
  // Signals
  readonly text = input.required<string>()
  public readonly copied = signal(false)

  // Other properties
  private copiedTimeout?: ReturnType<typeof setTimeout>

  public ngOnDestroy(): void {
    clearTimeout(this.copiedTimeout)
  }

  public async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.text())
    } catch {
      // Browsers only have the clipboard on https and localhost, and most users open the UI on http
      if (!this.copyWithTextArea()) {
        return
      }
    }

    this.copied.set(true)
    clearTimeout(this.copiedTimeout)
    this.copiedTimeout = setTimeout(() => this.copied.set(false), 3000)
  }

  private copyWithTextArea(): boolean {
    const focused = document.activeElement as HTMLElement | null
    const textArea = document.createElement('textarea')
    textArea.value = this.text()
    textArea.style.position = 'fixed'
    textArea.style.left = '-999999px'
    document.body.appendChild(textArea)
    textArea.focus()
    textArea.select()
    try {
      return document.execCommand('copy')
    } catch (error) {
      console.error(error)
      return false
    } finally {
      textArea.remove()
      // For users of the keyboard, who would else start at the top of the page again
      focused?.focus()
    }
  }
}
