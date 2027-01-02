import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, OnDestroy, OnInit, signal, TemplateRef, viewChild, viewChildren } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { NgbActiveModal, NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { Bootstrap5FrameworkModule } from '@ng-formworks/bootstrap5'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { isEqual } from 'lodash-es'
import { ToastrService } from 'ngx-toastr'
import { merge, Observable, race, Subject, timer } from 'rxjs'
import { debounce, debounceTime, skip } from 'rxjs/operators'

import { AccessoryLayout, AccessoryLayoutService, ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { AccessoriesService } from '@/app/core/accessories/accessories.service'
import { BatteryInfo, buildBatteryIndex } from '@/app/core/accessories/filters/accessory-battery'
import { getAccessoryCategory } from '@/app/core/accessories/filters/accessory-categories'
import { AccessoryMetadata } from '@/app/core/accessories/filters/accessory-filters'
import { CachedAccessoriesCacheService } from '@/app/core/caching/cached-accessories-cache.service'
import { ApiService } from '@/app/core/communication/api.service'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'
import { SchemaFormComponent } from '@/app/core/components/schema-form/schema-form.component'
import { CUSTOM_PLUGINS_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { ConfigSaveResponse } from '@/app/core/plugins/manage-plugins.interfaces'
import { ManagePluginsService } from '@/app/core/plugins/manage-plugins.service'
import { RTL_STYLES_MARK } from '@/app/core/ui/direction.service'
import { SettingsService } from '@/app/core/ui/settings.service'
import { ChildBridgesService } from '@/app/core/utilities/child-bridges.service'
import { environment } from '@/environments/environment'

// The event that tells a plugin's page Save was pressed, and the action every answer comes back under. The server writes the script that answers, in
// plugins-settings-ui.service.ts, and it spells this name and the check's the same.
const CONFIG_SAVING = 'configSaving'

// The event Save asks under when it asks the page again. The script answers it, and no page is told of it...a page that writes whenever it hears that
// Save was pressed would write again at every check, and would never go quiet.
const CONFIG_SAVING_CHECK = 'configSaving.check'

// How long Save waits for the page in all, however often it asks. A page that failed to load, or that has moved on from the document the server wrote,
// never answers, and one that keeps asking us for something never goes quiet. The save must not wait on such a page for good.
const CONFIG_SAVING_TIMEOUT_MS = 1000

// What a plugin's page posts at the first click, key press or typed character on it. The server writes the script that posts it, in
// plugins-settings-ui.service.ts, and it spells this name the same.
const USER_INPUT = 'userInput'

/**
 * The config as a save sends it. A key with the value undefined is not sent, and a page takes a setting out by giving it that value, so a setting
 * that was put in and taken out again leaves the config as it was.
 */
function asSent(config: Record<string, unknown>[]): Record<string, unknown>[] {
  return JSON.parse(JSON.stringify(config))
}

@Component({
  selector: 'app-custom-plugins',
  imports: [
    SchemaFormComponent,
    Bootstrap5FrameworkModule,
    NgbTooltip,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './custom-plugins.component.html',
  styleUrl: './custom-plugins.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A click, key press or typed character anywhere in this window. The plugin's page is a document of its own, and tells us of its own in a message.
  host: {
    '(pointerdown)': 'onUserInput()',
    '(keydown)': 'onUserInput()',
    '(input)': 'onUserInput()',
  },
})
export class CustomPluginsComponent implements OnInit, OnDestroy {
  // 1. Injected Dependencies
  private $accessories = inject(AccessoriesService)
  private $activeModal = inject(NgbActiveModal)
  private $accessoryCache = inject(CachedAccessoriesCacheService)
  private $api = inject(ApiService)
  private $cb = inject(ChildBridgesService)
  private $modal = inject(NgbModal)
  private $plugin = inject(ManagePluginsService)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $ws = inject(WsService)
  private modalData = inject(CUSTOM_PLUGINS_MODAL_DATA)

  // 2. ViewChild queries
  private readonly unsavedChanges = viewChild.required<TemplateRef<unknown>>('unsavedChanges')
  readonly customPluginUiElementTarget = viewChild<ElementRef>('custompluginui')
  private readonly schemaForms = viewChildren(SchemaFormComponent)

  // 3. Public properties (from injected data)
  public plugin = this.modalData.plugin
  public schema = this.modalData.schema
  public pluginConfig: Record<string, unknown>[] = this.modalData.pluginConfig ?? []

  // 4. Other Signals
  public readonly pluginAlias = signal<string>('')
  public readonly pluginType = signal<'platform' | 'accessory'>('platform')
  public readonly loading = signal(true)
  public readonly saveInProgress = signal(false)
  public readonly pluginSpinner = signal(false)
  public readonly saveButtonDisabled = signal(false)
  public readonly uiLoaded = signal(false)
  public readonly showSchemaForm = signal(false)
  public readonly formId = signal<string | undefined>(undefined)
  public readonly formSchema = signal<unknown>(undefined)
  public readonly formData = signal<unknown>(undefined)
  public readonly formSubmitButtonLabel = signal<string | undefined>(undefined)
  public readonly formCancelButtonLabel = signal<string | undefined>(undefined)
  public readonly formValid = signal(true)
  public readonly isFirstSave = signal(false)
  public readonly formIsValid = signal(true)
  public readonly strictValidation = signal(false)

  // 5. Other Properties
  // What the unsaved changes are counted from: the config as it was last saved, or as it stood when the user first did something in this window.
  // It is a copy, as a config update changes the blocks we hold, nested settings too.
  private savedConfig = asSent(this.pluginConfig)
  // Whether the user has clicked, pressed a key or typed in this window or in the plugin's page
  private userHasActed = false
  private io!: IoNamespace
  private basePath = ''
  private iframe!: HTMLIFrameElement
  private iframeLoadInProgress = false
  private schemaFormRecentlyRefreshed = false
  private assetSessionRevoked = false
  private lastQuestionId = 0
  // These settle the questions the plugin's page has yet to answer, each under its question's id. Each is told whether the page answered.
  private pendingQuestions = new Map<number, (answered: boolean) => void>()
  // How many replies the plugin's page has been sent, by us and by the plugin's own server. An event pushed to it is not one...the page asked for nothing.
  private repliesSent = 0
  private destroyRef = inject(DestroyRef)
  public schemaFormUpdatedSubject = new Subject<unknown>()
  private schemaFormRefreshSubject = new Subject<unknown>()
  public formUpdatedSubject = new Subject<unknown>()
  public formActionSubject = new Subject<'cancel' | 'submit'>()
  private savePressedSubject = new Subject<void>()

  // 6. Lifecycle Hooks
  public ngOnInit(): void {
    const schema = this.schema
    const plugin = this.plugin

    if (!schema || !plugin) {
      console.error('CustomPluginsComponent: schema or plugin not provided')
      this.$activeModal.dismiss('Missing required data')
      return
    }

    this.pluginAlias.set(schema.pluginAlias)
    this.pluginType.set(schema.pluginType)
    this.strictValidation.set(schema.strictValidation)

    if (this.pluginConfig.length === 0) {
      this.isFirstSave.set(true)
    }

    this.io = this.$ws.connectToNamespace('plugins/settings-ui')
    this.basePath = `/plugins/settings-ui/${encodeURIComponent(plugin.name)}`

    void this.initialize()

    // Set up subscriptions with proper cleanup
    this.schemaFormRefreshSubject
      .pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef))
      .subscribe(this.schemaFormRefresh.bind(this))

    this.schemaFormUpdatedSubject
      .pipe(debounce(() => this.pauseOrSave(250)), skip(1), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.schemaFormUpdated()
      })

    this.formUpdatedSubject
      .pipe(debounce(() => this.pauseOrSave(100)), skip(1), takeUntilDestroyed(this.destroyRef))
      .subscribe(this.formUpdated.bind(this))

    this.formActionSubject
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(this.formActionEvent.bind(this))

    // Tell the plugin when its accessory layout or labels and floors change, so it can re-read them
    merge(this.$accessories.layoutSaved, this.$accessories.metadataSaved)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.iframe?.contentWindow?.postMessage({
          action: 'stream',
          event: 'accessoryLayout.changed',
        }, environment.api.origin)
      })

    window.addEventListener('message', this.handleMessage, false)
  }

  public ngOnDestroy(): void {
    // Covers modal destruction paths that bypass the explicit close handlers,
    // including ng-bootstrap's default Escape-key dismissal.
    void this.revokeAssetSession()

    window.removeEventListener('message', this.handleMessage)

    // No answer can arrive without the listener. Save was already pressed, and the save goes ahead with what the page handed over, unless the page
    // has turned Save off.
    for (const settle of this.pendingQuestions.values()) {
      settle(false)
    }

    // Remove socket event listeners before ending the connection. The socket
    // is cached by WsService and outlives this modal — any listener left
    // behind would post to this instance's destroyed iframe the next time
    // the custom UI is opened (#2873).
    if (this.io?.socket) {
      this.io.socket.removeAllListeners('response')
      this.io.socket.removeAllListeners('stream')
      this.io.socket.removeAllListeners('ready')
    }

    if (this.io) {
      this.io.end?.()
    }

    this.schemaFormRefreshSubject.complete()
    this.schemaFormUpdatedSubject.complete()
    this.formUpdatedSubject.complete()
    this.formActionSubject.complete()
    this.savePressedSubject.complete()
  }

  // 7. Public Methods
  public onIsValid($event: boolean): void {
    this.formIsValid.set($event)
  }

  /**
   * Fired when the form changes with a boolean indicating if the form is valid
   */
  public formValidEvent(isValid: boolean): void {
    this.formValid.set(isValid)
  }

  /**
   * The footer's Save. It asks the plugin's page before it saves, because a page hands a field's value over in a message as the field loses focus,
   * and a tap on Save can reach us ahead of that message.
   */
  public async save(): Promise<void> {
    // A second press can land before the button is drawn disabled.
    if (this.saveInProgress()) {
      return
    }

    this.saveInProgress.set(true)

    // The page answers for the changes it has heard of. A form can still be holding an edit it has yet to report to us, and we hold a reported one back from
    // the page for a while longer. We ask each form for its edit, then send what is held ahead of the question...what the page writes on hearing it
    // arrives ahead of the answer, and the save has it.
    this.askFormsForHeldEdits()
    this.savePressedSubject.next()
    await this.askPageBeforeSaving()

    // A page turns Save off for a value it rejects, and a tap can reach us ahead of that message too. A press held until the message arrives finds the
    // button disabled and saves nothing...a quick tap has to end the same way.
    if (this.saveButtonDisabled()) {
      this.saveInProgress.set(false)
      return
    }

    await this.savePluginConfig(true)
  }

  public async savePluginConfig(exit = false): Promise<boolean> {
    const plugin = this.plugin
    if (!plugin) {
      return false
    }

    this.saveInProgress.set(true)
    try {
      // An iframe can stage another edit while its save is in flight.
      const submitted = asSent(this.pluginConfig)
      const response = await this.$api.post<ConfigSaveResponse>(
        `/config-editor/plugin/${encodeURIComponent(plugin.name)}?include=restart-info`,
        submitted,
      )
      this.savedConfig = submitted
      const newConfig = response.config
      this.saveInProgress.set(false)

      if (exit) {
        // Possible child bridge setup recommendation if the plugin is not Homebridge UI
        // If it is the first time configuring the plugin, then offer to set up a child bridge straight away
        if (this.isFirstSave() && this.$settings.env.recommendChildBridges && newConfig[0]?.platform) {
          // Close the modal and open the child bridge setup modal
          await this.revokeAssetSession()
          this.$activeModal.close()
          void this.$plugin.bridgeSettings(plugin, true)
          return true
        }

        // The save response says whether the running plugin takes up the change, and which bridges to restart where it does not
        await this.revokeAssetSession()
        this.$activeModal.close()
        this.$cb.afterPluginSave(response)
      }
      return true
    } catch (error) {
      console.error(error)
      this.$toastr.error(this.$translate.instant('config.failed_to_save_config'), this.$translate.instant('toast.title_error'))
      this.saveInProgress.set(false)
      return false
    }
  }

  /**
   * The user's first click, key press or typed character, in this window or in the plugin's page. What the config holds by then is not the user's doing: a
   * page can hand over a config of its own as it opens, and a form fills in the defaults of its schema as it is drawn. The unsaved changes are counted
   * from here, or every close of such a page would ask about changes the user never made.
   */
  public onUserInput(): void {
    if (!this.userHasActed) {
      this.userHasActed = true
      this.savedConfig = asSent(this.pluginConfig)
    }
  }

  public async dismissModal(): Promise<void> {
    if (this.saveInProgress()) {
      return
    }

    // A form reports an edit only after a pause in the typing, and a close inside that pause would not see it.
    this.askFormsForHeldEdits()

    if (this.userHasActed && !isEqual(asSent(this.pluginConfig), this.savedConfig)) {
      // The same size as this window, so it covers the top of it, as the question of the config editor covers its page
      const prompt = this.$modal.open(this.unsavedChanges(), {
        ariaLabelledBy: 'unsaved-changes-title',
        size: 'lg',
        backdrop: 'static',
      })
      // A plugin can close its own settings while the prompt is open.
      const unregister = this.destroyRef.onDestroy(() => prompt.dismiss())
      const choice = await prompt.result.catch(() => undefined)
      if (this.destroyRef.destroyed) {
        return
      }
      unregister()
      if (this.saveInProgress()) {
        return
      }
      if (choice === 'save' && !this.saveButtonDisabled()) {
        await this.save()
        return
      }
      if (choice !== 'discard') {
        return
      }
    }

    await this.revokeAssetSession()
    this.$activeModal.dismiss('Dismiss')
  }

  // 8. Private Methods
  private async initialize(): Promise<void> {
    const plugin = this.plugin
    if (!plugin) {
      return
    }

    // The server-side helper is tied to the socket and dies with it, so the plugin has to be
    // introduced to the server on every connection, not just the first. Subscribing to `connected`
    // covers all three cases with one path — a cache-hit reopen, the initial connect and each
    // reconnect — and it is the only place 'start' is emitted: emitting directly as well would
    // fire it twice on a cache hit (see the WsService doc comment).
    this.io.connected!.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.io.socket.emit('start', plugin.name)
    })

    // The iframe is only assigned once the socket reports 'ready' (loadUi),
    // and its contentWindow is nulled when the modal is torn down, so guard
    // both dereferences.
    this.io.socket.on('response', (data) => {
      data.action = 'response'
      this.iframe?.contentWindow?.postMessage(data, environment.api.origin)
      this.repliesSent += 1
    })

    this.io.socket.on('stream', (data) => {
      data.action = 'stream'
      this.iframe?.contentWindow?.postMessage(data, environment.api.origin)
    })

    this.io.socket.on('ready', () => {
      this.loading.set(false)
      void this.loadUi()
    })
  }

  private async loadUi(): Promise<void> {
    const plugin = this.plugin
    if (!plugin) {
      return
    }

    // Each connection brings a freshly spawned helper announcing itself with 'ready', and that
    // helper serves the iframe already on the page. Reassigning the src would reload the plugin UI
    // and throw away whatever the user has typed into it, so it is assigned once per modal.
    if (this.iframe || this.iframeLoadInProgress) {
      return
    }

    const iframe = this.customPluginUiElementTarget()?.nativeElement as HTMLIFrameElement
    if (!iframe) {
      return
    }

    this.iframeLoadInProgress = true
    try {
      const { ticket } = await this.$api.post<{ ticket: string }>(`${this.basePath}/ticket`, {})
      const url = new URL(`${environment.api.base + this.basePath}/index.html`, location.origin)
      url.searchParams.set('ticket', ticket)
      url.searchParams.set('v', plugin.installedVersion)
      this.iframe = iframe
      iframe.src = url.toString()
    } catch (error) {
      console.error('Failed to load custom plugin UI:', error)
      this.loading.set(false)
      this.$toastr.error(this.$translate.instant('plugins.settings.message_ui_offline'), this.$translate.instant('toast.title_error'))
    } finally {
      this.iframeLoadInProgress = false
    }
  }

  /**
   * Have every form this window draws report an edit it is still holding. A form reports an edit only after a pause in the typing, and what we save or send
   * inside that pause would go without it.
   */
  private askFormsForHeldEdits(): void {
    for (const form of this.schemaForms()) {
      form.reportHeldEdit()
    }
  }

  /**
   * How long this window holds a form's change back from the plugin's page: until no other change has followed it for the time given, which spares the page
   * a message at every keystroke, or until Save is pressed or a form the page made is submitted.
   */
  private pauseOrSave(ms: number): Observable<unknown> {
    return race(timer(ms), this.savePressedSubject)
  }

  /**
   * Tell the plugin's page that its config is about to be saved, and wait for it to hand over what it holds. A page's messages arrive in the order it
   * posted them...once an answer is here, everything the page handed over ahead of it has been taken in.
   *
   * A reply we sent while we waited can reach the page after it has answered, and lead it to write once more: a page that reads its config before it
   * writes does that. We check again after such a reply, and stop at the first answer with no reply sent since we asked. A reply we still owe the page
   * at that moment, such as its cached accessories, is not waited for.
   */
  private async askPageBeforeSaving(): Promise<void> {
    const page = this.iframe?.contentWindow
    if (!page) {
      return
    }

    const deadline = performance.now() + CONFIG_SAVING_TIMEOUT_MS
    let event = CONFIG_SAVING
    for (let timeLeft = CONFIG_SAVING_TIMEOUT_MS; timeLeft > 0; timeLeft = deadline - performance.now()) {
      const repliesBefore = this.repliesSent
      const answered = await this.askPage(page, event, timeLeft)
      if (!answered || this.repliesSent === repliesBefore) {
        return
      }
      event = CONFIG_SAVING_CHECK
    }
  }

  /**
   * Ask the plugin's page one question, and say whether it answered in the time given. A modal that goes while the page is being asked counts as no answer.
   */
  private async askPage(page: Window, event: string, timeLeft: number): Promise<boolean> {
    this.lastQuestionId += 1
    const requestId = this.lastQuestionId
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const timer = setTimeout(resolve, timeLeft, false)
    this.pendingQuestions.set(requestId, resolve)

    page.postMessage({
      action: 'stream',
      event,
      requestId,
    }, environment.api.origin)

    const answered = await promise
    clearTimeout(timer)
    this.pendingQuestions.delete(requestId)
    return answered
  }

  private handleMessage = (e: MessageEvent): void => {
    if (e.source === this.iframe?.contentWindow
      && (e.origin === environment.api.origin || e.origin === window.origin)) {
      switch (e.data.action) {
        case 'loaded':
          void this.injectDefaultStyles(e)
          this.confirmReady(e)
          break
        case 'request': {
          this.handleRequest(e)
          break
        }
        case 'scrollHeight':
          this.setiFrameHeight(e)
          this.uiLoaded.set(true)
          break
        case 'config.get': {
          this.requestResponse(e, this.getConfigBlocks())
          break
        }
        case 'config.save': {
          // The page asked for this save, and no question is put to it. The forms are ours, and an edit one of them still holds belongs in the save.
          this.askFormsForHeldEdits()

          // Respond only after the save settles, and never with the Promise
          // itself — postMessage structured-clones its payload, and a Promise
          // throws DataCloneError, silently dropping the ack (#2869).
          void this.savePluginConfig().then((success) => {
            if (success) {
              this.requestResponse(e, this.getConfigBlocks())
            } else {
              this.requestResponse(e, {
                message: this.$translate.instant('config.failed_to_save_config'),
              }, false)
            }
          })
          break
        }
        case 'config.update': {
          this.handleUpdateConfig(e, e.data.pluginConfig)
          break
        }
        case CONFIG_SAVING: {
          this.pendingQuestions.get(e.data.requestId)?.(true)
          break
        }
        case USER_INPUT: {
          this.onUserInput()
          break
        }
        case 'config.schema': {
          this.requestResponse(e, this.schema)
          break
        }
        case 'cachedAccessories.get': {
          void this.handleGetCachedAccessories(e)
          break
        }
        case 'accessoryLayout.get': {
          void this.handleGetAccessoryLayout(e)
          break
        }
        case 'cachedMatterAccessories.get': {
          void this.handleGetCachedMatterAccessories(e)
          break
        }
        case 'schema.show': {
          void this.formEnd() // do not show other forms at the same time
          this.showSchemaForm.set(true)
          break
        }
        case 'schema.hide': {
          this.showSchemaForm.set(false)
          break
        }
        case 'form.create': {
          this.showSchemaForm.set(false) // hide the schema generated form
          void this.formCreate(e.data.formId, e.data.schema, e.data.data, e.data.submitButton, e.data.cancelButton)
          break
        }
        case 'form.end': {
          void this.formEnd()
          break
        }
        case 'user.lightingMode': {
          this.requestResponse(e, this.$settings.actualLightingMode)
          break
        }
        case 'i18n.lang': {
          this.requestResponse(e, this.$translate.getCurrentLang())
          break
        }
        case 'i18n.translations': {
          // Synchronous require() — webpack throws when the requested
          // locale file doesn't exist (unknown user language, mistyped
          // setting). Without the try/catch the whole modal blows up
          // instead of degrading to the English baseline.
          let translations: unknown
          try {
            // eslint-disable-next-line ts/no-require-imports
            translations = require(`../../../../i18n/${this.$translate.getCurrentLang()}.json`)
          } catch {
            // eslint-disable-next-line ts/no-require-imports
            translations = require('../../../../i18n/en.json')
          }
          this.requestResponse(e, translations)
          break
        }
        case 'close': {
          void this.revokeAssetSession().finally(() => this.$activeModal.close())
          break
        }
        case 'toast.success':
          this.$toastr.success(e.data.message, e.data.title)
          break
        case 'toast.error':
          this.$toastr.error(e.data.message, e.data.title)
          break
        case 'toast.warning':
          this.$toastr.warning(e.data.message, e.data.title)
          break
        case 'toast.info':
          this.$toastr.info(e.data.message, e.data.title)
          break
        case 'spinner.show':
          this.pluginSpinner.set(true)
          break
        case 'spinner.hide':
          this.pluginSpinner.set(false)
          break
        case 'button.save.disabled':
          this.saveButtonDisabled.set(true)
          break
        case 'button.save.enabled':
          this.saveButtonDisabled.set(false)
          break
      }
    }
  }

  private confirmReady(event: MessageEvent): void {
    (event.source as Window).postMessage({ action: 'ready' }, event.origin)
  }

  private setiFrameHeight(event: MessageEvent): void {
    this.iframe.style.height = `${(event.data.scrollHeight) + 10}px`
  }

  private handleRequest(event: MessageEvent): void {
    // socket.io flushes its buffered emits before the 'connect' event fires, so a request buffered
    // while the socket is down would reach the fresh server-side socket ahead of the 'start' that
    // gives it a helper, and nothing would answer it. Failing fast instead keeps the plugin UI's
    // promise chain moving and leaves its own retry logic free to recover once the socket is back.
    if (!this.io.socket.connected) {
      this.requestResponse(event, {
        message: this.$translate.instant('plugins.settings.message_ui_offline'),
      }, false)
      return
    }

    this.io.socket.emit('request', event.data)
  }

  private handleUpdateConfig(event: MessageEvent, pluginConfig: Array<Record<string, unknown>>): void {
    // Ensure the update contains an array
    if (!Array.isArray(pluginConfig)) {
      this.$toastr.error(this.$translate.instant('plugins.config.must_be_array'), this.$translate.instant('toast.title_error'))
      return this.requestResponse(event, {
        message: this.$translate.instant('plugins.config.must_be_array'),
      }, false)
    }

    // Validate each block in the array
    for (const block of pluginConfig) {
      if (typeof block !== 'object' || Array.isArray(block)) {
        this.$toastr.error(this.$translate.instant('plugins.config.must_be_array_objects'), this.$translate.instant('toast.title_error'))
        return this.requestResponse(event, {
          message: this.$translate.instant('plugins.config.must_be_array_objects'),
        }, false)
      }
    }

    this.updateConfigBlocks(pluginConfig)

    // Create a new reference for pluginConfig[0] so the schema form's effect()
    // detects the change and updates the form with the new values.
    // Without this, Object.assign in updateConfigBlocks mutates in-place (same reference),
    // and the form's effect() ignores the update since lastDataReference === newData.
    if (this.pluginConfig[0] && this.showSchemaForm()) {
      this.pluginConfig[0] = { ...this.pluginConfig[0] }
      this.schemaFormRefreshSubject.next(undefined)
    }

    return this.requestResponse(event, this.getConfigBlocks())
  }

  private async revokeAssetSession(): Promise<void> {
    if (this.assetSessionRevoked || !this.plugin) {
      return
    }
    try {
      await this.$api.post(`${this.basePath}/session/revoke`, {}, { withCredentials: true })
      this.assetSessionRevoked = true
    } catch (error) {
      // The session also has a short sliding expiry. Closing the modal should
      // not be blocked if the server is already unavailable.
      console.warn('Failed to revoke custom plugin UI asset session:', error)
    }
  }

  private requestResponse(event: MessageEvent, data: unknown, success = true): void {
    (event.source as Window).postMessage({
      action: 'response',
      requestId: event.data.requestId,
      success,
      data,
    }, event.origin)
    this.repliesSent += 1
  }

  private async injectDefaultStyles(event: MessageEvent): Promise<void> {
    // Fetch current theme
    const currentTheme = [...window.document.body.classList].find(x => x.startsWith('config-ui-x-'))
    const darkMode = window.document.body.classList.contains('dark-mode')

    const sourceWindow = event.source as Window

    // Set body class
    sourceWindow.postMessage({ action: 'body-class', class: currentTheme }, event.origin)
    sourceWindow.postMessage({ action: 'body-class', class: 'modal-content' }, event.origin)
    if (darkMode) {
      sourceWindow.postMessage({ action: 'body-class', class: 'dark-mode' }, event.origin)
    }

    // Use parent's linked style sheets
    const externalCss = [
      ...document.querySelectorAll('link'),
    ]
    for (const css of externalCss) {
      // Not the mirrored copy of a right-to-left page: the plugin's page is laid out left to right, as before
      if (css.getAttribute('rel') === 'stylesheet' && !css.hasAttribute(RTL_STYLES_MARK)) {
        const srcHref = css.getAttribute('href')
        const href = document.baseURI + (srcHref!.startsWith('/')
          ? srcHref!.substring(1)
          : srcHref)
        sourceWindow.postMessage({ action: 'link-element', href, rel: 'stylesheet' }, event.origin)
      }
    }

    // Use parent's inline css
    const inlineCss = [
      ...document.querySelectorAll('style'),
    ]
    for (const css of inlineCss) {
      sourceWindow.postMessage({ action: 'inline-style', style: css.innerHTML }, event.origin)
    }

    // Add custom CSS. Canvas colors come from the mirrored theme stylesheets (the &.modal-content rule in the theme mixins), so only the
    // iframe-specific layout override lives here.
    const customStyles = `
      body {
        height: unset !important;
      }
    `
    sourceWindow.postMessage({ action: 'inline-style', style: customStyles }, event.origin)
  }

  private getConfigBlocks(): Array<Record<string, unknown>> {
    return this.pluginConfig
  }

  private updateConfigBlocks(pluginConfig: Record<string, unknown>[]): void {
    // Update blocks in-place to avoid triggering change detection
    // Do NOT reassign the array - that would create a new reference and reset the form
    for (let i = 0; i < pluginConfig.length; i++) {
      const block = pluginConfig[i]
      block[this.pluginType()] = this.pluginAlias()

      // Update existing array element in-place
      if (this.pluginConfig[i]) {
        Object.assign(this.pluginConfig[i], block)
      } else {
        this.pluginConfig[i] = block
      }
    }

    // Remove any extra blocks that no longer exist
    if (this.pluginConfig.length > pluginConfig.length) {
      this.pluginConfig.length = pluginConfig.length
    }
  }

  /**
   * Called when changes are made to the schema form content
   * These changes are emitted to the custom ui
   */
  private schemaFormUpdated(): void {
    if (!this.iframe || !this.iframe.contentWindow) {
      return
    }

    if (this.schemaFormRecentlyRefreshed) {
      this.schemaFormRecentlyRefreshed = false
      return
    }

    // No need to update pluginConfig - two-way binding handles it in-place
    // Just notify the iframe about the change
    this.iframe.contentWindow!.postMessage({
      action: 'stream',
      event: 'configChanged',
      data: this.pluginConfig,
    }, environment.api.origin)
  }

  /**
   * Called when changes sent from the custom ui config
   * Updates the schema form with the new values
   */
  private schemaFormRefresh(): void {
    this.schemaFormRecentlyRefreshed = true

    if (this.showSchemaForm()) {
      // Toggle the form to refresh it
      this.showSchemaForm.set(false)

      // Use a microtask to re-enable on the next tick
      queueMicrotask(() => {
        this.showSchemaForm.set(true)
      })
    }
  }

  /**
   * Create a new other-form
   */
  private async formCreate(formId: string, schema: unknown, data: unknown, submitButton?: string, cancelButton?: string): Promise<void> {
    // Need to clear out existing forms
    await this.formEnd()

    this.formId.set(formId)
    this.formSchema.set(schema)
    this.formData.set(data)
    this.formSubmitButtonLabel.set(submitButton)
    this.formCancelButtonLabel.set(cancelButton)
  }

  /**
   * Removes the current other-form
   */
  private async formEnd(): Promise<void> {
    if (this.formId()) {
      this.formId.set(undefined)
      this.formSchema.set(undefined)
      this.formData.set(undefined)
      this.formSubmitButtonLabel.set(undefined)
      this.formCancelButtonLabel.set(undefined)
      await new Promise(resolve => setTimeout(resolve))
    }
  }

  /**
   * Called when an other-form type is updated
   */
  private formUpdated(data: unknown): void {
    this.iframe.contentWindow!.postMessage({
      action: 'stream',
      event: this.formId(),
      data: {
        formEvent: 'change',
        formData: data,
      },
    }, environment.api.origin)
  }

  /**
   * Fired when a custom form is canceled or submitted
   */
  private formActionEvent(formEvent: 'cancel' | 'submit'): void {
    // A submit hands the page what the form holds. We ask the forms for an edit they have yet to report, then send the change we hold back, and the page
    // hears of the change once, ahead of the submit. A cancel gives the form up, and an edit still held is left to be reported in its own time.
    if (formEvent === 'submit') {
      this.askFormsForHeldEdits()
      this.savePressedSubject.next()
    }

    this.iframe.contentWindow!.postMessage({
      action: 'stream',
      event: this.formId(),
      data: {
        formEvent,
        formData: this.formData(),
      },
    }, environment.api.origin)
  }

  /**
   * Handle the event to get a list of cached accessories
   */
  private async handleGetCachedAccessories(event: MessageEvent): Promise<void> {
    const plugin = this.plugin
    if (!plugin) {
      return
    }

    try {
      const cachedAccessories = await this.$accessoryCache.getHap<{ plugin: string }[]>()
      return this.requestResponse(event, cachedAccessories.filter(x => x.plugin === plugin.name))
    } catch (error) {
      console.error('Failed to get cached accessories:', error)
      this.$toastr.error(this.$translate.instant('toast.title_error'))
      // Answer the plugin's page as well, or its request waits for ever
      return this.requestResponse(event, { message: (error as any)?.error?.message || (error as Error)?.message || 'Failed to get cached accessories' }, false)
    }
  }

  /**
   * Handle the event to get a list of cached Matter accessories
   */
  private async handleGetCachedMatterAccessories(event: MessageEvent): Promise<void> {
    const plugin = this.plugin
    if (!plugin) {
      return
    }

    try {
      const cachedMatterAccessories = await this.$accessoryCache.getMatter<{ plugin: string }[]>()
      return this.requestResponse(event, cachedMatterAccessories.filter(x => x.plugin === plugin.name))
    } catch (error) {
      console.error('Failed to get cached Matter accessories:', error)
      this.$toastr.error(this.$translate.instant('toast.title_error'))
      // Answer the plugin's page as well, or its request waits for ever
      return this.requestResponse(event, { message: (error as any)?.error?.message || (error as Error)?.message || 'Failed to get cached Matter accessories' }, false)
    }
  }

  /**
   * Handle the event to get the accessory room layout.
   * Room names, the default flag and, per service, its id, custom name and type, category,
   * hidden flag, labels and battery (when known) are passed on, and each room carries its floor (or null).
   */
  private async handleGetAccessoryLayout(event: MessageEvent): Promise<void> {
    try {
      const [layout, metadata] = await Promise.all([
        this.$api.get<AccessoryLayout>('/accessories/layout'),
        this.getSavedMetadata(),
      ])

      // Each room's floor, or null for a room on no floor
      const floorOf = new Map<string, string>()
      for (const floor of metadata?.floors ?? []) {
        for (const room of floor.rooms) {
          if (!floorOf.has(room)) {
            floorOf.set(room, floor.name)
          }
        }
      }

      // The live services, when the accessories page has them, give the category and battery
      const live = new Map<string, ServiceTypeX>()
      for (const service of this.$accessories.rooms().flatMap(room => room.services)) {
        if (service.uniqueId) {
          live.set(service.uniqueId, service)
        }
      }
      const batteries = buildBatteryIndex([
        ...live.values(),
      ])
      const labels = metadata?.labels ?? this.$accessories.labels()

      return this.requestResponse(event, (layout || []).map(room => ({
        name: room.name,
        floor: floorOf.get(room.name) ?? null,
        ...(room.isDefault
          ? { isDefault: true }
          : {}),
        services: (room.services || []).map(service => this.describeLayoutService(service, live, batteries, labels)),
      })))
    } catch (error) {
      console.error('Failed to get accessory layout:', error)
      return this.requestResponse(event, { message: (error as any)?.error?.message || (error as Error)?.message || 'Failed to get accessory layout' }, false)
    }
  }

  /** The saved labels and floors, or undefined when they cannot be read. Labels then fall back to the page's. */
  private async getSavedMetadata(): Promise<AccessoryMetadata | undefined> {
    try {
      return await this.$api.get<AccessoryMetadata>('/accessories/metadata')
    } catch {
      return undefined
    }
  }

  /** One service of the layout as the plugin gets it */
  private describeLayoutService(
    service: AccessoryLayoutService,
    live: Map<string, ServiceTypeX>,
    batteries: Map<string, BatteryInfo>,
    labels: Record<string, string[]>,
  ): Record<string, unknown> {
    const uniqueId = service.uniqueId
    const liveService = uniqueId
      ? live.get(uniqueId)
      : undefined
    const battery = uniqueId
      ? batteries.get(uniqueId)
      : undefined
    // Without the live service, the category can only come from the saved custom type
    const category = getAccessoryCategory(liveService ?? ({
      customType: service.customType,
      serviceName: service.name,
    } as ServiceTypeX))

    return {
      uniqueId,
      ...(service.customName
        ? { customName: service.customName }
        : {}),
      ...(service.customType
        ? { customType: service.customType }
        : {}),
      category,
      hidden: !!service.hidden,
      labels: (uniqueId && labels[uniqueId]) || [],
      ...(battery
        ? {
            battery: {
              ...(battery.level !== undefined
                ? { level: battery.level }
                : {}),
              low: battery.low,
              charging: battery.charging,
            },
          }
        : {}),
    }
  }
}
