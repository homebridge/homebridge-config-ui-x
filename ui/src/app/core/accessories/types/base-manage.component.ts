import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, InjectionToken, OnInit } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { Subject } from 'rxjs'
import { debounceTime } from 'rxjs/operators'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { AccessoriesService } from '@/app/core/accessories/accessories.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'

/**
 * Injection token for accessory manage modal data
 * Provides type-safe dependency injection for modal components
 */
export interface AccessoryManageModalData {
  service: ServiceTypeX
  $accessories: AccessoriesService
}

export const ACCESSORY_MANAGE_MODAL_DATA = new InjectionToken<AccessoryManageModalData>(
  'AccessoryManageModalData',
)

/**
 * Base class for accessory manage modal components
 * Extracts common functionality for modal management, real-time updates, and debounced inputs
 * Uses modern Angular DI pattern instead of @Input() for modal data
 */
@Component({
  selector: 'app-base-manage',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Every control window inherits this, so the shared styles can find them all
  host: { class: 'accessory-manage' },
})
export abstract class BaseManageComponent implements OnInit {
  protected destroyRef = inject(DestroyRef)
  protected $activeModal = inject(NgbActiveModal)
  protected cdr = inject(ChangeDetectorRef)
  protected $errors = inject(HttpErrorService)
  protected $toastr = inject(ToastrService)
  protected $translate = inject(TranslateService)

  /**
   * Show a translated generic error toast. Child components call this
   * from their cluster-write catch blocks instead of a hardcoded English
   * string like `'Failed to set light brightness'`, so the user sees a
   * consistent translated message in their language and we don't bloat
   * the i18n bundle with one key per operation.
   *
   * The raw error still goes to `console.error` for debugging.
   */
  protected showGenericErrorToast(error?: unknown) {
    if (error !== undefined) {
      console.error(error)
    }
    this.$toastr.error(
      this.$errors.toToastMessage(error),
      this.$translate.instant('toast.title_error'),
    )
  }

  // Inject modal data using modern DI pattern
  private modalData = inject(ACCESSORY_MANAGE_MODAL_DATA)

  // Public properties for component use (accessed by templates)
  public service!: ServiceTypeX
  public $accessories!: AccessoriesService

  public ngOnInit() {
    // Null safety check
    if (!this.modalData.service || !this.modalData.$accessories) {
      console.error('BaseManageComponent: service or $accessories not provided')
      this.$activeModal.dismiss('Missing required data')
      return
    }

    // Store in public properties (same object references)
    this.service = this.modalData.service
    this.$accessories = this.modalData.$accessories

    this.setupComponent()
    this.subscribeToAccessoryUpdates()
  }

  /**
   * Dismiss the modal
   */
  public dismissModal() {
    this.$activeModal.dismiss('Dismiss')
  }

  /**
   * Child classes should implement their initialization logic here
   */
  protected abstract setupComponent(): void

  /**
   * Child classes should implement how they handle real-time accessory updates
   */
  protected abstract handleAccessoryUpdate(): void

  /**
   * Subscribe to real-time accessory data updates
   */
  private subscribeToAccessoryUpdates() {
    if (this.$accessories) {
      this.$accessories.accessoryData.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
        // Update service reference to get latest data (zoneless Angular compatibility)
        const updatedService = this.$accessories.accessories.services.find(s => s.uniqueId === this.service.uniqueId)
        if (updatedService) {
          this.service = updatedService
        }
        this.handleAccessoryUpdate()
        this.cdr.markForCheck()
      })
    }
  }

  /**
   * Helper to create a debounced subscription for value changes
   * @param subject$ - The subject to subscribe to
   * @param callback - The callback to execute after debounce
   * @param debounceMs - Debounce time in milliseconds (default 500)
   */
  protected createDebouncedSubscription<T>(
    subject$: Subject<T>,
    callback: (value: T) => void,
    debounceMs: number = 500,
  ) {
    // takeUntilDestroyed goes first: when the window closes the source completes, and debounceTime then sends the
    // value still waiting at once. The other way round a slider moved just before closing was never sent, though
    // the user saw it move (decided by BP: send it).
    subject$
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(debounceMs))
      .subscribe(callback)
  }

  /**
   * Apply gradient background to nouislider elements
   * Uses requestAnimationFrame instead of setTimeout for better performance
   * @param gradient - The CSS gradient string
   * @param selector - Optional selector for specific sliders (default: all .noUi-target)
   */
  protected applySliderGradient(gradient: string, selector: string = '.noUi-target') {
    requestAnimationFrame(() => {
      const sliderElements = document.querySelectorAll<HTMLElement>(selector)
      sliderElements.forEach((sliderElement) => {
        sliderElement.style.background = gradient
      })
    })
  }

  /**
   * Blur the event target button (common pattern after button clicks)
   */
  protected blurTarget(event: MouseEvent) {
    const target = event.target as HTMLButtonElement
    target.blur()
  }
}
