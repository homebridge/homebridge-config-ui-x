import type { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import type { AccessoriesService } from '@/app/core/accessories/accessories.service'

import { NO_ERRORS_SCHEMA } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NouisliderComponent } from 'ng2-nouislider'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ACCESSORY_MANAGE_MODAL_DATA } from '@/app/core/accessories/types/base-manage.component'
import { WindowCoveringManageComponent } from '@/app/core/accessories/types/hap/window-covering/window-covering.manage.component'
import { activeModalStub, characteristic, hapService, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The position slider of the HAP window covering modal, with the real slider.
 *
 * ⚠️ **Only the user may send a position.** A blind can report where it is as
 * its target while it moves. The slider shows that report, and the model change
 * it causes used to be sent back as a new command, so one click moved the blind
 * a few percent and then it stopped. A report that came in before the 500ms
 * debounce ended also replaced the position the user had just picked.
 */
describe('the HAP window covering position slider', () => {
  let accessoryData: Subject<unknown>
  let fixture: ComponentFixture<WindowCoveringManageComponent>

  /** A blind, half open. */
  function blind(target = 50, current = 50) {
    return hapService({
      type: 'WindowCovering',
      uniqueId: 'covering',
      characteristics: [
        characteristic('CurrentPosition', current, { minValue: 0, maxValue: 100, minStep: 1 }),
        characteristic('TargetPosition', target, { minValue: 0, maxValue: 100, minStep: 1 }),
        characteristic('PositionState', 2),
      ],
    })
  }

  /**
   * Open the modal with its real slider. The schema is only there for the title,
   * which binds `innerText`, a property jsdom does not have.
   * @param service - the blind it is opened for
   */
  async function open(service: ServiceTypeX) {
    accessoryData = new Subject()

    TestBed.configureTestingModule({
      imports: [WindowCoveringManageComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({
          toastr: toastrStub(),
        }),
        {
          provide: NgbActiveModal,
          useValue: activeModalStub(),
        },
        {
          provide: ACCESSORY_MANAGE_MODAL_DATA,
          useValue: {
            service,
            $accessories: {
              accessoryData,
              accessories: {
                services: [service],
              },
            } as unknown as AccessoriesService,
          },
        },
      ],
    })
    TestBed.overrideComponent(WindowCoveringManageComponent, {
      add: {
        schemas: [NO_ERRORS_SCHEMA],
      },
    })

    fixture = TestBed.createComponent(WindowCoveringManageComponent)
    fixture.detectChanges()
    // The slider is built when it gets its first value, one step after the first render
    await vi.advanceTimersByTimeAsync(0)
  }

  /**
   * The accessory reports a new target position.
   * @param service - the blind in the modal
   * @param target - the target it now reports
   */
  async function report(service: ServiceTypeX, target: number) {
    const updated = blind(target)
    // The write spy stays the same one, so a write after the report is still counted
    updated.getCharacteristic!('TargetPosition')!.setValue = service.getCharacteristic!('TargetPosition')!.setValue
    ;(fixture.componentInstance.$accessories.accessories.services as ServiceTypeX[])[0] = updated
    accessoryData.next([updated])
    fixture.detectChanges()
    // The slider takes a new value in a timeout of its own
    await vi.advanceTimersByTimeAsync(1)
  }

  /** The first slider in the modal: the target position. */
  function slider() {
    return fixture.debugElement.query(By.directive(NouisliderComponent))
  }

  /** The handle of that slider. */
  function handle(): HTMLElement {
    return fixture.nativeElement.querySelector('.noUi-handle')
  }

  /** The position writes so far. */
  function writes(service: ServiceTypeX) {
    return vi.mocked(service.getCharacteristic!('TargetPosition')!.setValue!).mock.calls.map(call => call[0])
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows a position the accessory reports, and does not send it back', async () => {
    const service = blind()
    await open(service)

    await report(service, 46)
    await vi.advanceTimersByTimeAsync(500)

    expect(fixture.componentInstance.targetPosition.value).toBe(46)
    expect(slider().componentInstance.slider.get(true)).toBe(46)
    expect(writes(service)).toEqual([])
  })

  it('sends the position the user picked, when a report comes in before the write', async () => {
    const service = blind()
    await open(service)

    handle().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await report(service, 46)
    await vi.advanceTimersByTimeAsync(500)

    expect(fixture.componentInstance.targetPosition.value).toBe(46)
    expect(writes(service)).toEqual([49])
  })

  it('sends a position picked with the keyboard', async () => {
    const service = blind()
    await open(service)

    handle().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await vi.advanceTimersByTimeAsync(500)

    expect(fixture.componentInstance.targetPosition.value).toBe(49)
    expect(writes(service)).toEqual([49])
  })

  it('sends nothing when the user only takes hold of the handle', async () => {
    const service = blind()
    await open(service)
    await report(service, 46)

    // Press and let go, with no move in between: the blind keeps the target it reported
    handle().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1 }))
    document.documentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(500)

    expect(writes(service)).toEqual([])
  })
})
