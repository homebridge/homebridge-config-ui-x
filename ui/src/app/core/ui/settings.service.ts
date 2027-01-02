import type { ITerminalOptions } from '@xterm/xterm'

import { inject, Injectable, OnDestroy, signal } from '@angular/core'
import { Title } from '@angular/platform-browser'
import { TranslateService } from '@ngx-translate/core'
import dayjs from 'dayjs'
import { ActiveToast, ToastrService } from 'ngx-toastr'
import { Subject } from 'rxjs'
import { first, takeUntil } from 'rxjs/operators'

import { ApiService } from '@/app/core/communication/api.service'
import { RestartToastComponent } from '@/app/core/components/restart-toast/restart-toast.component'
import { chooseStartupLanguage } from '@/app/core/locales'
import { AppSettingsInterface, EnvInterface } from '@/app/core/settings.interfaces'
import { DARK_TEXT_CONTRAST } from '@/app/core/utilities/terminal-contrast'

/** The font the terminals and the log view show their text in. */
export interface TerminalFont {
  readonly family: string
  readonly lineHeight: number
  readonly size: number
  readonly weight: string
}

/** The colors the log view draws its text in, as CSS colors. */
export interface LogViewColors {
  readonly background: string
  readonly foreground: string
  readonly selection: string
}

@Injectable({
  providedIn: 'root',
})
export class SettingsService implements OnDestroy {
  private $api = inject(ApiService)
  private $title = inject(Title)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private settingsLoadedSubject = new Subject()
  private readonly defaultTheme = 'deep-purple'
  private forbiddenKeys = ['__proto__', 'constructor', 'prototype']
  private serverTimeToastCleanup$ = new Subject<void>()
  private destroyed = false

  // Back off to a steady five seconds: a server that is restarting is usually
  // back within a few seconds, and one that is not should not be hammered.
  private static readonly RETRY_DELAYS_MS = [1000, 2000, 5000]

  public restartToastRef: ActiveToast<any> | null = null
  /** Emits the key of each env setting changed at runtime, such as accessoryCameras */
  public envChanged = new Subject<string>()

  public env: EnvInterface = {} as EnvInterface
  public host!: string
  public proxyHost!: string
  public webRoot!: string
  public formAuth = true
  public sessionTimeout = 28800
  public sessionTimeoutInactivityBased = false
  public uiVersion!: string
  public theme!: string
  public lightingMode!: 'auto' | 'light' | 'dark'
  public currentLightingMode!: 'auto' | 'light' | 'dark'
  public actualLightingMode!: 'light' | 'dark'
  public browserLightingMode!: 'light' | 'dark'
  public menuMode!: 'default' | 'freeze'
  public keepOrphans!: boolean
  public wallpaper!: string
  public serverTimeOffset = 0
  public rtl = false // set true if current translation is RLT
  public browserLang!: string // set by the browser language
  public onSettingsLoaded = this.settingsLoadedSubject.pipe(first())
  public settingsLoaded = false

  /**
   * Set while the very first settings load is failing and being retried, so the
   * app can show that it is waiting rather than nothing at all. Only the initial
   * load touches this - once the settings are in, it is never set again.
   */
  public readonly serverUnreachable = signal(false)
  public readonly themeList = [
    'orange',
    'red',
    'pink',
    'purple',
    'deep-purple',
    'indigo',
    'blue',
    'blue-grey',
    'cyan',
    'green',
    'teal',
    'grey',
    'brown',
  ]

  constructor() {
    void this.loadAppSettingsWithRetry()
  }

  public ngOnDestroy(): void {
    this.destroyed = true
  }

