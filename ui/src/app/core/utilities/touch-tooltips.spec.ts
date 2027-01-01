import { ChangeDetectionStrategy, Component } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ignoreTapsForButtonTooltips } from '@/app/core/utilities/touch-tooltips'

@Component({
  selector: 'app-tooltip-host',
  imports: [NgbTooltip],
  template: `<button type="button" ngbTooltip="Search" triggers="hover">Go</button>
<i ngbTooltip="Valid" triggers="hover"></i>
`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class HostComponent {}

describe('ignoreTapsForButtonTooltips', () => {
  let fixture: ComponentFixture<HostComponent>
  let stop: () => void

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent)
    document.body.appendChild(fixture.nativeElement)
    fixture.detectChanges()
    stop = ignoreTapsForButtonTooltips(document)
  })

  afterEach(() => {
    stop()
    fixture.nativeElement.remove()
  })

  /** The events of a browser when a mouse moves over the element, or when a finger taps it */
  function point(selector: string, pointerType: 'mouse' | 'touch'): boolean {
    const { nativeElement, injector } = fixture.debugElement.query(By.css(selector))
    const over = Object.assign(new Event('pointerover', { bubbles: true }), { pointerType })
    nativeElement.dispatchEvent(over)
    nativeElement.dispatchEvent(new MouseEvent('mouseenter'))
    return injector.get(NgbTooltip).isOpen()
  }

  it('does not open the tooltip of a button after a tap', () => {
    expect(point('button', 'touch')).toBe(false)
  })

  it('opens the tooltip of a button under a mouse, also after a tap', () => {
    point('button', 'touch')
    expect(point('button', 'mouse')).toBe(true)
  })

  it('still opens the tooltip of an icon after a tap, as there is no other way to read it', () => {
    expect(point('i', 'touch')).toBe(true)
  })

  it('leaves the tooltips alone when it is removed', () => {
    stop()
    expect(point('button', 'touch')).toBe(true)
  })
})
