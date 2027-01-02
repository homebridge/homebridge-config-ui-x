import { AfterContentChecked, ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, signal } from '@angular/core'

/**
 * What a tile is to somebody who cannot see it:
 * - `switch`: a tap turns the accessory on or off;
 * - `button`: a tap does something that is not plain on and off (a lock, a garage door, a blind);
 * - `dialog`: a tap opens a dialog with the controls;
 * - `info`: the tile only shows a value, and a tap does nothing.
 */
export type TileKind = 'switch' | 'button' | 'dialog' | 'info'

/** Text as a screen reader should say it: one line, no "..." of a state in progress, no dot between two values */
function spoken(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\s*(?:\.{3}|…)/g, '')
    .trim()
}

/**
 * The box of every accessory tile, for screen readers and the keyboard.
 *
 * This is the one place that gives a tile its role, its name and its state, so a tile does not carry its own
 * copy. The name is what the tile shows, in one line: the name of the accessory, its type and its state, as in
 * "Kitchen, Lightbulb, 50%". A screen reader says the new line when the state changes.
 *
 * The name and the state are read from the two labels of the tile (`.accessory-label`: the first is the name, the
 * rest are the state), so they cannot differ from what is on the screen. A tile that has more to say than it shows
 * passes `tileState`.
 *
 * ⚠️ The tile has to hide its own content from screen readers (`aria-hidden="true"`), or they read it twice.
 * `tile-box.spec.ts` goes through all tiles and checks this, and that each has a name.
 */
@Component({
  selector: '[appTileBox]',
  standalone: true,
  templateUrl: './tile-box.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.role]': 'role()',
    '[attr.tabindex]': 'role() ? 0 : null',
    '[attr.aria-checked]': 'tileKind() === "switch" ? tileOn() : null',
    '[attr.aria-haspopup]': 'tileKind() === "dialog" ? "dialog" : null',
    '[attr.aria-label]': 'role() ? text() : null',
    '(keydown.space)': 'onSpace($event)',
  },
})
export class TileBoxComponent implements AfterContentChecked {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef)

  public readonly tileKind = input<TileKind>('info')

  /** The type of the accessory, translated, as in "Lightbulb" */
  public readonly tileType = input<string | null | undefined>('')

  /** Whether a `switch` tile is on */
  public readonly tileOn = input(false, {
    transform: (value: unknown) => !!value,
  })

  /** The state in words, for a tile that has more to say than its label shows. An empty text means no state. */
  public readonly tileState = input<string | null>()

  private readonly shownName = signal('')
  private readonly shownState = signal('')

  protected readonly role = computed(() => {
    const kind = this.tileKind()
    if (kind === 'switch') {
      return 'switch'
    }
    return kind === 'info'
      ? null
      : 'button'
  })

  /** The one line a screen reader says for this tile */
  protected readonly text = computed(() => {
    const name = this.shownName()
    const type = spoken(this.tileType())
    const given = this.tileState()
    const state = given === undefined
      ? this.shownState()
      : spoken(given)

    const parts = [name]
    // A name that already holds the type ("Garage Door") does not get it a second time
    if (!name.toLowerCase().includes(type.toLowerCase())) {
      parts.push(type)
    }
    // Some tiles show their type where the state would be, when they have no state to show
    if (state.toLowerCase() !== type.toLowerCase()) {
      parts.push(state)
    }
    return parts.filter(Boolean).join(', ')
  })

  /**
   * Runs each time the tile has been drawn again, so after each change of what it shows.
   * Nothing is written to the page here: the two signals only change when the text of a label did.
   */
  public ngAfterContentChecked(): void {
    const [name, ...state] = Array.from(this.host.nativeElement.querySelectorAll('.accessory-label'), label => spoken(label.textContent))
    this.shownName.set(name ?? '')
    this.shownState.set(state.filter(Boolean).join(', '))
  }

  /** Space is the key of a switch and of a button, and must not scroll the page as well */
  protected onSpace(event: Event): void {
    if (this.role()) {
      event.preventDefault()
    }
  }
}