  /**
   * The first settings load, retried until it lands.
   *
   * Nothing in the app can render until it does: every route guard, the layout
   * and the login page all wait on `onSettingsLoaded`, which is a Subject that
   * only ever emits on success. A single failed request therefore used to leave
   * the app on a blank page for ever - no error, no retry, and no route
   * activated to render one.
   *
   * That is not an unlikely case. Refreshing the page while the UI restarts
   * after updating itself hits it every time, and the only way out was another
   * refresh once the server happened to be back.
   */
  private async loadAppSettingsWithRetry(): Promise<void> {
    for (let attempt = 0; !this.destroyed; attempt++) {
      try {
        await this.getAppSettings()
        this.serverUnreachable.set(false)
        return
      } catch (error) {
        // Only the first one: this retries for as long as the server is away,
        // and a line every five seconds would bury whatever else is in there.
        if (attempt === 0) {
          console.error('Could not load the app settings, retrying until the server answers...', error)
        }
        this.serverUnreachable.set(true)
        const delay = SettingsService.RETRY_DELAYS_MS[Math.min(attempt, SettingsService.RETRY_DELAYS_MS.length - 1)]
        await new Promise(resolve => setTimeout(resolve, delay))
      }
    }
  }

  public async getAppSettings() {
    const data = await this.$api.get('/auth/settings') as AppSettingsInterface
    this.formAuth = data.formAuth
    this.sessionTimeout = data.sessionTimeout
    this.sessionTimeoutInactivityBased = data.sessionTimeoutInactivityBased
    this.env = data.env
    this.host = data.host!
    this.proxyHost = data.proxyHost!
    this.webRoot = data.webRoot!
    this.lightingMode = data.lightingMode
    this.wallpaper = data.wallpaper
    this.setLightingMode(this.lightingMode, 'user')
    this.setTheme(data.theme)
    this.setMenuMode(data.menuMode)
    this.setKeepOrphans(data.keepOrphans)
    this.setTitle(this.env.homebridgeInstanceName)
    this.checkServerTime(data.serverTimestamp)
    this.setUiVersion(data.env.packageVersion)
    this.setLang(this.env.lang!)
    this.settingsLoaded = true
    this.settingsLoadedSubject.next(undefined)
    this.browserLang = this.$translate.getBrowserCultureLang()!
  }

  public setBrowserLightingMode(lighting: 'light' | 'dark') {
    this.browserLightingMode = lighting
    if (this.lightingMode === 'auto') {
      this.setLightingMode(lighting, 'browser')
    }
  }

  public setLightingMode(lightingMode: 'auto' | 'light' | 'dark', source: 'user' | 'browser') {
    if (source === 'user') {
      this.lightingMode = lightingMode
    }
    this.currentLightingMode = lightingMode
    this.actualLightingMode = this.currentLightingMode === 'auto'
      ? this.browserLightingMode
      : this.currentLightingMode
    if (this.theme) {
      this.setTheme(this.theme)
    }
  }

  public setTheme(theme: string) {
    // Default theme is deep-purple
    if (!theme || !this.themeList.includes(theme)) {
      theme = this.defaultTheme

      // Save the new property to the config file
      this.$api.patch('/config-editor/ui', { theme })
        .catch(error => console.error('Error saving setTheme:', error))
    }

    // Grab the body element
    const bodySelector = window.document.querySelector('body')!

    // Remove all existing theme classes
    bodySelector.classList.remove(`config-ui-x-${this.theme}`)
    bodySelector.classList.remove(`config-ui-x-dark-mode-${this.theme}`)

    // Set the new theme
    this.theme = theme
    if (this.actualLightingMode === 'dark') {
      bodySelector.classList.add(`config-ui-x-dark-mode-${this.theme}`)
      if (!bodySelector.classList.contains('dark-mode')) {
        bodySelector.classList.add('dark-mode')
      }
    } else {
      bodySelector.classList.add(`config-ui-x-${this.theme}`)
      if (bodySelector.classList.contains('dark-mode')) {
        bodySelector.classList.remove('dark-mode')
      }
    }

    // Update same-origin iframes
    const iframes = window.document.querySelectorAll('iframe')
    iframes.forEach((iframe, index) => {
      try {
        const iframeDoc = iframe.contentDocument
        if (iframeDoc) {
          const iframeBody = iframeDoc.body

          if (this.actualLightingMode === 'dark') {
            if (iframeBody.classList.contains(`config-ui-x-${this.theme}`)) {
              iframeBody.classList.remove(`config-ui-x-${this.theme}`)
            }
            if (!iframeBody.classList.contains(`config-ui-x-dark-mode-${this.theme}`)) {
              iframeBody.classList.add(`config-ui-x-dark-mode-${this.theme}`)
            }
            if (!iframeBody.classList.contains('dark-mode')) {
              iframeBody.classList.add('dark-mode')
            }
          } else {
            if (!iframeBody.classList.contains(`config-ui-x-${this.theme}`)) {
              iframeBody.classList.add(`config-ui-x-${this.theme}`)
            }
            if (iframeBody.classList.contains(`config-ui-x-dark-mode-${this.theme}`)) {
              iframeBody.classList.remove(`config-ui-x-dark-mode-${this.theme}`)
            }
            if (iframeBody.classList.contains('dark-mode')) {
              iframeBody.classList.remove('dark-mode')
            }
          }
        }
      } catch (e) {
        console.warn(`Iframe ${index}: Access denied (cross-origin?)`, { error: e, src: iframe.src })
      }
    })
  }

