import { ChangeDetectionStrategy, Component, ElementRef, inject, OnInit } from '@angular/core'
import { AbstractControl, FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'

import { MIN_NEW_PASSWORD_LENGTH } from '@/app/core/auth/password-rules'
import { ApiService } from '@/app/core/communication/api.service'
import { fieldErrorText, FieldErrorTexts, showFieldErrors } from '@/app/core/components/field-error/field-error'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { RequiredIndicatorComponent } from '@/app/core/components/required-indicator/required-indicator.component'
import { ADD_USER_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { User } from '@/app/modules/users/users.interface'

@Component({
  selector: 'app-users-add',
  imports: [
    FormsModule,
    ReactiveFormsModule,
    TranslatePipe,
    RequiredIndicatorComponent,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './users-add.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsersAddComponent implements OnInit {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $element = inject<ElementRef<HTMLElement>>(ElementRef)
  private $errors = inject(HttpErrorService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private modalData = inject(ADD_USER_MODAL_DATA)

  // Public properties (from injected data)
  public existingUsers: User[] = this.modalData.existingUsers

  // Other properties
  public readonly minPasswordLength = MIN_NEW_PASSWORD_LENGTH

  // The text under a field that is not valid
  protected readonly errorText = fieldErrorText
  protected readonly usernameTexts: FieldErrorTexts = { duplicateUsername: 'users.username_in_use' }
  protected readonly passwordTexts: FieldErrorTexts = { '*': 'users.password_min_length' }
  protected readonly passwordConfirmTexts: FieldErrorTexts = { matchPassword: 'users.password_mismatch' }
  public form = new FormGroup({
    username: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.minLength(MIN_NEW_PASSWORD_LENGTH),
      ],
    }),
    passwordConfirm: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    admin: new FormControl(true, { nonNullable: true }),
    sessionNeverExpires: new FormControl(false, { nonNullable: true }),
  }, this.matchPassword)

  public ngOnInit(): void {
    // Add custom validator for duplicate username
    this.form.controls.username.addValidators(this.duplicateUsernameValidator.bind(this))
    this.form.controls.username.updateValueAndValidity()
  }

  public async onSubmit({ value }: { value: Partial<User> }): Promise<void> {
    // The Save button is always on, so that a press can show what is wrong
    if (!showFieldErrors(this.form, this.$element.nativeElement)) {
      return
    }

    try {
      await this.$api.post('/users', value)
      this.$activeModal.close()
    } catch (error: any) {
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
    }
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  private duplicateUsernameValidator(control: AbstractControl): { [key: string]: boolean } | null {
    if (!control.value) {
      return null
    }

    const trimmedUsername = control.value.trim().toLowerCase()
    if (!trimmedUsername) {
      return null
    }

    // Case-insensitive — matches the backend which collides on lower-cased
    // usernames (auth.service.ts addUser). A case-sensitive check would let
    // "admin" through when "Admin" already exists, and the form would only
    // surface the collision as a 409 toast after submit.
    const isDuplicate = this.existingUsers.some(
      user => user.username?.toLowerCase() === trimmedUsername,
    )

    return isDuplicate
      ? { duplicateUsername: true }
      : null
  }

  private matchPassword(AC: AbstractControl): { [key: string]: boolean } | null {
    const passwordConfirmCtrl = AC.get('passwordConfirm')
    const password = AC.get('password')?.value
    const passwordConfirm = passwordConfirmCtrl?.value
    const otherErrors = {
      ...(passwordConfirmCtrl?.errors ?? {}),
    }
    delete otherErrors.matchPassword
    if (password !== passwordConfirm) {
      passwordConfirmCtrl?.setErrors({ ...otherErrors, matchPassword: true })
      return { matchPassword: true }
    }
    passwordConfirmCtrl?.setErrors(Object.keys(otherErrors).length
      ? otherErrors
      : null)
    return null
  }
}
