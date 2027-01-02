import { ChangeDetectionStrategy, Component, ElementRef, inject, OnInit, signal } from '@angular/core'
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms'
import { NgbAlert } from '@ng-bootstrap/ng-bootstrap/alert'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import dayjs from 'dayjs'
import { ToastrService } from 'ngx-toastr'

import { ApiService } from '@/app/core/communication/api.service'
import { fieldErrorText, FieldErrorTexts, showFieldErrors } from '@/app/core/components/field-error/field-error'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { QrcodeComponent } from '@/app/core/components/qrcode/qrcode.component'
import { RequiredIndicatorComponent } from '@/app/core/components/required-indicator/required-indicator.component'
import { USER_MODAL_DATA } from '@/app/core/modal-data-tokens'

/** How long a code of an authenticator app is */
const CODE_LENGTH = 6

@Component({
  selector: 'app-users-2fa-enable',
  imports: [
    NgbAlert,
    QrcodeComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslatePipe,
    RequiredIndicatorComponent,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './users-2fa-enable.component.html',
  styleUrl: './users-2fa-enable.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Users2faEnableComponent implements OnInit {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $element = inject<ElementRef<HTMLElement>>(ElementRef)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private modalData = inject(USER_MODAL_DATA)

  // Public properties (from injected data)
  public user = this.modalData.user

  // Signals
  public readonly timeDiffError = signal<number | null>(null)
  public readonly otpString = signal<string | undefined>(undefined)
  public readonly otpSecret = signal<string | undefined>(undefined)
  public readonly secretCopied = signal(false)

  // Other properties
  private copyTimeout: ReturnType<typeof setTimeout> | null = null
  public formGroup = new FormGroup({
    code: new FormControl('', [
      Validators.required,
      Validators.minLength(CODE_LENGTH),
      Validators.maxLength(CODE_LENGTH),
    ]),
  })

  // The text under the code field when it is not valid
  protected readonly codeLength = CODE_LENGTH
  protected readonly errorText = fieldErrorText
  protected readonly codeTexts: FieldErrorTexts = { '*': 'users.setup_2fa_code_length' }

  public ngOnInit(): void {
    void this.initialize()
  }

  private async initialize(): Promise<void> {
    try {
      const data = await this.$api.post('/users/otp/setup', {})
      this.checkTimeDiff(data.timestamp)
      if (!this.timeDiffError()) {
        this.otpString.set(data.otpauth)
        this.otpSecret.set((new URL(data.otpauth)).searchParams.get('secret') || '')
      }
    } catch (error) {
      this.$activeModal.dismiss()
      console.error(error)
      this.$toastr.error(this.$translate.instant('users.setup_2fa_enable_error'), this.$translate.instant('toast.title_error'))
    }
  }

  public async enable2fa(): Promise<void> {
    // The Continue button is always on, so that a press can show what is wrong
    if (!showFieldErrors(this.formGroup, this.$element.nativeElement)) {
      return
    }

    try {
      await this.$api.post('/users/otp/activate', this.formGroup.value)
      this.$activeModal.close()
    } catch (error) {
      console.error(error)
      this.$toastr.error(this.$translate.instant('users.setup_2fa_activate_error'), this.$translate.instant('toast.title_error'))
    }
  }

  public async copySecretToClipboard(): Promise<void> {
    const secret = this.otpSecret()
    if (!secret) {
      return
    }
    await navigator.clipboard.writeText(secret)
    this.secretCopied.set(true)

    if (this.copyTimeout) {
      clearTimeout(this.copyTimeout)
    }

    this.copyTimeout = setTimeout(() => {
      this.secretCopied.set(false)
    }, 3000)
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  private checkTimeDiff(timestamp: string): void {
    const diffMs = dayjs(timestamp).diff(new Date(), 'millisecond')
    if (diffMs < -5000 || diffMs > 5000) {
      this.timeDiffError.set(diffMs)
    } else {
      this.timeDiffError.set(null)
    }
  }
}