  public setMenuMode(value: 'default' | 'freeze') {
    this.menuMode = value
  }

  public setKeepOrphans(value: boolean) {
    this.keepOrphans = value
  }

  public setLang(lang: string) {
    // "Auto" is no language of its own. It comes as the word `auto` from the list in the settings, and as no language
    // at all from the server
    if (lang && lang !== 'auto') {
      this.$translate.use(lang)
      try {
        window.localStorage.setItem('uix.lang', lang)
      } catch {
        // Some private-browsing modes block localStorage writes; ignore.
      }
    } else {
      lang = 'auto'
      try {
        window.localStorage.removeItem('uix.lang')
      } catch {
        // ignored
      }
      // "Auto" follows the browser. Set it here too, not only when the app starts: the language may have been
      // another one until now (changed in the settings, or stored in this browser from an earlier choice)
      this.$translate.use(
        chooseStartupLanguage(this.$translate.getBrowserLang(), this.$translate.getBrowserCultureLang()) ?? 'en',
      )
    }
    this.env.lang = lang
  }

  public setItem(key: string, value: any) {
    if (this.forbiddenKeys.includes(key)) {
      return
    }
    (this as Record<string, any>)[key] = value
  }

  public setEnvItem(key: string, value: any) {
    // If the key contains a dot, we assume it's a nested property
    if (key.includes('.')) {
      const keys = key.split('.')
      let current: Record<string, any> = this.env
      for (let i = 0; i < keys.length - 1; i += 1) {
        if (this.forbiddenKeys.includes(keys[i])) {
          return
        }
        if (!current[keys[i]]) {
          current[keys[i]] = {}
        }
        current = current[keys[i]]
      }
      if (!this.forbiddenKeys.includes(keys.at(-1)!)) {
        current[keys.at(-1)!] = value
      }
    } else {
      (this.env as Record<string, any>)[key] = value
    }
    this.envChanged.next(key)
  }

  /**
   * Check to make sure the server time is roughly the same as the client time.
   * A warning is shown if the time difference is >= 8 hours.
   * @param timestamp
   */
  private checkServerTime(timestamp: string) {
    const serverTime = dayjs(timestamp)
    const diff = serverTime.diff(dayjs(), 'hour')
    this.serverTimeOffset = diff * 60 * 60
    if (diff >= 8 || diff <= -8) {
      // Clean up previous subscription if exists
      this.serverTimeToastCleanup$.next()

      const toast = this.$toastr.warning(
        this.$translate.instant('settings.datetime.incorrect'),
        this.$translate.instant('toast.title_warning'),
        {
          timeOut: 20000,
          tapToDismiss: false,
        },
      )

      toast.onTap
        .pipe(takeUntil(this.serverTimeToastCleanup$))
        .subscribe(() => {
          window.open('https://homebridge.io/w/JqTFs', '_blank')
        })
    }
  }

  private setUiVersion(version: string) {
    if (!this.uiVersion) {
      this.uiVersion = version
    }
  }

  private setTitle(title: string) {
    this.$title.setTitle(title || 'Homebridge')
  }

