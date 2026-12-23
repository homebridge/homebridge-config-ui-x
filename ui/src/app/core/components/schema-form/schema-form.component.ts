import { afterNextRender, ChangeDetectionStrategy, Component, effect, inject, Injector, input, OnDestroy, OnInit, output, signal, viewChild } from '@angular/core'
import { formatFormData, JsonSchemaFormComponent, JsonSchemaFormModule } from '@ng-formworks/core'
import { isEqual } from 'lodash-es'

import { ConfigInputComponent } from '@/app/core/components/schema-form/config-input.component'
import { JsonSchemaFormPatchDirective } from '@/app/core/directives/json-schema-form-patch.directive'
import { SettingsService } from '@/app/core/ui/settings.service'

@Component({
  selector: 'app-schema-form',
  imports: [
    JsonSchemaFormModule,
    JsonSchemaFormPatchDirective,
  ],
  standalone: true,
  templateUrl: './schema-form.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SchemaFormComponent implements OnInit, OnDestroy {
  private $settings = inject(SettingsService)
  private injector = inject(Injector)
  private availableLanguages = [
    'de',
    'en',
    'es',
    'fr',
    'it',
    'pt',
    'zh',
  ]

  private readonly jsonSchemaForm = viewChild(JsonSchemaFormComponent)

  readonly configSchema = input.required<any>()
  // Deliberately not a model(): onChanges updates the caller's object in place
  // and emits that SAME reference, which a model's set() would swallow as "no
  // change" - so the parent would never hear about an edit
  // eslint-disable-next-line angular/prefer-signal-model
  readonly data = input.required<any>()

  readonly dataChange = output<any>()
  readonly dataChanged = output<any>()
  readonly isValid = output<boolean>()

  public readonly currentData = signal<any>(null)
  public readonly language = signal('en')
  public readonly widgets = { text: ConfigInputComponent, password: ConfigInputComponent }
  public jsonFormOptions = {
    addSubmit: false,
    loadExternalAssets: false,
    returnEmptyFields: false,
    setSchemaDefaults: true,
    autocomplete: false,
    // ng-formworks shows one blank starter item in an empty list. Its tick boxes
    // write false and its schema defaults fill in, so the "blank" item was saved
    // as a junk entry and failed the item's required fields (#3194). An empty
    // list now shows only its add button; a list with minItems still starts with
    // that many items.
    defaultWidgetOptions: { listItems: 0 },
  }

  // What was last reported, as ng-formworks handed it over, and whether that report went out ahead of ng-formworks' own
  private lastReported: any = undefined
  private reportedAhead = false
  // What the form itself read at that report, or once it had taken in other data after it. The report can differ from it, because ng-formworks runs the
  // plugin's validator over what it reports, and a plugin can have that validator fill in defaults.
  private lastReading: { data: any } | undefined = undefined
  private lastValidState: boolean | undefined = undefined
  private validationTimeout: any = null
  private lastDataReference: any = null
  private processingInternalChange = false

  constructor() {
    // React to data input changes - but only when the reference actually changes
    // This prevents unnecessary re-renders when the same object is modified
    effect(() => {
      const newData = this.data()

      // Skip update if we're processing a change from the form itself.
      // Track the reference even on this branch so the next external
      // input change is compared against what the input actually is now,
      // not what it was before the internal write — otherwise the next
      // effect tick would treat a no-op input as a fresh change and
      // overwrite the form's in-flight state.
      if (this.processingInternalChange) {
        this.lastDataReference = newData
        return
      }

      // Only update if the reference has changed, not just the content
      if (this.lastDataReference !== newData) {
        this.lastDataReference = newData
        this.currentData.set(newData)
        this.readAfterNewData()
      }
    })
  }

  public ngOnInit(): void {
    // Use 'en' by default, unless the user's language is available
    const userLanguage = this.$settings.env.lang?.split('-')[0]
    if (userLanguage && this.availableLanguages.includes(userLanguage)) {
      this.language.set(userLanguage)
    }
  }

  public ngOnDestroy(): void {
    // Clear any pending validation timeout to prevent emitting after component is destroyed
    if (this.validationTimeout) {
      clearTimeout(this.validationTimeout)
    }
  }

  /**
   * Report an edit that ng-formworks is still holding. It waits for a pause in the typing before it reports an edit, and a save made inside that wait
   * would go without it. A window that draws this form calls this before it saves what the form holds or hands it on.
   *
   * An edit is held while the form reads differently from how it read at the last report, or once it had taken in the data it was last given.
   */
  public reportHeldEdit(): void {
    // ng-formworks reports a form as it finishes drawing it. A form with no report was never drawn, because its schema gave ng-formworks nothing it could
    // draw, and there is no edit in it to report.
    if (!this.lastReading) {
      return
    }

    const reading = this.readForm()
    if (!reading || isEqual(reading, this.lastReading)) {
      return
    }

    this.onChanges(reading.data)
    this.reportedAhead = true
  }

  public onChanges(data: any) {
    this.lastReading = this.readForm()

    // ng-formworks reports an edit in its own time even when reportHeldEdit() has reported it already, and that second report says nothing new
    const isRepeat = this.reportedAhead && isEqual(data, this.lastReported)
    this.reportedAhead = false
    if (isRepeat) {
      return
    }
    this.lastReported = data

    // Set flag to prevent effect from updating currentData
    this.processingInternalChange = true

    // Get the current data object
    const currentDataObj = this.data()

    // Update the existing object in-place to preserve external references
    // Emit the SAME reference (not the new one) to prevent effect from re-running
    if (currentDataObj && typeof currentDataObj === 'object' && typeof data === 'object') {
      // The child-bridge block (`_bridge`) is injected as a hidden schema and
      // is never edited through this form — the child-bridge modal owns it.
      // ng-formworks rebuilds it from that sub-schema and drops nested shapes
      // it does not model (e.g. `hap: { enabled, externalsOnly }`), so letting
      // the form's copy through would silently strip a child bridge's HAP/Matter
      // disable or externals-only state on save. Preserve the original verbatim.
      const preservedBridge = currentDataObj._bridge

      // Update existing object in-place (preserves external references)
      for (const key of Object.keys(currentDataObj)) {
        if (!(key in data)) {
          delete currentDataObj[key]
        }
      }
      Object.assign(currentDataObj, data)

      if (preservedBridge === undefined) {
        delete currentDataObj._bridge
      } else {
        currentDataObj._bridge = preservedBridge
      }

      // Emit the SAME reference we just updated (not the new one from json-schema-form)
      // This prevents the effect from seeing a reference change
      this.dataChange.emit(currentDataObj)
      this.dataChanged.emit(currentDataObj)
    } else {
      // Fallback: just emit the new data if we can't update in-place
      this.dataChange.emit(data)
      this.dataChanged.emit(data)
    }

    // Clear flag after a microtask to allow the effect to run for external changes
    queueMicrotask(() => {
      this.processingInternalChange = false
    })
  }

  public validChange(isValid: boolean) {
    // Debounce validation changes to prevent rapid toggling
    if (this.validationTimeout) {
      clearTimeout(this.validationTimeout)
    }

    this.validationTimeout = setTimeout(() => {
      if (this.lastValidState !== isValid) {
        this.lastValidState = isValid
        this.isValid.emit(isValid)
      }
    }, 50)
  }

  /**
   * Take the form's reading again once new data is in its controls. ng-formworks puts the data there as it is drawn again and reports it only after its
   * pause, and in that time data the window handed over must not pass for an edit made in the form: reporting it early would take out of it, ahead of a save,
   * whatever the schema does not name.
   */
  private readAfterNewData(): void {
    afterNextRender(() => {
      if (this.lastReading) {
        this.lastReading = this.readForm()
      }
    }, { injector: this.injector })
  }

  /**
   * What the form reads at this moment, or undefined while ng-formworks has nothing drawn to read. The value is handed back inside an object, because the
   * value of a form can be undefined as well.
   *
   * It is read from the form's controls. The data ng-formworks keeps beside them cannot say whether an edit was reported, because removing or moving a list
   * item changes that data at once and is reported later.
   */
  private readForm(): { data: any } | undefined {
    const form = this.jsonSchemaForm()
    if (!form?.jsf.formGroup) {
      return undefined
    }

    // This is the reading ng-formworks makes for its own report, ahead of the validator. It wraps a schema that does not describe an object in one that
    // does, and the form's value comes out of that wrapper here.
    const { arrayMap, dataMap, dataRecursiveRefMap, formGroup, formOptions } = form.jsf
    const formatted = formatFormData(formGroup.getRawValue(), dataMap, dataRecursiveRefMap, arrayMap, formOptions.returnEmptyFields)
    const data = form.objectWrap
      ? formatted['1']
      : formatted
    return { data }
  }
}
