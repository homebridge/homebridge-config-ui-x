import { Directive, input, OnDestroy, output } from '@angular/core'

import { RE_IPAD_IPHONE_IPOD, RE_NON_SAFARI, RE_SAFARI } from '@/app/core/regex.constants'

@Directive({
  selector: '[shortClick], [longClick]',
  standalone: true,
  host: {
    '(keyup.enter)': 'onEnter($event)',
    '(keydown.space)': 'onSpace($event)',
    '(keydown.shift.enter)': 'onLongKey($event)',
    '(mouseup)': 'onMouseUp($event)',
    '(touchend)': 'onTouchEnd($event)',
    '(touchstart)': 'onMouseDown($event)',
    '(mousedown)': 'onMouseDown($event)',
    '(mousemove)': 'onMouseMove()',
    '(touchmove)': 'onMouseMove()',
  },
})
export class LongClickDirective implements OnDestroy {
  private downTimeout!: ReturnType<typeof setTimeout>
  private done = false
  private touchInProgress = false
  private lastTouchTime = 0
  private lastLongKeyTime = 0

  public readonly duration = input(350)

  public readonly longClick = output<MouseEvent | TouchEvent | KeyboardEvent>()
  public readonly shortClick = output<MouseEvent | KeyboardEvent | TouchEvent>()

  public onEnter(event: Event) {
    // The Enter of a Shift + Enter, let go just after the Shift key: it was the long press, not a tap as well
    if (Date.now() - this.lastLongKeyTime < 500) {
      return
    }
    this.shortClick.emit(event as KeyboardEvent)
  }

  /**
   * Space is a tap as well, as on any button or switch. It would also scroll the page, so that is stopped.
   * Here, and not in each tile, so a tile cannot be without it or act on it twice.
   */
  public onSpace(event: Event) {
    event.preventDefault()
    // A key held down sends this event again and again, which would turn a light on and off and on
    if ((event as KeyboardEvent).repeat) {
      return
    }
    this.shortClick.emit(event as KeyboardEvent)
  }

  /**
   * Shift + Enter is the long press of a keyboard: holding a key down cannot stand in for it, as a held key repeats.
   * Without this, what a long press opens (the extra controls of an accessory) could not be reached by keyboard.
   */
  public onLongKey(event: Event) {
    event.preventDefault()
    // A key held down sends this event again and again
    if ((event as KeyboardEvent).repeat) {
      return
    }
    this.lastLongKeyTime = Date.now()
    this.longClick.emit(event as KeyboardEvent)
  }

  public onMouseUp(event: MouseEvent): void {
    if (!this.touchInProgress && !this.isSyntheticEvent()) {
      clearTimeout(this.downTimeout)
      if (!this.done) {
        this.done = true
        this.shortClick.emit(event)
      }
    }
  }

  public onTouchEnd(event: TouchEvent): void {
    clearTimeout(this.downTimeout)

    if (!this.done) {
      this.done = true
      this.shortClick.emit(event)
    }

    // The replay is timed from the finger lifting, not from it landing: a long
    // press outlasts the window on its own, so timing from touchstart would let
    // the replay through
    this.lastTouchTime = Date.now()

    setTimeout(() => {
      this.touchInProgress = false
    }, 150)
  }

  public onMouseDown(event: MouseEvent | TouchEvent): void {
    // Check for touch event by looking for touches property instead of instanceof
    if ('touches' in event) {
      this.touchInProgress = true
      this.done = false
      this.lastTouchTime = Date.now()

      if (event.cancelable && this.isSafariMobile()) {
        event.preventDefault()
      }

      this.downTimeout = setTimeout(() => {
        if (!this.done) {
          this.done = true
          this.longClick.emit(event)
        }
      }, this.duration())
      return
    }

    // If not a touch event, handle as mouse event
    if (!this.touchInProgress && !this.isSyntheticEvent()) {
      if ((event as MouseEvent).button === 0) {
        this.done = false
        this.downTimeout = setTimeout(() => {
          if (!this.done) {
            this.done = true
            this.longClick.emit(event)
          }
        }, this.duration())
      }
    }
  }

  public onMouseMove(): void {
    this.done = true
    clearTimeout(this.downTimeout)
  }

  /**
   * True while a mouse event is close enough to a touch to be iOS replaying it.
   * Deliberately independent of `touchInProgress`, which is cleared 150ms after
   * touchend - narrower than the replay this is here to block. Browsers on iOS
   * that are not Safari have no other protection, since `preventDefault()` on
   * touchstart is only safe to call there.
   */
  private isSyntheticEvent(): boolean {
    return Date.now() - this.lastTouchTime < 300
  }

  private isSafariMobile(): boolean {
    const userAgent = navigator.userAgent
    return RE_IPAD_IPHONE_IPOD.test(userAgent) && RE_SAFARI.test(userAgent) && !RE_NON_SAFARI.test(userAgent)
  }

  public ngOnDestroy() {
    clearTimeout(this.downTimeout)
    this.touchInProgress = false
  }
}
