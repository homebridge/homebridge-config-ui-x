import { afterNextRender, DOCUMENT, inject, Injectable, Injector } from '@angular/core'
import { NgbModal, NgbModalOptions, NgbModalRef } from '@ng-bootstrap/ng-bootstrap/modal'

let nextTitleId = 0

/**
 * The modal service of the app: ng-bootstrap's, which also names each dialog after its title.
 *
 * A dialog needs a name, or a screen reader only says "dialog" when one opens. ng-bootstrap sets the name from the
 * `ariaLabelledBy` option, the id of the title element, which every caller and every template would have to pass
 * and set by hand. Every modal of the app has a `.modal-title`, so this does it in one place: the dialog gets a new
 * id as its `aria-labelledby` from the start, and the title is given that id as soon as it is on the page.
 *
 * It takes the place of `NgbModal` in the app (see provideUiLibraries), so code keeps injecting `NgbModal`.
 */
@Injectable({
  providedIn: 'root',
})
export class LabelledModalService extends NgbModal {
  private readonly injector = inject(Injector)
  private readonly document = inject(DOCUMENT)

  public override open(content: any, options: NgbModalOptions = {}): NgbModalRef {
    if (options.ariaLabelledBy) {
      return super.open(content, options)
    }

    const titleId = `modal-title-${nextTitleId++}`
    const ref = super.open(content, { ...options, ariaLabelledBy: titleId })
    afterNextRender(() => this.nameAfterTitle(ref, titleId), { injector: this.injector })
    return ref
  }

  private nameAfterTitle(ref: NgbModalRef, titleId: string): void {
    const dialog = this.document.querySelector(`ngb-modal-window[aria-labelledby="${titleId}"]`)
    if (!dialog) {
      // Closed again already
      return
    }

    const useTitle = (): boolean => {
      const title = dialog.querySelector('.modal-title')
      if (!title) {
        return false
      }
      if (title.id) {
        // The template gave its title an id of its own
        dialog.setAttribute('aria-labelledby', title.id)
      } else {
        title.id = titleId
      }
      return true
    }

    if (useTitle()) {
      return
    }

    // The title is not on the page yet (a modal that loads its data first): wait for it
    const observer = new MutationObserver(() => {
      if (useTitle()) {
        observer.disconnect()
      }
    })
    observer.observe(dialog, { childList: true, subtree: true })
    ref.hidden.subscribe(() => observer.disconnect())
  }
}
