import type { ServiceTypeX, SliderControlConfig } from '@/app/core/accessories/accessories.interfaces'

import { ChangeDetectionStrategy, Component } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { TranslatePipe } from '@ngx-translate/core'
import { NouisliderComponent } from 'ng2-nouislider'
import { Subject, timer } from 'rxjs'
import { takeUntil } from 'rxjs/operators'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { numberValue } from '@/app/core/accessories/types/hap/hap-values'
import { SliderUserMoveDirective } from '@/app/core/accessories/types/slider-user-move.directive'
import { DurationPipe } from '@/app/core/pipes/duration.pipe'

@Component({
  selector: 'app-lock-mechanism-manage',
  imports: [
    FormsModule,
    NouisliderComponent,
    SliderUserMoveDirective,
    TranslatePipe,
    DurationPipe,
  ],
  standalone: true,
  templateUrl: './lock-mechanism.manage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LockMechanismManageComponent extends BaseManageComponent {
  private cancelLockTimer$ = new Subject<void>()

  public serviceManagement!: ServiceTypeX
  public targetMode: number | undefined
  public targetLockManagementAutoSecurityTimeout!: SliderControlConfig
  public targetLockManagementAutoSecurityTimeoutChanged: Subject<number> = new Subject<number>()

  protected setupComponent() {
    this.targetMode = numberValue(this.service.values, 'LockTargetState')

    if (this.service.linkedServices) {
      this.serviceManagement = Object.values(this.service.linkedServices).find(service => service.type === 'LockManagement') as ServiceTypeX
    }

    if (this.serviceManagement) {
      this.createDebouncedSubscription(
        this.targetLockManagementAutoSecurityTimeoutChanged,
        (timeout) => {
          void this.serviceManagement.getCharacteristic?.('LockManagementAutoSecurityTimeout')?.setValue?.(timeout)
        },
        300,
      )

      this.loadTargetLockManagementAutoSecurityTimeout()
    }
  }

  protected handleAccessoryUpdate() {
    this.targetMode = numberValue(this.service.values, 'LockTargetState')
    if (this.targetLockManagementAutoSecurityTimeout && this.serviceManagement) {
      this.targetLockManagementAutoSecurityTimeout.value = this.serviceManagement.getCharacteristic?.('LockManagementAutoSecurityTimeout')?.value as number
    }
  }

  public setTargetMode(value: number, event: MouseEvent) {
    this.targetMode = value
    void this.service.getCharacteristic?.('LockTargetState')?.setValue?.(this.targetMode)

    // Cancel any existing lock timer
    this.cancelLockTimer$.next()

    // If the target mode is 0 (unlocked), and there is a targetLockManagementAutoSecurityTimeout.value, set a new timeout
    if (this.targetMode === 0 && this.targetLockManagementAutoSecurityTimeout?.value > 0) {
      timer((this.targetLockManagementAutoSecurityTimeout.value + 0.3) * 1000)
        .pipe(
          takeUntil(this.cancelLockTimer$),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe(() => {
          this.targetMode = 1
          this.cdr.markForCheck()
        })
    }

    this.blurTarget(event)
  }

  public onLockManagementAutoSecurityTimeoutStateChange(timeout: number) {
    this.targetLockManagementAutoSecurityTimeoutChanged.next(timeout)
  }

  private loadTargetLockManagementAutoSecurityTimeout() {
    const TargetLockManagementAutoSecurityTimeout = this.serviceManagement.getCharacteristic?.('LockManagementAutoSecurityTimeout')
    if (TargetLockManagementAutoSecurityTimeout) {
      this.targetLockManagementAutoSecurityTimeout = {
        value: (TargetLockManagementAutoSecurityTimeout.value as number) || 0,
        min: TargetLockManagementAutoSecurityTimeout.minValue || 0,
        max: TargetLockManagementAutoSecurityTimeout.maxValue || 3600,
        step: TargetLockManagementAutoSecurityTimeout.minStep || 10,
      }

      this.applySliderGradient('linear-gradient(to right, #ffffff, #ffd966, #ff0000)')
    }
  }
}
