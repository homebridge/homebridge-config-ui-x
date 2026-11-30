import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  createEnvironmentInjector,
  DestroyRef,
  ElementRef,
  EnvironmentInjector,
  inject,
  input,
  OnInit,
  signal,
} from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'
import { filter } from 'rxjs'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { AccessoriesService } from '@/app/core/accessories/accessories.service'
import { ACCESSORY_MANAGE_MODAL_DATA } from '@/app/core/accessories/types/base-manage.component'
import { CAMERA_LIVE_VIEW_DATA, CameraLiveViewComponent } from '@/app/core/accessories/types/hap/camera/camera-live-view.component'
import { cameraPart } from '@/app/core/accessories/types/hap/camera/camera-parts'
import { CameraManageComponent } from '@/app/core/accessories/types/hap/camera/camera.manage.component'
import { ApiService } from '@/app/core/communication/api.service'
import { LongClickDirective } from '@/app/core/directives/long-click.directive'
import { SettingsService } from '@/app/core/ui/settings.service'

/** How often a visible tile asks for a new snapshot */
const SNAPSHOT_REFRESH_MS = 15_000
/** The longest a tile waits between snapshots when the machine is slow, failing or busy */
const SNAPSHOT_MAX_REFRESH_MS = 120_000
/** A snapshot slower than this backs the tile off */
const SNAPSHOT_SLOW_MS = 3_000
/** How long to wait after a busy (503) reply when the server gives no Retry-After */
const SNAPSHOT_BUSY_FALLBACK_MS = 60_000
/** How long to wait before asking again when the camera has no snapshot (204); the error back-off is not changed */
const SNAPSHOT_NONE_MS = 300_000

/**
 * A camera or video doorbell, shown as one tile. It is built on the camera's video stream
 * service, with the camera's other parts folded in by AccessoriesService.attachPartsToCamera().
 *
 * A live snapshot is shown as the tile's background. It is refreshed only while the tile is
 * on screen and the page is visible; until one arrives, or if one fails, the icon stays.
 */
