import type { ComponentFixture } from '@angular/core/testing'

import { TestBed } from '@angular/core/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WIDGET_REORDER_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { WidgetReorderComponent } from '@/app/modules/status/widget-reorder/widget-reorder.component'
import { activeModalStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The modal that changes the order of the dashboard widgets.
 *
 * It is the one way to reorder that works everywhere: the grid's drag-and-drop
 * needs a mouse, and a phone shows a single column with no dragging. Touch users
 * get up and down buttons on each row; keyboard and screen reader users get a
 * listbox where Tab picks a widget and the arrow keys move it.
 *
 * ⚠️ The keyboard handling must never trap focus inside the list. Tab is let
 * through at both ends of the list so Close and Save can still be reached, and
 * Escape is left to the modal, which closes without saving like every other
 * modal in the UI.
 */
describe('widgetReorderComponent', () => {
  let fixture: ComponentFixture<WidgetReorderComponent>
  let activeModal: ReturnType<typeof activeModalStub>

  const THREE = [
    { component: 'CpuWidgetComponent', name: 'CPU' },
    { component: 'MemoryWidgetComponent', name: 'Memory' },
    { component: 'NetworkWidgetComponent', name: 'Network' },
  ]

  /**
   * Build the modal.
   * @param widgets - the widgets to reorder, in their current order
   */
  async function open(widgets = THREE) {
    TestBed.resetTestingModule()
    activeModal = activeModalStub()

    TestBed.configureTestingModule({
      providers: [
        provideTestTranslate(),
        provideFakes({ activeModal }),
        {
          provide: WIDGET_REORDER_MODAL_DATA,
          useValue: { widgets },
        },
      ],
    })

    fixture = TestBed.createComponent(WidgetReorderComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    return fixture.componentInstance
  }

  /** The widget order the modal is showing. */
  function order(modal: WidgetReorderComponent) {
    return modal.widgets().map(w => w.component)
  }

  /**
   * Press a key on the list.
   * @param modal - the modal
   * @param key - the key name
   * @param shiftKey - whether shift is held
   */
  function press(modal: WidgetReorderComponent, key: string, shiftKey = false) {
    const event = new KeyboardEvent('keydown', { key, shiftKey })
    const preventDefault = vi.spyOn(event, 'preventDefault')
    const stopPropagation = vi.spyOn(event, 'stopPropagation')
    modal.onKeydown(event)
    return { preventDefault, stopPropagation }
  }

  /** Re-render after a change to a signal. */
  function render() {
    fixture.changeDetectorRef.markForCheck()
    fixture.detectChanges()
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('opening', () => {
    it('selects the first widget and offers the instructions', async () => {
      const modal = await open()

      // The instructions are the first widget's accessible description, so they
      // are read straight after its name rather than racing a live region
      expect(modal.selected()).toBe('CpuWidgetComponent')
      expect(modal.showHelp()).toBe(true)
      const first = fixture.nativeElement.querySelector('#reorder-item-CpuWidgetComponent')
      expect(first.getAttribute('aria-describedby')).toBe('reorder-instructions')
    })

    it('puts the first keyboard focus on the first widget', async () => {
      await open()

      // The modal focuses the element marked ngbAutofocus when it opens, rather
      // than the close button in the header
      const marked = fixture.nativeElement.querySelectorAll('[ngbAutofocus]')
      expect(marked).toHaveLength(1)
      expect(marked[0].id).toBe('reorder-item-CpuWidgetComponent')
    })

    it('says which screens the order applies to', async () => {
      // On a wide screen each widget keeps its own grid position, so saving a new
      // order there changes nothing the user can see
      await open()

      const body = fixture.nativeElement.querySelector('.modal-body').textContent
      expect(body).toContain('status.reorder.note_1')
      expect(body).toContain('status.reorder.note_2')
    })

    it('copes with an empty dashboard', async () => {
      const modal = await open([])

      expect(modal.selected()).toBeNull()
      expect(() => press(modal, 'ArrowDown')).not.toThrow()
      expect(() => press(modal, 'Home')).not.toThrow()
      expect(press(modal, 'Tab').preventDefault).not.toHaveBeenCalled()
    })
  })

  describe('moving with the buttons', () => {
    it('moves a widget up and down', async () => {
      const modal = await open()

      expect(modal.move('CpuWidgetComponent', 1)).toBe(true)
      expect(order(modal)).toEqual(['MemoryWidgetComponent', 'CpuWidgetComponent', 'NetworkWidgetComponent'])

      expect(modal.move('CpuWidgetComponent', -1)).toBe(true)
      expect(order(modal)).toEqual(['CpuWidgetComponent', 'MemoryWidgetComponent', 'NetworkWidgetComponent'])
    })

    it('selects the widget that was moved', async () => {
      const modal = await open()

      modal.move('NetworkWidgetComponent', -1)

      expect(modal.selected()).toBe('NetworkWidgetComponent')
    })

    it('refuses to move the first widget up or the last one down', async () => {
      const modal = await open()

      expect(modal.move('CpuWidgetComponent', -1)).toBe(false)
      expect(modal.move('NetworkWidgetComponent', 1)).toBe(false)
      expect(order(modal)).toEqual(['CpuWidgetComponent', 'MemoryWidgetComponent', 'NetworkWidgetComponent'])
    })

    it('refuses to move a widget that is not there', async () => {
      const modal = await open()

      expect(modal.move('WeatherWidgetComponent', 1)).toBe(false)
    })

    it('disables the buttons that would go off the ends', async () => {
      await open()

      const rows = fixture.nativeElement.querySelectorAll('[role="option"]')
      const [firstUp] = rows[0].querySelectorAll('button')
      const lastDown = rows[2].querySelectorAll('button')[1]
      expect(firstUp.disabled).toBe(true)
      expect(lastDown.disabled).toBe(true)
    })

    it('keeps the focus in the modal after a button is tapped', async () => {
      // ⚠️ The tapped row is moved on the page, which drops the focus onto the
      // page body. Escape then stops closing the modal.
      vi.useFakeTimers()
      await open()

      const down = fixture.nativeElement.querySelectorAll('[role="option"]')[0].querySelectorAll('button')[1]
      down.focus()
      down.click()
      render()
      vi.runAllTimers()

      expect(document.activeElement?.id).toBe('reorder-item-CpuWidgetComponent')
    })

    it('moves the widget when its button is tapped', async () => {
      const modal = await open()

      const down = fixture.nativeElement.querySelectorAll('[role="option"]')[0].querySelectorAll('button')[1]
      down.click()

      expect(order(modal)).toEqual(['MemoryWidgetComponent', 'CpuWidgetComponent', 'NetworkWidgetComponent'])
    })
  })

  describe('moving with the keyboard', () => {
    it('moves the selected widget with the up and down arrows', async () => {
      const modal = await open()

      press(modal, 'ArrowDown')
      expect(order(modal)).toEqual(['MemoryWidgetComponent', 'CpuWidgetComponent', 'NetworkWidgetComponent'])

      press(modal, 'ArrowUp')
      expect(order(modal)).toEqual(['CpuWidgetComponent', 'MemoryWidgetComponent', 'NetworkWidgetComponent'])
    })

    it.each(['Home', 'ArrowLeft'])('sends the widget to the top on %s', async (key) => {
      // A long dashboard would otherwise need one arrow press per position
      const modal = await open()
      modal.select('NetworkWidgetComponent')

      press(modal, key)

      expect(order(modal)).toEqual(['NetworkWidgetComponent', 'CpuWidgetComponent', 'MemoryWidgetComponent'])
    })

    it.each(['End', 'ArrowRight'])('sends the widget to the bottom on %s', async (key) => {
      const modal = await open()

      press(modal, key)

      expect(order(modal)).toEqual(['MemoryWidgetComponent', 'NetworkWidgetComponent', 'CpuWidgetComponent'])
    })

    it('moves the selection with tab and shift tab', async () => {
      const modal = await open()

      press(modal, 'Tab')
      expect(modal.selected()).toBe('MemoryWidgetComponent')

      press(modal, 'Tab', true)
      expect(modal.selected()).toBe('CpuWidgetComponent')
    })

    it('lets tab leave the list from the last widget', async () => {
      // ⚠️ Wrapping round would trap the keyboard in the list, with no way to
      // reach Save
      const modal = await open()
      modal.select('NetworkWidgetComponent')

      const { preventDefault } = press(modal, 'Tab')

      expect(preventDefault).not.toHaveBeenCalled()
      expect(modal.selected()).toBe('NetworkWidgetComponent')
    })

    it('lets shift tab leave the list from the first widget', async () => {
      const modal = await open()

      const { preventDefault } = press(modal, 'Tab', true)

      expect(preventDefault).not.toHaveBeenCalled()
      expect(modal.selected()).toBe('CpuWidgetComponent')
    })

    it.each([
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'Tab',
    ])('takes %s for itself', async (key) => {
      // Otherwise the arrow keys scroll the modal and tab leaves the list
      const modal = await open()
      modal.select('MemoryWidgetComponent')

      const { preventDefault, stopPropagation } = press(modal, key)

      expect(preventDefault).toHaveBeenCalled()
      expect(stopPropagation).toHaveBeenCalled()
    })

    it.each([
      ['escape, so the modal can close', 'Escape'],
      ['a key it does not use', 'a'],
      ['the space bar', ' '],
      ['enter', 'Enter'],
    ])('lets %s through', async (_case, key) => {
      const modal = await open()

      const { preventDefault, stopPropagation } = press(modal, key)

      expect(preventDefault).not.toHaveBeenCalled()
      expect(stopPropagation).not.toHaveBeenCalled()
    })

    it('drops the instructions after the first keypress', async () => {
      // They only need reading once, and repeating them on every arrow press
      // would drown out the position announcements
      const modal = await open()

      press(modal, 'Tab')

      expect(modal.showHelp()).toBe(false)
    })

    it('moves the keyboard focus onto the selected widget', async () => {
      // ⚠️ The selection is only announced because focus follows it
      vi.useFakeTimers()
      const modal = await open()

      press(modal, 'Tab')
      render()
      vi.runAllTimers()

      expect(document.activeElement?.id).toBe('reorder-item-MemoryWidgetComponent')
    })

    it('keeps the focus on a widget as it moves', async () => {
      vi.useFakeTimers()
      const modal = await open()

      press(modal, 'End')
      render()
      vi.runAllTimers()

      expect(document.activeElement?.id).toBe('reorder-item-CpuWidgetComponent')
    })

    it('selects a widget when it gets focus some other way', async () => {
      const modal = await open()

      fixture.nativeElement.querySelector('#reorder-item-NetworkWidgetComponent').dispatchEvent(new FocusEvent('focus'))

      expect(modal.selected()).toBe('NetworkWidgetComponent')
    })

    it('ignores a selection request for a widget that is not there', async () => {
      const modal = await open()

      modal.select('WeatherWidgetComponent')

      expect(modal.selected()).toBe('CpuWidgetComponent')
    })
  })

  describe('what a screen reader hears', () => {
    it('names each widget with its position', async () => {
      const modal = await open()

      expect(modal.getItemAriaLabel(THREE[1])).toBe('status.reorder.item_label')
    })

    it('announces each move', async () => {
      const modal = await open()

      modal.move('MemoryWidgetComponent', -1)

      expect(modal.liveMessage()).toContain('status.reorder.moved')
    })

    it('announces a move to the top or bottom', async () => {
      const modal = await open()

      press(modal, 'End')

      expect(modal.liveMessage()).toContain('status.reorder.moved_to_edge')
    })

    it('re-announces the same message twice in a row', async () => {
      // An unchanged live region is not read again, so an invisible character is
      // added to force it
      const modal = await open()

      modal.move('MemoryWidgetComponent', -1)
      const first = modal.liveMessage()
      modal.move('MemoryWidgetComponent', 1)
      modal.move('MemoryWidgetComponent', -1)

      expect(modal.liveMessage()).not.toBe(first)
    })
  })

  describe('saving', () => {
    it('cannot be saved until something has moved', async () => {
      const modal = await open()

      expect(modal.isFormUnchanged()).toBe(true)

      modal.move('CpuWidgetComponent', 1)
      expect(modal.isFormUnchanged()).toBe(false)

      // Moving it back is no change at all
      modal.move('CpuWidgetComponent', -1)
      expect(modal.isFormUnchanged()).toBe(true)
    })

    it('returns the new order as component names', async () => {
      const modal = await open()
      modal.move('NetworkWidgetComponent', -1)

      modal.saveModal()

      expect(activeModal.close).toHaveBeenCalledWith(['CpuWidgetComponent', 'NetworkWidgetComponent', 'MemoryWidgetComponent'])
    })

    it('throws the changes away when closed', async () => {
      const modal = await open()
      modal.move('NetworkWidgetComponent', -1)

      modal.dismissModal()

      expect(activeModal.dismiss).toHaveBeenCalledWith('Dismiss')
      expect(activeModal.close).not.toHaveBeenCalled()
    })

    it('does not change the list it was given', async () => {
      // The dashboard's own order must stay as it was if the modal is closed
      const widgets = [...THREE]
      const modal = await open(widgets)

      modal.move('CpuWidgetComponent', 1)

      expect(widgets.map(w => w.component)).toEqual(['CpuWidgetComponent', 'MemoryWidgetComponent', 'NetworkWidgetComponent'])
    })
  })
})
