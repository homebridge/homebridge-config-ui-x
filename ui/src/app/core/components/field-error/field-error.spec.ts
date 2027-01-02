import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { TranslateService } from '@ngx-translate/core'
import { describe, expect, it } from 'vitest'

import { FIELD_REQUIRED_TEXT, fieldErrorText, showFieldErrors } from '@/app/core/components/field-error/field-error'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { provideTestTranslate } from '@/testing/providers'

/**
 * The text under a form field that says what is wrong with it, and the two helpers that every form uses with it.
 */
describe('the error text under a form field', () => {
  @Component({
    selector: 'app-test-field-error-host',
    imports: [FieldErrorComponent],
    template: `<app-field-error id="port-error" [text]="text()" [params]="params()" />
`,
  })
  class HostComponent {
    public readonly text = signal<string | null>(null)
    public readonly params = signal<Record<string, unknown> | undefined>(undefined)
  }

  function create() {
    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      providers: [
        provideTestTranslate(),
      ],
    })
    const fixture = TestBed.createComponent(HostComponent)
    fixture.detectChanges()
    const element = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('#port-error')!
    return { fixture, element }
  }

  describe('the component', () => {
    it('is on the page with no text in it while the field is fine, so a screen reader hears the text come up', () => {
      const { element } = create()

      expect(element.getAttribute('aria-live')).toBe('polite')
      expect(element.textContent.trim()).toBe('')
      expect(element.querySelector('.invalid-feedback')).toBeNull()
    })

    it('shows the text of the key, with the numbers put in', () => {
      const { fixture, element } = create()
      TestBed.inject(TranslateService).setTranslation('en', { 'form.error.port': 'A port from {{min}} to {{max}}' })

      fixture.componentInstance.text.set('form.error.port')
      fixture.componentInstance.params.set({ min: 1025, max: 65533 })
      fixture.detectChanges()

      expect(element.querySelector('.invalid-feedback')?.textContent.trim()).toBe('A port from 1025 to 65533')
    })

    it('takes the text away again when the field is fine', () => {
      const { fixture, element } = create()
      fixture.componentInstance.text.set('form.error.required')
      fixture.detectChanges()
      expect(element.textContent).toContain('form.error.required')

      fixture.componentInstance.text.set(null)
      fixture.detectChanges()

      expect(element.textContent.trim()).toBe('')
    })

    it('does not put the same text on the page again, so it is read once and not at every key', () => {
      const { fixture, element } = create()
      fixture.componentInstance.text.set('form.error.required')
      fixture.detectChanges()
      const shown = element.querySelector('.invalid-feedback')
      const textNode = shown?.firstChild

      // The form works out the text again at every key, and gets the same key
      fixture.componentInstance.text.set('form.error.required')
      fixture.detectChanges()

      expect(element.querySelector('.invalid-feedback')).toBe(shown)
      expect(shown?.firstChild).toBe(textNode)
    })
  })

  describe('picking the text for a field', () => {
    const texts = { minlength: 'users.password_min_length' }

    it('shows nothing before the user has been in the field', () => {
      const control = new FormControl('', Validators.required)

      expect(fieldErrorText(control)).toBeNull()
    })

    it('shows nothing for a field that is fine', () => {
      const control = new FormControl('value', Validators.required)
      control.markAsTouched()

      expect(fieldErrorText(control)).toBeNull()
    })

    it('says to fill in an empty field, once the user has left it', () => {
      const control = new FormControl('', Validators.required)
      control.markAsTouched()

      expect(fieldErrorText(control)).toBe(FIELD_REQUIRED_TEXT)
    })

    it('shows the text of the rule that the value breaks', () => {
      const control = new FormControl('short', [
        Validators.required,
        Validators.minLength(8),
      ])
      control.markAsTouched()

      expect(fieldErrorText(control, texts)).toBe('users.password_min_length')
    })

    it('shows the text for every other rule when the field has one', () => {
      const control = new FormControl('short', Validators.minLength(8))
      control.markAsTouched()

      expect(fieldErrorText(control, { '*': 'accessories.room_name_invalid' })).toBe('accessories.room_name_invalid')
    })

    it('uses the text for every rule also for an empty field', () => {
      const control = new FormControl('', [
        Validators.required,
        Validators.minLength(8),
      ])
      control.markAsTouched()

      expect(fieldErrorText(control, { '*': 'users.password_min_length' })).toBe('users.password_min_length')
    })

    it('shows nothing for a rule that has no text', () => {
      const control = new FormControl('short', Validators.minLength(8))
      control.markAsTouched()

      expect(fieldErrorText(control)).toBeNull()
    })

    it('can wait for typing in place of leaving the field', () => {
      const control = new FormControl('', Validators.required)
      control.markAsTouched()
      expect(fieldErrorText(control, {}, 'dirty')).toBeNull()

      control.markAsDirty()

      expect(fieldErrorText(control, {}, 'dirty')).toBe(FIELD_REQUIRED_TEXT)
    })

    it('shows nothing for a field that is not there', () => {
      expect(fieldErrorText(null)).toBeNull()
    })
  })

  describe('pressing the button of a form', () => {
    @Component({
      selector: 'app-test-field-error-form',
      imports: [ReactiveFormsModule],
      template: `<form [formGroup]="form">
  <input id="ok" formControlName="ok" /><input id="one" formControlName="one" /><input id="two" formControlName="two" />
</form>
`,
    })
    class FormComponent {
      public readonly form = new FormGroup({
        ok: new FormControl('fine', Validators.required),
        one: new FormControl('', Validators.required),
        two: new FormControl('', Validators.required),
      })
    }

    function createForm() {
      TestBed.resetTestingModule()
      const fixture = TestBed.createComponent(FormComponent)
      document.body.appendChild(fixture.nativeElement)
      fixture.detectChanges()
      return { fixture, form: fixture.componentInstance.form, element: fixture.nativeElement as HTMLElement }
    }

    it('lets a form through that is fine, and touches nothing', () => {
      const { form, element } = createForm()
      form.patchValue({ one: 'fine', two: 'fine' })

      expect(showFieldErrors(form, element)).toBe(true)
      expect(form.touched).toBe(false)
    })

    it('stops a form with a wrong field and makes every wrong field show its text', () => {
      const { form, element } = createForm()

      expect(showFieldErrors(form, element)).toBe(false)

      expect(fieldErrorText(form.controls.one)).toBe(FIELD_REQUIRED_TEXT)
      expect(fieldErrorText(form.controls.two)).toBe(FIELD_REQUIRED_TEXT)
      expect(fieldErrorText(form.controls.ok)).toBeNull()
    })

    it('puts the cursor in the first wrong field', () => {
      const { form, element, fixture } = createForm()

      showFieldErrors(form, element)

      expect(document.activeElement?.id).toBe('one')
      fixture.nativeElement.remove()
    })

    it('works for a form that shows its errors after typing', () => {
      const { form, element } = createForm()

      expect(showFieldErrors(form, element, 'dirty')).toBe(false)

      expect(fieldErrorText(form.controls.one, {}, 'dirty')).toBe(FIELD_REQUIRED_TEXT)
    })

    it('works without the element of the form', () => {
      const { form } = createForm()

      expect(showFieldErrors(form)).toBe(false)
      expect(form.controls.one.touched).toBe(true)
    })
  })
})
