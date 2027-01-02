import { NgOptimizedImage } from '@angular/common'
import { afterNextRender, AfterViewInit, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, Injector, OnInit, signal, viewChild } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { AbstractControl, FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms'
import { Router } from '@angular/router'
import { TranslatePipe } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { debounceTime, map, startWith } from 'rxjs/operators'

import { AuthService } from '@/app/core/auth/auth.service'
import { fieldErrorText } from '@/app/core/components/field-error/field-error'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { SettingsService } from '@/app/core/ui/settings.service'
import { environment } from '@/environments/environment'

@Component({
  selector: 'app-login',
  imports: [
    FormsModule,
    ReactiveFormsModule,
    TranslatePipe,
    NgOptimizedImage,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent implements OnInit, AfterViewInit {
  private destroyRef = inject(DestroyRef)
  private injector = inject(Injector)
  private $auth = inject(AuthService)
  private $router = inject(Router)
  private $settings = inject(SettingsService)
  private targetRoute!: string
  private validNonAdminRoutes = [
    '/accessories',
    '/plugins',
    '/logs',
    '/support',
  ]

  readonly passwordInput = viewChild<ElementRef>('password')
  readonly usernameInput = viewChild<ElementRef>('username')
  readonly otpInput = viewChild<ElementRef>('otp')

  public readonly backgroundStyle = signal<string>('')
  public readonly invalidCredentials = signal(false)
  // A failure that is not a wrong username or password: the lockout (429), or the server could not be reached
  public readonly loginError = signal<'locked' | 'unreachable' | 'error' | null>(null)
  public readonly invalid2faCode = signal(false)
  public readonly twoFactorCodeRequired = signal(false)
  public readonly inProgress = signal(false)

  // Initialize form as property with all controls (including OTP for 2FA)
  // OTP validators are added dynamically when 2FA is required
  public form = new FormGroup({
    username: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    otp: new FormControl('', { nonNullable: true }),
  })

  // Create signal for form validity state
  public readonly formInvalid = toSignal(
    this.form.statusChanges.pipe(
      startWith(this.form.status),
      map(() => this.form.invalid),
    ),
    { initialValue: this.form.invalid },
  )

  /**
   * The text to show under a field. This form colours a field as soon as the user types in it, so the text
   * comes up then too.
   * @param control - the field
   */
  protected errorText(control: AbstractControl): string | null {
    return fieldErrorText(control, {}, 'dirty')
  }

  public ngOnInit() {
    this.form.valueChanges
      .pipe(
        debounceTime(500),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        const passwordInputValue = this.passwordInput()?.nativeElement.value
        if (passwordInputValue && passwordInputValue !== this.form.controls.password.value) {
          this.form.controls.password.setValue(passwordInputValue)
        }
      })

    // Read + remove atomically so a failed/abandoned login doesn't leave a
    // stale target_route in session storage for the next attempt
    this.targetRoute = window.sessionStorage.getItem('target_route') || '/'
    window.sessionStorage.removeItem('target_route')
    void this.setBackground()
  }

  public ngAfterViewInit() {
    // Skip programmatic focus on touch devices: iOS Safari (and Android Chrome)
    // won't open the keyboard without a user gesture, so focusing here would
    // just show a focus ring without a keyboard — confusing UX.
    const isTouchDevice = window.matchMedia('(hover: none) and (pointer: coarse)').matches
    if (!isTouchDevice) {
      this.usernameInput()?.nativeElement.focus()
    }
  }

  public async onSubmit() {
    this.invalidCredentials.set(false)
    this.loginError.set(null)
    this.invalid2faCode.set(false)
    this.inProgress.set(true)
    document.getElementById('submit-button')?.blur()

    // Grab the values from the native element as they may be "populated" via autofill.
    const passwordInputValue = this.passwordInput()?.nativeElement.value
    if (passwordInputValue && passwordInputValue !== this.form.controls.password.value) {
      this.form.controls.password.setValue(passwordInputValue)
    }

    const usernameInputValue = this.usernameInput()?.nativeElement.value
    if (usernameInputValue && usernameInputValue !== this.form.controls.username.value) {
      this.form.controls.username.setValue(usernameInputValue)
    }

    if (this.twoFactorCodeRequired()) {
      const otpInputValue = this.otpInput()?.nativeElement.value
      if (otpInputValue && otpInputValue !== this.form.controls.otp.value) {
        this.form.controls.otp.setValue(otpInputValue)
      }
    }

    try {
      await this.$auth.login(this.form.getRawValue())

      if (!this.$auth.user.admin && !this.validNonAdminRoutes.includes(this.targetRoute)) {
        this.targetRoute = '/'
      }
      void this.$router.navigateByUrl(this.targetRoute)
    } catch (error: any) {
      if (error.status === 412) {
        // Enable 2FA: add validators to the OTP control
        const otpControl = this.form.controls.otp

        if (!this.twoFactorCodeRequired()) {
          // First time enabling 2FA - set validators
          otpControl.setValidators([
            Validators.required,
            Validators.minLength(6),
            Validators.maxLength(6),
          ])
          otpControl.updateValueAndValidity()
        } else {
          // 2FA already enabled but code was invalid
          otpControl.setErrors({ invalidCode: true })
          this.invalid2faCode.set(true)
        }

        this.twoFactorCodeRequired.set(true)
        // The code field only exists once the template re-renders, and the callback is dropped if the page is destroyed first
        afterNextRender(() => this.otpInput()?.nativeElement.focus(), { injector: this.injector })
      } else if (error.status === 429) {
        // Locked out after too many failed attempts: "wrong password" would have the user keep trying
        this.loginError.set('locked')
      } else if (!error.status || [502, 503, 504].includes(error.status)) {
        // No answer, or a proxy in front of the UI could not reach it
        this.loginError.set('unreachable')
      } else if (error.status >= 500) {
        // The UI answered, with an error of its own: it is running, so "can't reach it" would mislead
        this.loginError.set('error')
      } else {
        this.invalidCredentials.set(true)
      }
    }
    this.inProgress.set(false)
  }

  private async setBackground() {
    if (!this.$settings.settingsLoaded) {
      await firstValueFrom(this.$settings.onSettingsLoaded)
    }

    if (this.$settings.env.customWallpaperHash) {
      const backgroundImageUrl = `${environment.api.base}/auth/wallpaper/${this.$settings.env.customWallpaperHash}`
      this.backgroundStyle.set(`url('${backgroundImageUrl}') center/cover`)
    }
  }
}