  public setPageTitle(pageTitle?: string) {
    const baseName = this.env.homebridgeInstanceName || 'Homebridge'
    if (pageTitle) {
      this.$title.setTitle(`${baseName} — ${pageTitle}`)
    } else {
      this.$title.setTitle(baseName)
    }
  }

  /**
   * Check if a specific feature is enabled based on feature flags
   * @param featureKey - The feature flag key to check
   * @returns true if the feature is enabled, false otherwise
   */
  public isFeatureEnabled(featureKey: string): boolean {
    return this.env.featureFlags?.[featureKey] ?? false
  }

  /**
   * Show the "changes saved — restart required" toast.
   *
   * Uses the accessible RestartToastComponent: an announced message plus a
   * focusable Restart button and Close button for keyboard/screen-reader users
   * (clicking elsewhere on the toast does nothing). Shared by the settings and
   * backup pages so both behave identically and stay accessible. The toast is a
   * singleton — repeat calls while one is already showing are no-ops.
   */
  public showRestartToast(): void {
    if (this.restartToastRef) {
      return
    }

    this.restartToastRef = this.$toastr.info(
      this.$translate.instant('settings.changes.saved'),
      this.$translate.instant('menu.hbrestart.title'),
      {
        toastComponent: RestartToastComponent,
        // Extra class so the cursor override (only the buttons are clickable,
        // not the whole toast) can be scoped to this toast — see toastr.scss.
        toastClass: 'ngx-toastr hb-restart-toast',
        timeOut: 0,
        tapToDismiss: false,
        disableTimeOut: true,
        positionClass: 'toast-bottom-right',
      },
    )

    this.restartToastRef.onHidden?.subscribe(() => {
      this.restartToastRef = null
    })
  }

  // Terminal configuration constants
  private readonly TERMINAL_DEFAULTS = {
    // An explicit stack: with xterm's bare `monospace` default, Safari measures
    // the cell width from a different face than it paints with, so the last
    // glyph on a full-width line is clipped (#3089)
    FONT_FAMILY: 'Menlo, Monaco, Consolas, \'DejaVu Sans Mono\', \'Liberation Mono\', monospace',
    FONT_SIZE: 13,
    FONT_WEIGHT: '400' as const,
    LINE_HEIGHT: 1.2,
    // xterm 6 scrolls in code and draws its own scrollbar, and keeps the bar's width free of text.
    // On a touch screen the bar is 12px, so the text runs right up to it; terminal.scss
    // then widens the part a finger can grab to 24px, over the text (#3125)
    TOUCH_SCROLLBAR_WIDTH: 12,
  } as const

  // A dark terminal sets only its background, so it draws xterm's own default text and selection, which the dark
  // foreground and selection here match for the log view. A light terminal is transparent over the white page.
  private readonly TERMINAL_COLORS = {
    DARK: {
      FULL_PAGE: '#000000',
      WIDGET: '#2b2b2b',
      FOREGROUND: '#ffffff',
      SELECTION: 'rgba(255, 255, 255, 0.3)',
    },
    LIGHT: {
      BACKGROUND: '#00000000',
      FOREGROUND: '#2b2b2b',
      CURSOR: '#d2d2d2',
      SELECTION: '#d2d2d2',
      PAGE: '#ffffff',
    },
  } as const

  /**
   * Get the effective terminal theme with override enforcement
   * CRITICAL: Terminal theme MUST be dark when main lighting mode is dark
   * This prevents light terminals in dark mode regardless of config settings
   * @returns 'dark' or 'light' - always 'dark' if actualLightingMode is 'dark'
   */
  public getEffectiveTerminalLightingMode(): 'dark' | 'light' {
    // HARD OVERRIDE: If user is in dark mode, terminal MUST be dark
    if (this.actualLightingMode === 'dark') {
      return 'dark'
    }

    // Only allow light terminal theme when in light mode
    return this.env.terminal?.lightingMode || 'dark'
  }

