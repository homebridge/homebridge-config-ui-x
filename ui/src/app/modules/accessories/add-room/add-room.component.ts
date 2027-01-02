import { ChangeDetectionStrategy, Component, ElementRef, inject, OnInit } from '@angular/core'
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'

import { fieldErrorText, FieldErrorTexts, showFieldErrors } from '@/app/core/components/field-error/field-error'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { RequiredIndicatorComponent } from '@/app/core/components/required-indicator/required-indicator.component'
import { RE_NOT_BLANK } from '@/app/core/regex.constants'
import { ADD_ROOM_MODAL_DATA } from '@/app/modules/accessories/modal-data-tokens'

@Component({
  selector: 'app-add-room',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
    RequiredIndicatorComponent,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './add-room.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddRoomComponent implements OnInit {
  private $activeModal = inject(NgbActiveModal)
  private $element = inject<ElementRef<HTMLElement>>(ElementRef)
  private data = inject(ADD_ROOM_MODAL_DATA)

  public existingRooms: Array<{ name: string, isDefault?: boolean }> = this.data.existingRooms

  public roomForm = new FormGroup({
    roomName: new FormControl('', [
      Validators.required,
      Validators.pattern(RE_NOT_BLANK),
    ]),
    isDefault: new FormControl(false),
  })

  // The text under the name field when it is not valid: one text says all of its rules
  protected readonly errorText = fieldErrorText
  protected readonly roomNameTexts: FieldErrorTexts = { '*': 'accessories.room_name_invalid' }

  public ngOnInit() {
    // Add custom validator after we have access to existingRooms
    this.roomForm.controls.roomName.addValidators(this.duplicateRoomNameValidator.bind(this))
    this.roomForm.controls.roomName.updateValueAndValidity()

    // If there are no existing rooms (edge case), this must be the default room
    if (this.noExistingRooms) {
      this.roomForm.patchValue({ isDefault: true })
      // Disabled on the control rather than with [disabled] in the template: a
      // reactive control disabled through the DOM attribute stays enabled in the
      // form model, so the two disagree and Angular warns about it
      this.roomForm.controls.isDefault.disable()
    }
  }

  public get noExistingRooms(): boolean {
    return this.existingRooms.length === 0
  }

  private duplicateRoomNameValidator(control: AbstractControl): { [key: string]: boolean } | null {
    if (!control.value) {
      return null
    }

    const trimmedName = control.value.trim()
    if (!trimmedName) {
      return null
    }

    const isDuplicate = this.existingRooms.some(
      room => room.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    )

    return isDuplicate
      ? { duplicateRoom: true }
      : null
  }

  public dismissModal() {
    this.$activeModal.dismiss('Dismiss')
  }

  public closeModal() {
    // The Save button is always on, so that a press can show what is wrong
    if (!showFieldErrors(this.roomForm, this.$element.nativeElement)) {
      return
    }

    // getRawValue() to include disabled controls - isDefault is disabled when this
    // is the first room, and `value` would drop it and submit the room as not default
    const formValue = this.roomForm.getRawValue()

    this.$activeModal.close({
      name: formValue.roomName?.trim() || '',
      isDefault: formValue.isDefault || false,
    })
  }
}
