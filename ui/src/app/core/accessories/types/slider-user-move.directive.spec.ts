import type { SliderMove } from '@/app/core/accessories/types/slider-user-move.directive'
import type { ComponentFixture } from '@angular/core/testing'

import { ChangeDetectorRef, Component, inject } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { FormsModule } from '@angular/forms'
import { NouisliderComponent } from 'ng2-nouislider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SliderUserMoveDirective } from '@/app/core/accessories/types/slider-user-move.directive'

/**
 * The directive that tells an accessory window when the user has moved a slider.
 *
 * ⚠️ **It must tell a move by the user apart from a value that comes from outside.** Every accessory window sends
 * its commands from `(userMove)`. If a value the accessory reports came out here, the window would send it back.
 *
 * ⚠️ **One drag is one move.** The slider has a new value at every step of a drag. A command for each of them
 * would make a blind start and stop, so the move is told once, when the user lets go.
 */
@Component({
  selector: 'app-slider-host',
  imports: [FormsModule, NouisliderComponent, SliderUserMoveDirective],
  template: `<nouislider [min]="0" [max]="100" [step]="step" [(ngModel)]="value" (userMove)="moves.push($event)" />
`,
})
class HostComponent {
  private cdr = inject(ChangeDetectorRef)

  public step = 1
  public value: number | number[] = 50
  public moves: SliderMove[] = []

  /** A new value that does not come from the slider, as when the accessory reports one. */
  public report(value: number | number[]) {
    this.value = value
    this.cdr.markForCheck()
  }
}

describe('sliderUserMoveDirective', () => {
  let fixture: ComponentFixture<HostComponent>
  let host: HostComponent

  /**
   * A slider on a page.
   * @param value - its first value: one number, or two for a slider with two handles
   * @param step - the size of its steps
   */
  async function create(value: number | number[] = 50, step = 1) {
    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      imports: [HostComponent],
    })

    fixture = TestBed.createComponent(HostComponent)
    host = fixture.componentInstance
    host.value = value
    host.step = step
    fixture.detectChanges()
    // The slider is built when it gets its first value, one step after the first render
    await vi.advanceTimersByTimeAsync(1)

    // jsdom has no layout. The slider is 100 wide here, so one pixel is one percent
    const base: HTMLElement = fixture.nativeElement.querySelector('.noUi-base')
    base.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 100,
      height: 10,
    }) as DOMRect
  }

  /**
   * A value comes from outside, as when the accessory reports one.
   * @param value - the new value
   */
  async function setFromOutside(value: number | number[]) {
    host.report(value)
    fixture.detectChanges()
    // The slider takes a new value in a timeout of its own
    await vi.advanceTimersByTimeAsync(1)
    fixture.detectChanges()
  }

  const handle = (index = 0) => fixture.nativeElement.querySelectorAll('.noUi-handle')[index] as HTMLElement

  function press(key: string, index = 0) {
    handle(index).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  }

  /** The user takes hold of a handle, at `x` pixels from the left of the slider. */
  function grab(x: number, index = 0) {
    handle(index).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1, clientX: x }))
  }

  /** The user drags the handle that is held to `x` pixels from the left. */
  function dragTo(x: number) {
    document.documentElement.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: x }))
  }

  function letGo() {
    document.documentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }

  /** What the slider itself shows. */
  const shown = () => fixture.debugElement.children[0].componentInstance.slider.get(true)

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('a move by the user', () => {
    it('tells a press of an arrow key', async () => {
      await create()

      press('ArrowRight')

      expect(host.moves).toEqual([
        { handle: 0, value: 51 },
      ])
      expect(host.value).toBe(51)
    })

    it('tells each press of a key', async () => {
      // The window waits for the last one before it sends a command
      await create()

      press('ArrowLeft')
      press('ArrowLeft')

      expect(host.moves).toEqual([
        { handle: 0, value: 49 },
        { handle: 0, value: 48 },
      ])
    })

    it('tells a drag once, when the user lets go', async () => {
      await create()

      grab(50)
      dragTo(55)
      dragTo(62)
      dragTo(70)

      // The model follows the drag, for the text next to the slider
      expect(host.value).toBe(70)
      expect(host.moves).toEqual([])

      letGo()

      expect(host.moves).toEqual([
        { handle: 0, value: 70 },
      ])
    })

    it('tells a tap on the track', async () => {
      await create()

      const base: HTMLElement = fixture.nativeElement.querySelector('.noUi-base')
      base.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1, clientX: 80 }))

      expect(host.moves).toEqual([
        { handle: 0, value: 80 },
      ])
    })

    it('tells which handle of two was moved, and only the value of that one', async () => {
      await create([20, 60])

      press('ArrowRight', 1)
      press('ArrowLeft', 0)

      expect(host.moves).toEqual([
        { handle: 1, value: 61 },
        { handle: 0, value: 19 },
      ])
      expect(host.value).toEqual([19, 61])
    })
  })

  describe('what is not a move', () => {
    it('does not tell a value that comes from outside', async () => {
      await create()

      await setFromOutside(70)

      expect(shown()).toBe(70)
      expect(host.moves).toEqual([])
    })

    it('does not tell a value from outside that the slider rounds to its steps', async () => {
      // 65 is shown as 70 on a slider with steps of 10. Nobody picked 70
      await create(50, 10)

      await setFromOutside(65)

      expect(shown()).toBe(70)
      expect(host.moves).toEqual([])
    })

    it('does not tell the values from outside of a slider with two handles', async () => {
      await create([20, 60])

      await setFromOutside([30, 70])

      expect(shown()).toEqual([30, 70])
      expect(host.moves).toEqual([])
    })

    it('does not tell a handle that is let go where it was picked up', async () => {
      // The first value is 65, which a slider with steps of 10 shows as 70
      await create(65, 10)

      grab(70)
      letGo()

      expect(host.moves).toEqual([])
    })

    it('does not tell a drag that ends where it began', async () => {
      await create()

      grab(50)
      dragTo(60)
      dragTo(50)
      letGo()

      expect(host.moves).toEqual([])
    })

    it('tells a move after a value from outside by the value the user picked', async () => {
      await create()

      await setFromOutside(70)
      press('ArrowRight')

      expect(host.moves).toEqual([
        { handle: 0, value: 71 },
      ])
    })

    it('does not tell a drag that ends after the slider is gone', async () => {
      // The window was closed with the handle still held. The end of the drag comes later, on the page
      await create()
      const moves = host.moves

      grab(50)
      dragTo(70)
      fixture.destroy()

      expect(() => letGo()).not.toThrow()
      expect(moves).toEqual([])
    })
  })
})