  /**
   * Get theme options for terminals
   * @param isWidget - Whether this is for a widget (uses #2b2b2b background in dark mode to match widget box)
   * @returns Object with theme and allowTransparency settings
   */
  public getTerminalThemeOptions(isWidget = false): { theme: any, allowTransparency: boolean } {
    const theme = this.getEffectiveTerminalLightingMode()

    if (theme === 'light') {
      return {
        theme: {
          background: this.TERMINAL_COLORS.LIGHT.BACKGROUND,
          foreground: this.TERMINAL_COLORS.LIGHT.FOREGROUND,
          cursor: this.TERMINAL_COLORS.LIGHT.CURSOR,
          selectionBackground: this.TERMINAL_COLORS.LIGHT.SELECTION,
        },
        allowTransparency: true,
      }
    }

    return {
      theme: {
        background: isWidget
          ? this.TERMINAL_COLORS.DARK.WIDGET
          : this.TERMINAL_COLORS.DARK.FULL_PAGE,
      },
      allowTransparency: false,
    }
  }

  /**
   * The colors the log view draws its text in, for the effective terminal lighting, from the same table as the
   * terminals' own: the default text, the selection, and the background behind the text, which an inverse run draws its
   * text in and against which colored text is measured.
   * @param isWidget - Whether this is for a widget (whose dark box is #2b2b2b, as for a terminal in a widget)
   * @returns the background, foreground and selection as CSS colors
   */
  public getLogViewColors(isWidget = false): LogViewColors {
    if (this.getEffectiveTerminalLightingMode() === 'light') {
      return {
        background: this.TERMINAL_COLORS.LIGHT.PAGE,
        foreground: this.TERMINAL_COLORS.LIGHT.FOREGROUND,
        selection: this.TERMINAL_COLORS.LIGHT.SELECTION,
      }
    }
    return {
      background: isWidget
        ? this.TERMINAL_COLORS.DARK.WIDGET
        : this.TERMINAL_COLORS.DARK.FULL_PAGE,
      foreground: this.TERMINAL_COLORS.DARK.FOREGROUND,
      selection: this.TERMINAL_COLORS.DARK.SELECTION,
    }
  }

  /** Whether the main way of pointing is a finger, as on a phone or a tablet. */
  private isTouchScreen(): boolean {
    return window.matchMedia?.('(pointer: coarse)').matches ?? false
  }

  /**
   * The font the terminals and the log view show their text in, with the size and weight from the terminal settings.
   * @returns the font family, line height, size in pixels and weight
   */
  public getTerminalFont(): TerminalFont {
    return {
      family: this.TERMINAL_DEFAULTS.FONT_FAMILY,
      lineHeight: this.TERMINAL_DEFAULTS.LINE_HEIGHT,
      size: this.env.terminal?.fontSize || this.TERMINAL_DEFAULTS.FONT_SIZE,
      weight: this.env.terminal?.fontWeight || this.TERMINAL_DEFAULTS.FONT_WEIGHT,
    }
  }

  /**
   * Get terminal options with global font settings applied
   * @param overrides - Optional overrides for terminal options
   * @param isWidget - Whether this is for a widget (uses #2b2b2b background in dark mode to match widget box)
   * @returns ITerminalOptions with fontSize and fontWeight from global settings
   */
  public getTerminalOptions(overrides?: Partial<ITerminalOptions>, isWidget = false): ITerminalOptions {
    const themeOptions = this.getTerminalThemeOptions(isWidget)
    const font = this.getTerminalFont()
    return {
      fontFamily: font.family,
      fontSize: font.size,
      fontWeight: font.weight,
      lineHeight: font.lineHeight,
      theme: themeOptions.theme,
      allowTransparency: themeOptions.allowTransparency,
      // A dark terminal lightens text that is too dark to read on it, such as red and blue, as the log view does
      // (`terminal-contrast.ts`). A light terminal is see-through, so xterm does not know the white page behind it
      ...(this.getEffectiveTerminalLightingMode() === 'dark' && { minimumContrastRatio: DARK_TEXT_CONTRAST }),
      screenReaderMode: true,
      ...(this.isTouchScreen() && {
        scrollbar: { width: this.TERMINAL_DEFAULTS.TOUCH_SCROLLBAR_WIDTH },
      }),
      ...overrides,
    } as ITerminalOptions
  }
}
