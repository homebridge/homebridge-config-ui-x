import type { AbstractControl } from '@angular/forms'

/**
 * The texts for the errors of one field: the name of an error, as its validator gives it (`minlength`,
 * `duplicateUsername`), to the key of the translation. `*` is the text for every error with no text of its own.
 */
export type FieldErrorTexts = Record<string, string>

/** Shown under a field that must not stay empty, unless the field has a text of its own for that */
export const FIELD_REQUIRED_TEXT = 'form.error.required'

/**
 * When a form starts to show what is wrong with a field:
 * - `touched`: after the user has left the field
 * - `dirty`: as soon as the user has typed in it
 */
export type FieldErrorMoment = 'touched' | 'dirty'

/**
 * The key of the text to show under a field of a reactive form, for `<app-field-error>`.
 * @param control - the field
 * @param texts - the texts for the errors this field can have
 * @param moment - when the form starts to show an error
 * @returns nothing while the field is fine, and nothing before the user has been in the field
 */
export function fieldErrorText(
  control: AbstractControl | null | undefined,
  texts: FieldErrorTexts = {},
  moment: FieldErrorMoment = 'touched',
): string | null {
  if (!control?.invalid || !control[moment]) {
    return null
  }

  const errors = Object.keys(control.errors ?? {})
  // An empty field comes first: its other rules say nothing useful about an empty value
  const error = errors.includes('required')
    ? 'required'
    : errors[0]

  return texts[error]
    ?? texts['*']
    ?? (error === 'required'
      ? FIELD_REQUIRED_TEXT
      : null)
}

/**
 * For the button of a form. A button that is switched off while a field is wrong cannot say why, so the button
 * stays on and the form calls this first. When a field is not valid, every such field shows its text and the
 * cursor goes to the first one.
 * @param form - the form, or one field
 * @param element - the element of the form on the page, to find the first field that is not valid
 * @param moment - when this form starts to show an error
 * @returns whether the form can be sent
 */
export function showFieldErrors(
  form: AbstractControl,
  element?: HTMLElement | null,
  moment: FieldErrorMoment = 'touched',
): boolean {
  if (!form.invalid) {
    return true
  }

  if (moment === 'dirty') {
    form.markAllAsDirty()
  } else {
    form.markAllAsTouched()
  }

  // Angular keeps `ng-invalid` on a field up to date while the user types, so the page already has it here
  element?.querySelector<HTMLElement>('input.ng-invalid, select.ng-invalid, textarea.ng-invalid')?.focus()
  return false
}
