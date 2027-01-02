import { ApplicationRef, Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LabelledModalService } from '@/app/core/ui/labelled-modal.service'

@Component({
  selector: 'app-test-plain-modal',
  template: `<div class="modal-header"><h5 class="modal-title">Restart Homebridge</h5></div>
<div class="modal-body">Body</div>
`,
})
class PlainModalComponent {}

@Component({
  selector: 'app-test-own-id-modal',
  template: `<div class="modal-header"><h5 class="modal-title" id="my-own-title">Accessory</h5></div>
`,
})
class OwnIdModalComponent {}

@Component({
  selector: 'app-test-late-title-modal',
  template: `@if (loaded()) {
  <div class="modal-header"><h5 class="modal-title">Loaded later</h5></div>
}
`,
})
class LateTitleModalComponent {
  public readonly loaded = signal(false)
}

describe('LabelledModalService', () => {
  let modal: NgbModal

  /** Let the modal render, and the watcher of a late title run */
  async function settle(): Promise<void> {
    TestBed.inject(ApplicationRef).tick()
    await new Promise(resolve => setTimeout(resolve))
  }

  const dialogs = () => Array.from(document.querySelectorAll('ngb-modal-window'))

  /** The text that the dialog is named after: what a screen reader says when it opens */
  const nameOf = (dialog: Element) => document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent?.trim()

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: NgbModal,
          useClass: LabelledModalService,
        },
      ],
    })
    modal = TestBed.inject(NgbModal)
  })

  afterEach(async () => {
    modal.dismissAll()
    await settle()
  })

  it('names a dialog after its title, with no option from the caller', async () => {
    modal.open(PlainModalComponent, { animation: false })
    await settle()

    expect(dialogs()).toHaveLength(1)
    expect(nameOf(dialogs()[0])).toBe('Restart Homebridge')
  })

  it('names each of two open dialogs after its own title', async () => {
    modal.open(PlainModalComponent, { animation: false })
    modal.open(OwnIdModalComponent, { animation: false })
    await settle()

    expect(dialogs().map(nameOf)).toEqual(['Restart Homebridge', 'Accessory'])
  })

  it('uses the id that a template gave its title', async () => {
    modal.open(OwnIdModalComponent, { animation: false })
    await settle()

    expect(dialogs()[0].getAttribute('aria-labelledby')).toBe('my-own-title')
  })

  it('names a dialog whose title is shown later, once its data has loaded', async () => {
    const ref = modal.open(LateTitleModalComponent, { animation: false })
    await settle()
    expect(nameOf(dialogs()[0])).toBeUndefined()

    ref.componentInstance.loaded.set(true)
    await settle()

    expect(nameOf(dialogs()[0])).toBe('Loaded later')
  })

  it('leaves the name alone when the caller gives one', async () => {
    modal.open(PlainModalComponent, { animation: false, ariaLabelledBy: 'given-by-caller' })
    await settle()

    expect(dialogs()[0].getAttribute('aria-labelledby')).toBe('given-by-caller')
    expect(document.querySelector('.modal-title')!.id).toBe('')
  })
})
