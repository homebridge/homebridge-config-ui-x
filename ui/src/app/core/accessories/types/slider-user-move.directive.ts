import { DestroyRef, Directive, inject, output } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { NouisliderComponent } from 'ng2-nouislider'
import { take } from 'rxjs/operators'

/** One move of a slider by the user. */
export interface SliderMove {
  /** The handle that was moved: 0, or 1 for the upper handle of a slider with two. */
  handle: number
  /** The value the user left that handle on. */
  value: number
}

/** The part of the slider (noUiSlider) that is used here. */
interface Slider {
  get: () => string | string[]
  on: (event: string, callback: (values: string[], handle: number) => void) => void
  off: (event: string) => void
}

/**
 * Tells an accessory window that the user has moved a slider: which handle, and to which value.
 *
 * ⚠️ **A window sends a command only from `(userMove)`, never from `(ngModelChange)`.** The model of a slider also
 * changes when the accessory reports a new value, and the slider rounds such a value to its own steps. Sent from a
 * model change, a reported value went back to the accessory as a command: a light that faded from 20% to 80% got
 * "40%" on the way and stopped there.
 *
 * What counts as a move is the `change` event of the slider itself. It comes once when a drag ends, once for a tap
 * on the track and once for each press of an arrow key, and never for a value that was set from outside. A handle
 * that is let go where it was picked up is not a move.
 *
 * `(ngModelChange)` stays right for what is only shown, such as the text next to the slider.
 */
@Directive({
  selector: 'nouislider[userMove]',
  standalone: true,
})
export class SliderUserMoveDirective {
  public readonly userMove = output<SliderMove>()

  private readonly host = inject(NouisliderComponent, { self: true })

  constructor() {
    // The slider is built when it gets its first value, and it tells that value at once: one time for each
    // handle, so only the first time counts
    this.host.update
      .pipe(take(1), takeUntilDestroyed())
      .subscribe(() => this.listen(this.host.slider))

    // A drag that is still going on when the window closes ends later, on the page
    inject(DestroyRef).onDestroy(() => this.host.slider?.off('.userMove'))
  }

  private listen(slider: Slider) {
    // The same numbers that the model gets
    const read = (values: string[]): number[] => [
      this.host.toValues(values),
    ].flat()

    // The value of each handle while the user is not moving it. 'set' comes for a value from outside, and at the
    // end of each move, after 'change'.
    const rest = read([
      slider.get(),
    ].flat())
    slider.on('set.userMove', (values, handle) => {
      rest[handle] = read(values)[handle]
    })

    slider.on('change.userMove', (values, handle) => {
      const value = read(values)[handle]
      if (value !== rest[handle]) {
        this.userMove.emit({ handle, value })
      }
    })
  }
}
