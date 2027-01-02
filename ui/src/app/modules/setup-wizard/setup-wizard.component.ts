import { NgOptimizedImage } from '@angular/common'
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, OnInit, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { AbstractControl, FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms'
import { Title } from '@angular/platform-browser'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { firstValueFrom, interval } from 'rxjs'

import { AuthService } from '@/app/core/auth/auth.service'
import { MIN_NEW_PASSWORD_LENGTH } from '@/app/core/auth/password-rules'
import { setStoredToken } from '@/app/core/auth/token-store'
import { ApiService } from '@/app/core/communication/api.service'
import { listenUntilDestroyed } from '@/app/core/communication/socket-listener'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'
import { FieldErrorMoment, fieldErrorText, FieldErrorTexts, showFieldErrors } from '@/app/core/components/field-error/field-error'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { RE_NEWLINE, RE_SPINNER } from '@/app/core/regex.constants'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { toPlainLogText } from '@/app/core/utilities/log-render'
import { environment } from '@/environments/environment'

/** This form colours a field as soon as the user types in it, so its error text comes up then too */
const SHOW_ERRORS: FieldErrorMoment = 'dirty'

@Component({
  selector: 'app-setup-wizard',
  imports: [
    TranslatePipe,
    NgOptimizedImage,
    FormsModule,
    ReactiveFormsModule,
    FieldErrorComponent,
  ],
  templateUrl: './setup-wizard.component.html',
  styleUrl: './setup-wizard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SetupWizardComponent implements OnInit {
  // Injected dependencies
  private $api = inject(ApiService)
  private $auth = inject(AuthService)
  private $element = inject<ElementRef<HTMLElement>>(ElementRef)
  private $errors = inject(HttpErrorService)
  private $settings = inject(SettingsService)
  private $title = inject(Title)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $ws = inject(WsService)
  private destroyRef = inject(DestroyRef)

  // Signals
  /** Plain links, for a full page load: under the web root when the UI has one */
  public readonly homeUrl = `${environment.api.webRoot}/`
  public readonly loginUrl = `${environment.api.webRoot}/login`

  public readonly step = signal<'welcome' | 'create-account' | 'setup-complete' | 'restore-backup' | 'restoring' | 'restarting' | 'restore-complete'>('welcome')
  public readonly backgroundStyle = signal<string | undefined>(undefined)
  public readonly progress = signal(1)
  public readonly restoreInProgress = signal(false)
  public readonly restoreStarted = signal(false)
  public readonly restoreFailed = signal(false)
  public readonly loading = signal(false)
  public readonly selectedFile = signal<File | undefined>(undefined)
  public readonly restoreUploading = signal(false)

  // Other properties
  private io!: IoNamespace
  public readonly minPasswordLength = MIN_NEW_PASSWORD_LENGTH

  // The text under a field that is not valid
  protected readonly passwordTexts: FieldErrorTexts = { '*': 'users.password_min_length' }
  protected readonly passwordConfirmTexts: FieldErrorTexts = { matchPassword: 'users.password_mismatch' }
  public createUserForm = new FormGroup({
    username: new FormControl('', [Validators.required]),
    password: new FormControl('', [
      Validators.required,
      Validators.minLength(MIN_NEW_PASSWORD_LENGTH),
    ]),
    passwordConfirm: new FormControl('', [Validators.required]),
  }, this.matchPassword)

  public ngOnInit(): void {
    this.$title.setTitle(this.$translate.instant('setup_wizard_page_title'))
    void this.setBackground()
  }

  /**
   * The text to show under a field of the account form.
   * @param control - the field
   * @param texts - the texts for the errors this field can have
   */
  protected errorText(control: AbstractControl, texts?: FieldErrorTexts): string | null {
    return fieldErrorText(control, texts, SHOW_ERRORS)
  }

  public onClickGettingStarted(): void {
    this.step.set('create-account')
    this.progress.set(50)
  }

  public onClickRestoreBackup(): void {
    this.step.set('restore-backup')
    this.progress.set(20)
  }

  public onClickCancelRestore(): void {
    this.selectedFile.set(undefined)
    this.step.set('welcome')
    this.progress.set(1)
  }

  public async createFirstUser(): Promise<void> {
    // The Continue button is always on, so that a press can show what is wrong
    if (!showFieldErrors(this.createUserForm, this.$element.nativeElement, SHOW_ERRORS)) {
      return
    }

    this.loading.set(true)
    this.progress.set(75)

    const payload = this.createUserForm.getRawValue() as Record<string, string>
    payload.name = payload.username

    try {
      await this.$api.post('/setup-wizard/create-first-user', payload)
      this.$settings.env.setupWizardComplete = true
      this.progress.set(100)
      this.loading.set(false)
      await this.$auth.login({
        username: payload.username,
        password: payload.password,
      })
      this.step.set('setup-complete')
    } catch (error: any) {
      this.loading.set(false)
      this.progress.set(50)
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
    }
  }

  public handleRestoreFileInput(event: Event): void {
    const files = (event.target as HTMLInputElement).files
    if (files?.length) {
      const file = files[0]
      // Reject up front if the picked archive is larger than the
      // server-side multipart limit — otherwise the user sits through
      // a long upload that the backend tar-extract endpoint will
      // refuse anyway. Matches the size hint that the other restore
      // modals already show next to their file picker.
      if (file.size > globalThis.backup.maxBackupSize) {
        ;(event.target as HTMLInputElement).value = ''
        this.selectedFile.set(undefined)
        this.progress.set(20)
        this.$toastr.error(
          this.$translate.instant('backup.backup_exceeds_max_size', {
            maxBackupSizeText: globalThis.backup.maxBackupSizeText,
            size: `${(file.size / (1024 * 1024)).toFixed(1)}MB`,
          }),
          this.$translate.instant('toast.title_error'),
        )
        return
      }
      this.selectedFile.set(file)
      this.progress.set(40)
    } else {
      this.selectedFile.set(undefined)
      this.progress.set(20)
    }
  }

  public async onRestoreBackupClick(): Promise<void> {
    this.restoreUploading.set(true)
    this.step.set('restoring')
    this.progress.set(60)
    try {
      // Get and set a temporary access token.
      //
      // ⚠️ `setStoredToken` is what makes the rest of this flow work. Both
      // `POST /backup/restore` and `PUT /backup/restart` are behind the auth and
      // admin guards, and the Authorization header comes from the in-memory token
      // store via `tokenGetter`. This used to write the token to localStorage,
      // which is where the JWT interceptor read it from before the token moved
      // in-memory for security — since that move, nothing read it, so every
      // request in the restore went out bare and the upload 401'd.
      const authorization = await this.$api.get('/setup-wizard/get-setup-wizard-token')
      setStoredToken(authorization.access_token)
      this.$auth.token = authorization.access_token
      this.progress.set(65)

      // upload archive
      const formData: FormData = new FormData()
      const selectedFile = this.selectedFile()!
      formData.append('restoreArchive', selectedFile, selectedFile.name)
      await this.$api.post('/backup/restore', formData)
      this.progress.set(70)

      // start restore
      this.io = this.$ws.connectToNamespace('backup')
      const outputBox = document.getElementById('output')!
      let spinnerElement: HTMLDivElement | null = null
      listenUntilDestroyed(this.destroyRef, this.io.socket).on('stdout', (data) => {
        const lines = data.split(RE_NEWLINE)
        lines.forEach((line: string) => {
          if (!line) {
            return
          }
          const cleanLine = toPlainLogText(line).trim()
          if (!cleanLine) {
            return
          }
          const isSpinner = RE_SPINNER.test(cleanLine)
          if (isSpinner) {
            if (!spinnerElement) {
              spinnerElement = document.createElement('div')
              outputBox.appendChild(spinnerElement)
            }
            spinnerElement.textContent = cleanLine
          } else {
            if (spinnerElement) {
              spinnerElement.remove()
              spinnerElement = null
            }
            const lineElement = document.createElement('div')
            lineElement.textContent = cleanLine
            if (line.includes('[0;31m')) {
              lineElement.classList.add('red-text')
            } else if (line.includes('[0;32m')) {
              lineElement.classList.add('green-text')
            } else if (line.includes('[0;33m')) {
              lineElement.classList.add('orange-text')
            } else if (line.includes('[0;36m')) {
              lineElement.classList.add('cyan-text')
            }
            outputBox.appendChild(lineElement)
          }
          outputBox.scrollTop = outputBox.scrollHeight
        })
      })
      this.restoreStarted.set(true)
      this.restoreInProgress.set(true)
      this.progress.set(75)
      await firstValueFrom(this.io.request('do-restore'))
      this.progress.set(80)
      this.restoreInProgress.set(false)
      await this.$api.put('/backup/restart', {})
      this.step.set('restarting')
      this.progress.set(85)

      // Remove tokens: this one is an admin token on a box that has just had a
      // different user database restored onto it
      setStoredToken(null)
      this.$auth.token = null

      // show final message in the terminal box
      const restoreMessage = document.createElement('div')
      restoreMessage.classList.add('orange-text')
      restoreMessage.innerHTML = 'Starting Homebridge, please wait...'
      outputBox.appendChild(restoreMessage)
      outputBox.scrollTop = outputBox.scrollHeight

      // wait at least 15 seconds
      await new Promise(resolve => setTimeout(resolve, 3000))
      this.progress.set(88)
      await new Promise(resolve => setTimeout(resolve, 3000))
      this.progress.set(91)
      await new Promise(resolve => setTimeout(resolve, 3000))
      this.progress.set(94)
      await new Promise(resolve => setTimeout(resolve, 3000))
      this.progress.set(97)
      await new Promise(resolve => setTimeout(resolve, 3000))
      this.progress.set(99)

      const sub = interval(1000)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(async () => {
          try {
            await this.$api.get('/auth/settings')
            sub.unsubscribe()
            this.progress.set(100)
            this.restoreUploading.set(false)
            this.step.set('restore-complete')
          } catch {
            // not up yet
          }
        })
    } catch (error: any) {
      console.error(error)
      this.restoreUploading.set(false)
      this.restoreFailed.set(true)
      this.progress.set(20)
      this.step.set('restore-backup')
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
    } finally {
      if (this.io) {
        this.io.end?.()
      }
    }
  }

  private async setBackground(): Promise<void> {
    if (!this.$settings.settingsLoaded) {
      await firstValueFrom(this.$settings.onSettingsLoaded)
    }

    if (this.$settings.env.customWallpaperHash) {
      const backgroundImageUrl = `${environment.api.base}/auth/wallpaper/${this.$settings.env.customWallpaperHash}`
      this.backgroundStyle.set(`url('${backgroundImageUrl}') center/cover`)
    }
  }

  private matchPassword(AC: AbstractControl) {
    const passwordConfirmCtrl = AC.get('passwordConfirm')!
    const password = AC.get('password')!.value
    const passwordConfirm = passwordConfirmCtrl.value
    // Preserve any other validator errors already on passwordConfirm
    // (e.g. `required`) and only flip our `matchPassword` key on/off.
    const otherErrors = {
      ...(passwordConfirmCtrl.errors ?? {}),
    }
    delete otherErrors.matchPassword
    if (password !== passwordConfirm) {
      passwordConfirmCtrl.setErrors({ ...otherErrors, matchPassword: true })
      return { matchPassword: true }
    }
    passwordConfirmCtrl.setErrors(Object.keys(otherErrors).length
      ? otherErrors
      : null)
    return null
  }
}
