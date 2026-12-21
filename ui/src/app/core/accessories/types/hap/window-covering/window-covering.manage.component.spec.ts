import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { provideTranslateService } from '@ngx-translate/core'
import { NouisliderComponent } from 'ng2-nouislider'
import { ToastrService } from 'ngx-toastr'
import { Subject } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

import { ACCESSORY_MANAGE_MODAL_DATA } from '@/app/core/accessories/types/base-manage.component'
import { WindowCoveringManageComponent } from '@/app/core/accessories/types/hap/window-covering/window-covering.manage.component'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'

describe('HAP window covering position', () => {
  function setup() {
    const setValue = vi.fn()
    const target = { value: 50, minValue: 0, maxValue: 100, minStep: 1, setValue }
    const current = { value: 50 }
    const characteristics = new Map<string, { value: number }>([
      ['TargetPosition', target],
      ['CurrentPosition', current],
    ])
    const service = {
      uniqueId: 'covering',
      values: { CurrentPosition: 50, TargetPosition: 50, PositionState: 2 },
      getCharacteristic: (name: string) => characteristics.get(name),
    }
    const accessoryData = new Subject<void>()
    const $accessories = { accessoryData, accessories: { services: [service] } }

    TestBed.configureTestingModule({
      imports: [WindowCoveringManageComponent],
      providers: [
        provideTranslateService(),
        { provide: NgbActiveModal, useValue: {} },
        { provide: HttpErrorService, useValue: {} },
        { provide: ToastrService, useValue: {} },
        { provide: ACCESSORY_MANAGE_MODAL_DATA, useValue: { service, $accessories } },
      ],
    })
    const fixture = TestBed.createComponent(WindowCoveringManageComponent)
    fixture.detectChanges()
    const slider = fixture.debugElement.query(By.directive(NouisliderComponent))
    return { fixture, slider, setValue, target, accessoryData }
  }

  it('does not send slider model updates back to the accessory', () => {
    const { fixture, slider, setValue } = setup()
    slider.triggerEventHandler('ngModelChange', 46)
    // The base component flushes pending debounced writes when the modal closes.
    fixture.destroy()
    expect(setValue).not.toHaveBeenCalled()
  })

  it('keeps the user selection when a report arrives before the write', () => {
    const { fixture, slider, setValue, target, accessoryData } = setup()
    slider.triggerEventHandler('change', 25)
    target.value = 46
    accessoryData.next()
    expect(fixture.componentInstance.targetPosition.value).toBe(46)
    fixture.destroy()
    expect(setValue).toHaveBeenCalledTimes(1)
    expect(setValue).toHaveBeenCalledWith(25)
  })
})
