import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'

import { WIDGET_REORDER_MODAL_DATA } from '@/app/core/modal-data-tokens'

export interface WidgetReorderEntry {
  component: string
  name: string
}

/**
 * Change the order of the dashboard widgets.
 *
 * The grid's drag-and-drop only works with a mouse, and on a phone the grid is a
 * single column with no dragging at all, so this list is the one way to reorder
 * that works everywhere: up and down buttons for touch, and the keyboard for
 * screen readers. Save returns the new order as a list of component names.
 */
@Component({
  selector: 'app-widget-reorder',
  imports: [
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './widget-reorder.component.html',
  styleUrl: './widget-reorder.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WidgetReorderComponent {
  private $activeModal = inject(NgbActiveModal)
  private $translate = inject(TranslateService)
  private modalData = inject(WIDGET_REORDER_MODAL_DATA)

  private readonly originalOrder = this.modalData.widgets.map(w => w.component)
  private actionTick = 0

  public readonly widgets = signal<WidgetReorderEntry[]>([...this.modalData.widgets])
  public readonly selected = signal<string | null>(this.modalData.widgets[0]?.component ?? null)
  public readonly liveMessage = signal('')
  // True until the first keypress - drives the aria-describedby that reads the
  // keyboard instructions once, when the modal opens.
  public readonly showHelp = signal(true)

  public readonly isFormUnchanged = computed(() => {
    const current = this.widgets()
    return current.every((w, i) => w.component === this.originalOrder[i])
  })

  public select(component: string): void {
    if (this.widgets().some(w => w.component === component)) {
      this.selected.set(component)
    }
  }

  public getItemAriaLabel(widget: WidgetReorderEntry): string {
    return this.$translate.instant('status.reorder.item_label', {
      name: widget.name,
      position: this.indexOf(widget.component) + 1,
      total: this.widgets().length,
    })
  }

  public onKeydown(event: KeyboardEvent): void {
    // The instructions only need to be read once
    if (this.showHelp()) {
      this.showHelp.set(false)
    }

    let handled = true
    switch (event.key) {
      case 'Tab':
        handled = this.selectNext(event.shiftKey)
        break
      case 'ArrowUp':
        this.moveSelectedBy(-1)
        break
      case 'ArrowDown':
        this.moveSelectedBy(1)
        break
      case 'Home':
      case 'ArrowLeft':
        this.moveSelectedToEdge('top')
        break
      case 'End':
      case 'ArrowRight':
        this.moveSelectedToEdge('bottom')
        break
      default:
        handled = false
    }

    if (handled) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  /**
   * Move a widget up (delta -1) or down (delta +1). Used by the arrow keys and
   * the up and down buttons on each row. Returns true if the widget moved.
   *
   * The row is focused again afterwards: moving a row moves its element on the
   * page, which takes the focus away from it (or from a button tapped inside
   * it). Left on the page body, Escape would no longer close the modal.
   */
  public move(component: string, delta: number): boolean {
    const from = this.indexOf(component)
    const target = from + delta
    if (from < 0 || target < 0 || target >= this.widgets().length) {
      return false
    }

    this.selected.set(component)
    const name = this.moveTo(from, target)
    this.speak(this.$translate.instant('status.reorder.moved', {
      name,
      position: target + 1,
      total: this.widgets().length,
    }))
    this.focusItem(component)
    return true
  }

  public saveModal(): void {
    this.$activeModal.close(this.widgets().map(w => w.component))
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  private indexOf(component: string): number {
    return this.widgets().findIndex(w => w.component === component)
  }

  /**
   * Tab and Shift+Tab walk the list. At either end they are let through, so the
   * keyboard can still reach the Close and Save buttons.
   */
  private selectNext(previous: boolean): boolean {
    const list = this.widgets()
    const current = this.selected()
    const idx = current
      ? this.indexOf(current)
      : -1
    const next = previous
      ? idx - 1
      : idx + 1
    if (idx < 0 || next < 0 || next >= list.length) {
      return false
    }
    this.selected.set(list[next].component)
    this.focusItem(list[next].component)
    return true
  }

  private moveSelectedBy(delta: number): void {
    const selected = this.selected()
    if (selected) {
      this.move(selected, delta)
    }
  }

  private moveSelectedToEdge(edge: 'top' | 'bottom'): void {
    const selected = this.selected()
    const from = selected
      ? this.indexOf(selected)
      : -1
    if (from < 0) {
      return
    }
    const total = this.widgets().length
    const target = edge === 'top'
      ? 0
      : total - 1
    const name = this.moveTo(from, target)
    this.speak(this.$translate.instant('status.reorder.moved_to_edge', {
      name,
      edge: this.$translate.instant(edge === 'top'
        ? 'status.reorder.edge_top'
        : 'status.reorder.edge_bottom'),
      position: target + 1,
      total,
    }))
    this.focusItem(selected!)
  }

  private moveTo(from: number, target: number): string {
    const list = [
      ...this.widgets(),
    ]
    const [item] = list.splice(from, 1)
    list.splice(target, 0, item)
    this.widgets.set(list)
    return item.name
  }

  private focusItem(component: string): void {
    // Wait a tick so the list has re-rendered in its new order
    setTimeout(() => document.getElementById(`reorder-item-${component}`)?.focus(), 0)
  }

  private speak(message: string): void {
    // A live region does not repeat an unchanged message, so add a different
    // number of zero-width spaces each time
    this.actionTick = (this.actionTick + 1) % 10
    this.liveMessage.set(`${message}${'​'.repeat(this.actionTick)}`)
  }
}