@Component({
  selector: 'app-camera',
  imports: [
    LongClickDirective,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './camera.component.html',
  styleUrl: './camera.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraComponent implements OnInit, AfterViewInit {
  private $accessories = inject(AccessoriesService)
  private $api = inject(ApiService)
  private $destroyRef = inject(DestroyRef)
  private $element = inject<ElementRef<HTMLElement>>(ElementRef)
  private injector = inject(EnvironmentInjector)
  private $modal = inject(NgbModal)
  private $settings = inject(SettingsService)

  /** The latest snapshot as an object URL, or null while there is none */
  public readonly snapshotUrl = signal<string | null>(null)
  private onScreen = true
  private refreshTimer?: ReturnType<typeof setTimeout>
  private refreshing = false
  private running = false
  private refreshDelay = SNAPSHOT_REFRESH_MS
  private destroyed = false
  private observer?: IntersectionObserver

  public readonly service = input.required<ServiceTypeX>()
  public readonly readyForControl = input<boolean>(false)

  /** HomeKit requires a video doorbell to have a Doorbell service; a plain camera has none */
  public readonly isDoorbell = computed(() => !!cameraPart(this.service(), 'Doorbell'))

  public readonly motionSensor = computed(() => cameraPart(this.service(), 'MotionSensor'))

  public readonly motionDetected = computed(() => !!this.motionSensor()?.values?.MotionDetected)

  public ngOnInit(): void {
    const onVisibilityChange = () => this.updateRefresh()
    document.addEventListener('visibilitychange', onVisibilityChange)

    // Turning the option off or on in Settings takes effect on a tile already on screen
    this.$settings.envChanged
      .pipe(filter(key => key === 'accessoryCameras'), takeUntilDestroyed(this.$destroyRef))
      .subscribe(() => this.onCameraViewsChanged())

    this.$destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      this.stopRefresh()
      this.destroyed = true
      this.observer?.disconnect()
      this.replaceSnapshot(null)
    })
  }

  public ngAfterViewInit(): void {
    if (typeof IntersectionObserver === 'undefined') {
      this.updateRefresh()
      return
    }

    this.observer = new IntersectionObserver((entries) => {
      this.onScreen = entries.some(entry => entry.isIntersecting)
      this.updateRefresh()
    })
    this.observer.observe(this.$element.nativeElement)
  }

  /**
   * Snapshots and the live view are both turned off by the Settings option. It is read live,
   * so a tile that is built after the option changes follows it.
   */
  private get cameraViewsEnabled(): boolean {
    return this.$settings.env?.accessoryCameras !== false
  }

  /** Turned off: drop the snapshot and stop. Turned on: the tile starts again if it is on screen */
  private onCameraViewsChanged(): void {
    if (!this.cameraViewsEnabled) {
      this.replaceSnapshot(null)
    }
    this.updateRefresh()
  }

  /** Refresh while the tile is on screen and the page is visible, and stop otherwise */
  private updateRefresh(): void {
    const shouldRun = this.cameraViewsEnabled && this.onScreen && document.visibilityState !== 'hidden'
    if (!shouldRun) {
      this.stopRefresh()
      return
    }
    if (!this.running) {
      this.running = true
      void this.refreshSnapshot()
    }
  }

  private stopRefresh(): void {
    this.running = false
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
  }

  /** The next snapshot, after the current back-off delay */
  private scheduleRefresh(delay: number): void {
    if (!this.running || this.destroyed) {
      return
    }
    clearTimeout(this.refreshTimer)
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      void this.refreshSnapshot()
    }, delay)
  }

  /**
   * Ask for a snapshot. A good image is shown; on failure the last one stays. A slow or failed fetch doubles the
   * wait before the next, up to two minutes; a fast success resets it to 15 seconds. A busy reply (503) waits for
   * the server's Retry-After.
   */
  private async refreshSnapshot(): Promise<void> {
    if (this.refreshing) {
      return
    }
    this.refreshing = true
    const started = Date.now()
    let delay = this.refreshDelay
    try {
      const blob = await this.$api.get<Blob>(`/accessories/${encodeURIComponent(this.service().uniqueId ?? '')}/snapshot`, { responseType: 'blob' })
      // Settings may have turned the views off while this was on its way
      if (this.destroyed || !this.cameraViewsEnabled) {
        return
      }
      if (!blob || blob.size === 0) {
        // 204: the camera has no snapshot. Keep the icon and ask again later, without touching the back-off
        delay = SNAPSHOT_NONE_MS
        return
      }
      this.replaceSnapshot(URL.createObjectURL(blob))
      this.refreshDelay = Date.now() - started > SNAPSHOT_SLOW_MS
        ? Math.min(this.refreshDelay * 2, SNAPSHOT_MAX_REFRESH_MS)
        : SNAPSHOT_REFRESH_MS
      delay = this.refreshDelay
    } catch (error) {
      // Keep the last snapshot, or the icon if there has never been one
      const busy = (error as { status?: number })?.status === 503
      if (busy) {
        const retryAfter = Number((error as { headers?: { get?: (name: string) => string | null } })?.headers?.get?.('Retry-After'))
        delay = retryAfter > 0
          ? retryAfter * 1000
          : SNAPSHOT_BUSY_FALLBACK_MS
      } else {
        this.refreshDelay = Math.min(this.refreshDelay * 2, SNAPSHOT_MAX_REFRESH_MS)
        delay = this.refreshDelay
      }
    } finally {
      this.refreshing = false
      this.scheduleRefresh(delay)
    }
  }

  /** Show a new snapshot, and release the one it replaces */
  private replaceSnapshot(url: string | null): void {
    const previous = this.snapshotUrl()
    if (previous) {
      URL.revokeObjectURL(previous)
    }
    this.snapshotUrl.set(url)
  }

  /** A tap opens the live view, or the accessory's info when the option is off */
  public onClick() {
    if (!this.cameraViewsEnabled) {
      void this.$accessories.showAccessoryInformation(this.service())
      return
    }

    // Live view uses its own stream, so it does not wait for characteristic control to be ready
    const modalInjector = createEnvironmentInjector(
      [
        {
          provide: CAMERA_LIVE_VIEW_DATA,
          useValue: {
            uniqueId: this.service().uniqueId ?? '',
            name: (this.service().customName || this.service().serviceName || '').trim(),
          },
        },
      ],
      this.injector,
    )

    this.$modal.open(CameraLiveViewComponent, {
      size: 'xl',
      centered: true,
      backdrop: 'static',
      injector: modalInjector,
    })
  }

  /** A long press opens the camera's manage window: its motion sensor, microphone and speaker */
  public openManage() {
    if (!this.readyForControl()) {
      return
    }

    const modalInjector = createEnvironmentInjector(
      [
        {
          provide: ACCESSORY_MANAGE_MODAL_DATA,
          useValue: {
            service: this.service(),
            $accessories: this.$accessories,
          },
        },
      ],
      this.injector,
    )

    this.$modal.open(CameraManageComponent, {
      size: 'md',
      backdrop: 'static',
      injector: modalInjector,
    })
  }
}
