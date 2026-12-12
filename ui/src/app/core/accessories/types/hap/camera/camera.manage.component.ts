import type { ServiceType } from '@homebridge/hap-client'

import { ChangeDetectionStrategy, Component, inject } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { CameraLiveViewComponent } from '@/app/core/accessories/types/hap/camera/camera-live-view.component'
import { cameraPart } from '@/app/core/accessories/types/hap/camera/camera-parts'
import { SettingsService } from '@/app/core/ui/settings.service'

/**
 * The control window of a camera tile, opened by a tap or a long press like the other tiles'
 * windows: the live video (unless camera views are turned off in Settings), the camera's
 * motion sensor, and its microphone and speaker, which can be muted here as in the Home app.
 */
@Component({
  selector: 'app-camera-manage',
  imports: [
    CameraLiveViewComponent,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './camera.manage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraManageComponent extends BaseManageComponent {
  private $settings = inject(SettingsService)

  /** Snapshots and the live view are both turned off by the Settings option */
  public readonly liveView = this.$settings.env?.accessoryCameras !== false

  public motionSensor?: ServiceType
  public microphone?: ServiceType
  public speaker?: ServiceType
  public isDoorbell = false

  protected setupComponent() {
    this.loadParts()
  }

  protected handleAccessoryUpdate() {
    // The parts are new objects after each update, linked to the new camera service
    this.loadParts()
  }

  public setMute(part: ServiceType, value: boolean, event: MouseEvent) {
    void part.getCharacteristic?.('Mute')?.setValue?.(value)

    this.blurTarget(event)
  }

  private loadParts() {
    this.motionSensor = cameraPart(this.service, 'MotionSensor')
    this.microphone = cameraPart(this.service, 'Microphone')
    this.speaker = cameraPart(this.service, 'Speaker')
    this.isDoorbell = !!cameraPart(this.service, 'Doorbell')
  }
}
