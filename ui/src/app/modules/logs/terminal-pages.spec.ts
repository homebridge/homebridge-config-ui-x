import type { FakeSettings } from '@/testing'

import { ChangeDetectorRef, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideRouter } from '@angular/router'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslateService } from '@ngx-translate/core'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LogService } from '@/app/core/utilities/log.service'
import { TerminalNavigationGuardService } from '@/app/core/utilities/terminal-navigation-guard.service'
import { TerminalService } from '@/app/core/utilities/terminal.service'
import { LogsComponent } from '@/app/modules/logs/logs.component'
import { TerminalComponent } from '@/app/modules/platform-tools/terminal/terminal.component'
import { expectMenuKeys, expectOneLineHeader, makeAuth, makeSettings, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * A stand-in for the log service. The source filter's signals behave as the
 * service keeps them, so the picker can be driven through the fake and checked
 * on screen, and the log view on the page draws whatever `updates` sends.
 */
function fakeLogService() {
  const selectedSources = signal<ReadonlySet<string>>(new Set())
  return {
    startLog: vi.fn(),
    updates: new Subject(),
    setSearchFilter: vi.fn(),
    clearSearchFilter: vi.fn(),
    downloadLogFile: vi.fn(async () => undefined),
    truncateLogFile: vi.fn(async () => undefined),
    sources: signal<readonly string[]>([]),
    selectedSources,
    toggleSourceFilter: vi.fn((source: string) => {
      const sources = new Set(selectedSources())
      if (!sources.delete(source)) {
        sources.add(source)
      }
      selectedSources.set(sources)
    }),
    clearSourceFilter: vi.fn(() => selectedSources.set(new Set())),
  }
}

/**
 * The full-screen pages that show a terminal's output: the Homebridge log, and
 * the shell.
 *
 * Neither draws the output itself - the log page holds the log view, which
 * draws what the log service sends, and the shell page hands a target element
 * to a service that owns the xterm instance - so what is actually under test is
 * the surrounding behavior: which body classes are set so the page is not
 * briefly white on a black log, the fade timings that `canDeactivate` waits
 * for, and (on the log page) the three-character minimum on the search box.
 *
 * The services are faked: everything these pages do goes through a handful of
 * their methods.
 */
describe('the terminal pages', () => {
  let settings: FakeSettings
  let log: ReturnType<typeof fakeLogService>
  let terminal: Record<string, ReturnType<typeof vi.fn>>
  let navigationGuard: { canDeactivate: ReturnType<typeof vi.fn>, handleBeforeUnload: ReturnType<typeof vi.fn> }

  /**
   * Build one of the two pages.
   * @param type - the page component
   * @param options - how to set the page up
   * @param options.settings - settings service overrides
   * @param options.arrange - runs on the freshly built fakes before creation
   */
  async function open<T>(type: new (...args: any[]) => T, options: {
    settings?: Parameters<typeof makeSettings>[0]
    arrange?: () => void
  } = {}) {
    TestBed.resetTestingModule()
    settings = makeSettings(options.settings)
    log = fakeLogService()
    terminal = {
      startTerminal: vi.fn(),
      reconnectTerminal: vi.fn(),
      destroyTerminal: vi.fn(),
      detachTerminal: vi.fn(),
      destroyPersistentSession: vi.fn(async () => undefined),
      activateTerminal: vi.fn(),
      isTerminalReady: vi.fn(() => false),
      hasActiveSession: vi.fn(() => false),
      onTouchStart: vi.fn(),
      onTouchEnd: vi.fn(),
    }
    navigationGuard = {
      canDeactivate: vi.fn(async () => true),
      handleBeforeUnload: vi.fn(),
    }

    TestBed.configureTestingModule({
      imports: [type],
      providers: [
        provideRouter([]),
        provideTestTranslate(),
        provideFakes({
          settings,
          auth: makeAuth(),
          toastr: toastrStub(),
        }),
        { provide: TerminalService, useValue: terminal },
        { provide: TerminalNavigationGuardService, useValue: navigationGuard },
      ],
    })
    // The log page provides its own log service, and TestBed replaces a component's own provider only in a component
    // the testing module imports, so the page is imported above and the fake replaces its provider.
    TestBed.overrideProvider(LogService, { useValue: log })

    options.arrange?.()

    const fixture = TestBed.createComponent(type as any)
    fixture.detectChanges()
    await fixture.whenStable()

    return { fixture, page: fixture.componentInstance as T }
  }

  /**
   * Let the pending animation-frame callbacks run.
   *
   * The browser stub drives `requestAnimationFrame` off the timer queue, so a
   * frame callback scheduled in `ngOnInit` has not fired by the time
   * `whenStable` returns.
   */
  function flushFrames(): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, 0))
  }

  /** The classes currently on the body element. */
  function bodyClasses(): string[] {
    return [...document.body.classList]
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('the log page', () => {
    it('names itself in the page title', async () => {
      await open(LogsComponent)

      expect(settings.setPageTitle).toHaveBeenCalledWith('menu.linux.label_logs')
    })

    it('starts the log with nothing filtered', async () => {
      await open(LogsComponent)

      expect(log.startLog).toHaveBeenCalledWith()
    })

    it('shows the log in the log view, inside the element that fades', async () => {
      const { fixture } = await open(LogsComponent)

      // `canDeactivate` fades `#log-output`, so the log has to be inside it.
      expect(fixture.nativeElement.querySelector('#log-output app-log-view')).not.toBeNull()
    })

    it('paints the page black behind a dark terminal', async () => {
      await open(LogsComponent)

      // Without this the page flashes white around a black terminal while the
      // route loads
      expect(bodyClasses()).toContain('bg-black')
    })

    it('paints the page white behind a light terminal', async () => {
      await open(LogsComponent, {
        settings: {
          actualLightingMode: 'light',
          env: {
            terminal: { lightingMode: 'light' },
          } as any,
        },
      })

      expect(bodyClasses()).toContain('bg-white')
      expect(bodyClasses()).not.toContain('bg-black')
    })

    it('eases the change only when a light theme meets a dark terminal', async () => {
      await open(LogsComponent, {
        settings: { actualLightingMode: 'light' },
      })

      // The jarring case: the rest of the app is light and this page is black
      expect(bodyClasses()).toContain('theme-transition')
    })

    it('does not ease the change when the app is already dark', async () => {
      await open(LogsComponent, {
        settings: { actualLightingMode: 'dark' },
      })

      expect(bodyClasses()).not.toContain('theme-transition')
    })
  })

  describe('searching the log', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    it('treats one or two characters as not yet a search', async () => {
      const { page } = await open(LogsComponent)

      expect(page.searchInputInvalid).toBe(false)

      page.form.setValue({ query: 'ab' })
      // A one or two character filter would match nearly every line, and
      // filtering the whole buffer is not free
      expect(page.searchInputInvalid).toBe(true)

      page.form.setValue({ query: 'abc' })
      expect(page.searchInputInvalid).toBe(false)
    })

    it('says in the search bar how many characters a search needs', async () => {
      const { fixture, page } = await open(LogsComponent)
      const render = () => {
        fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
        fixture.detectChanges()
      }
      const element: HTMLElement = fixture.nativeElement
      TestBed.inject(TranslateService).setTranslation('en', { 'users.password_min_length': 'At least {{count}} characters' })
      page.showSearchBar.set(true)
      render()
      const text = () => element.querySelector('#logs-search-error')?.textContent.trim()

      // The place for the text is there from the start, so a screen reader hears the text come up
      expect(text()).toBe('')
      expect(element.querySelector('#logs-search-error')?.getAttribute('aria-live')).toBe('polite')
      expect(element.querySelector('#logs-search')?.getAttribute('aria-describedby')).toBe('logs-search-error')

      page.form.setValue({ query: 'ab' })
      render()
      expect(text()).toBe('At least 3 characters')

      // The number in the text is the number the check uses
      page.form.setValue({ query: 'abc' })
      render()
      expect(text()).toBe('')
    })

    it('searches by itself once there is enough to go on', async () => {
      const { page } = await open(LogsComponent)

      page.form.setValue({ query: 'homebridge' })
      await vi.advanceTimersByTimeAsync(500)

      expect(log.setSearchFilter).toHaveBeenCalledWith('homebridge')
      expect(page.showExitButton()).toBe(true)
    })

    it('waits for the user to stop typing', async () => {
      const { page } = await open(LogsComponent)

      page.form.setValue({ query: 'home' })
      page.form.setValue({ query: 'homebridge' })
      await vi.advanceTimersByTimeAsync(500)

      // Every keystroke would otherwise re-filter the entire scrollback
      expect(log.setSearchFilter).toHaveBeenCalledTimes(1)
      expect(log.setSearchFilter).toHaveBeenCalledWith('homebridge')
    })

    it('trims what the user typed, in the box as well as the filter', async () => {
      const { page } = await open(LogsComponent)

      page.form.setValue({ query: '  homebridge  ' })
      await vi.advanceTimersByTimeAsync(500)

      expect(log.setSearchFilter).toHaveBeenCalledWith('homebridge')
      // Written back without re-triggering the subscription, or this would loop
      expect(page.form.value.query).toBe('homebridge')
    })

    it('clears an active search when the query gets too short', async () => {
      const { page } = await open(LogsComponent)
      page.form.setValue({ query: 'homebridge' })
      await vi.advanceTimersByTimeAsync(500)

      page.form.setValue({ query: 'ho' })
      await vi.advanceTimersByTimeAsync(500)

      expect(log.clearSearchFilter).toHaveBeenCalled()
      expect(page.showExitButton()).toBe(false)
    })

    it('does not clear a search that was never running', async () => {
      const { page } = await open(LogsComponent)

      page.form.setValue({ query: 'ho' })
      await vi.advanceTimersByTimeAsync(500)

      // Nothing was filtered, so there is nothing to clear
      expect(log.clearSearchFilter).not.toHaveBeenCalled()
    })

    it('searches on enter when the query is long enough', async () => {
      const { page } = await open(LogsComponent)

      page.onSubmit({ query: '  homebridge ' })

      expect(log.setSearchFilter).toHaveBeenCalledWith('homebridge')
      expect(page.showExitButton()).toBe(true)
    })

    it('clears the box on enter when the query is too short', async () => {
      const { page } = await open(LogsComponent)

      page.onSubmit({ query: 'ho' })

      // Enter with an unusable query means show me everything, not nothing
      expect(page.form.value.query).toBe('')
      expect(log.clearSearchFilter).toHaveBeenCalled()
      expect(page.showExitButton()).toBe(false)
    })

    it('closes the search bar on enter with an empty box', async () => {
      const { page } = await open(LogsComponent)
      page.showSearch()

      page.onSubmit({ query: '' })

      expect(page.showSearchBar()).toBe(false)
    })

    it('opens the search bar and focuses it', async () => {
      const { fixture, page } = await open(LogsComponent)

      page.showSearch()
      fixture.detectChanges()
      await vi.advanceTimersByTimeAsync(10)

      expect(page.showSearchBar()).toBe(true)
      expect(document.activeElement).toBe(page.searchInput()?.nativeElement)
    })

    it('clears the filter when the search bar is closed again', async () => {
      const { page } = await open(LogsComponent)
      page.showSearch()
      page.form.setValue({ query: 'homebridge' })
      await vi.advanceTimersByTimeAsync(500)

      page.showSearch()

      // Leaving the filter running with the box hidden would look like the log
      // had stopped receiving lines
      expect(page.showSearchBar()).toBe(false)
      expect(page.form.value.query).toBe('')
      expect(log.clearSearchFilter).toHaveBeenCalled()
    })

    it('clears the search from the exit button', async () => {
      const { page } = await open(LogsComponent)
      page.form.setValue({ query: 'homebridge' })
      await vi.advanceTimersByTimeAsync(500)

      page.onClearSearch()

      expect(page.form.value.query).toBe('')
      expect(page.showExitButton()).toBe(false)
      expect(log.clearSearchFilter).toHaveBeenCalled()
    })

    it('shows search as switched on while the search bar is open', async () => {
      // The same on look as Manage Layout on the status page
      const { fixture, page } = await open(LogsComponent)
      const search = fixture.nativeElement.querySelector('.logs-search-button') as HTMLButtonElement
      expect(search.classList).not.toContain('active')

      page.showSearch()
      fixture.detectChanges()

      expect(search.classList).toContain('active')
      expect(search.getAttribute('aria-expanded')).toBe('true')
    })

    it('points the search button at the search bar only while it is open', async () => {
      // Pointing at a bar that is not on the page would confuse a screen reader
      const { fixture, page } = await open(LogsComponent)
      const search = fixture.nativeElement.querySelector('.logs-search-button') as HTMLButtonElement
      expect(search.hasAttribute('aria-controls')).toBe(false)

      page.showSearch()
      fixture.detectChanges()

      expect(search.getAttribute('aria-controls')).toBe('logs-search-region')
      expect(fixture.nativeElement.querySelector('#logs-search-region')).not.toBeNull()
    })

    it('closes the search tooltip when clicked, so it does not cover the search bar that opens under it', async () => {
      const { fixture } = await open(LogsComponent)
      const button = fixture.debugElement.query(By.css('.logs-search-button'))
      const tip = button.injector.get(NgbTooltip)
      // Shown by the hover just before the click. No fade, so it closes at once
      tip.animation = false
      tip.open()
      expect(tip.isOpen()).toBe(true)

      ;(button.nativeElement as HTMLButtonElement).click()

      expect(tip.isOpen()).toBe(false)
    })

    it('hands the download and truncate buttons to the service', async () => {
      const { page } = await open(LogsComponent)

      await page.downloadLogFile()
      await page.truncateLogFile()

      // Both need a confirmation the service owns, so the page must not
      // reimplement either
      expect(log.downloadLogFile).toHaveBeenCalled()
      expect(log.truncateLogFile).toHaveBeenCalled()
    })
  })

  describe('the header buttons', () => {
    /** The header button with this aria label. */
    function headerButton(fixture: { nativeElement: HTMLElement }, label: string): HTMLButtonElement {
      return [
        ...fixture.nativeElement.querySelectorAll<HTMLButtonElement>('.col-auto.text-end button.btn'),
      ]
        .find(button => button.getAttribute('aria-label') === label)!
    }

    it('joins search with filter, and download with clear', async () => {
      // Search and filter change what the log shows; download and clear act on
      // the log file
      const { fixture } = await open(LogsComponent)
      const groups: HTMLElement[] = [
        ...fixture.nativeElement.querySelectorAll('.col-auto.text-end > .btn-group'),
      ]
      expect(groups.length).toBe(2)
      expect(groups.map(group => group.getAttribute('role'))).toEqual(['group', 'group'])

      const filter = fixture.nativeElement.querySelector('#logs-sources-toggle') as HTMLButtonElement
      expect(groups[0].contains(headerButton(fixture, 'form.search'))).toBe(true)
      expect(groups[0].contains(filter)).toBe(true)
      expect(groups[1].contains(headerButton(fixture, 'form.button_download'))).toBe(true)
      expect(groups[1].contains(headerButton(fixture, 'form.button_delete'))).toBe(true)
    })

    it('keeps the header buttons on one line, letting the title shrink instead', async () => {
      // Four buttons did not fit beside the title on a phone, and the last one
      // dropped onto a second line
      const { fixture } = await open(LogsComponent)

      expectOneLineHeader(fixture.nativeElement)
    })
  })

  describe('filtering the log by plugin', () => {
    /** The picker's items, in order, as a screen reader would list them. */
    function items(fixture: { nativeElement: HTMLElement }): HTMLButtonElement[] {
      return [
        ...fixture.nativeElement.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]'),
      ]
    }

    function toggle(fixture: { nativeElement: HTMLElement }): HTMLButtonElement {
      return fixture.nativeElement.querySelector<HTMLButtonElement>('#logs-sources-toggle')!
    }

    it('lists every source the log service has read, after the reset', async () => {
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })

      expect(items(fixture).map(item => item.textContent!.trim())).toEqual(['logs.all_plugins', 'Homebridge', 'Kitchen'])
      // Nothing is selected, so every source shows
      expect(items(fixture).map(item => item.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    })

    it('toggles a source from its item', async () => {
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })

      items(fixture)[2].click()
      fixture.detectChanges()

      expect(log.toggleSourceFilter).toHaveBeenCalledWith('Kitchen')
      expect(items(fixture).map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true'])
    })

    it('shows no count badge on the button when sources are picked, while its label still says how many', async () => {
      // The same as the Accessories Filters button
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Hallway', 'Homebridge', 'Kitchen']),
      })
      expect(toggle(fixture).querySelector('.badge')).toBeNull()
      expect(toggle(fixture).getAttribute('aria-label')).toBe('logs.filter_plugins')

      log.toggleSourceFilter('Kitchen')
      log.toggleSourceFilter('Hallway')
      fixture.detectChanges()

      expect(toggle(fixture).querySelector('.badge')).toBeNull()
      expect(toggle(fixture).getAttribute('aria-label')).toBe('logs.filter_plugins_active')
    })

    it('shows the filter as switched on while a source is picked', async () => {
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })
      expect(toggle(fixture).classList).not.toContain('active')

      log.toggleSourceFilter('Kitchen')
      fixture.detectChanges()

      expect(toggle(fixture).classList).toContain('active')
    })

    it('shows every source again from the reset', async () => {
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })
      log.toggleSourceFilter('Kitchen')
      fixture.detectChanges()

      items(fixture)[0].click()
      fixture.detectChanges()

      expect(log.clearSourceFilter).toHaveBeenCalled()
      expect(toggle(fixture).querySelector('.badge')).toBeNull()
      expect(items(fixture)[0].getAttribute('aria-checked')).toBe('true')
    })

    it('looks like the other header menus: a section title, a tick column, and long names cut short', async () => {
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })
      const menu = fixture.nativeElement.querySelector('.logs-sources-menu') as HTMLElement

      expect(menu.classList).toContain('hb-menu')
      expect(menu.querySelector('.hb-menu-section-title')!.textContent!.trim()).toBe('menu.label_plugins')
      for (const item of items(fixture)) {
        expect(item.classList).toContain('hb-menu-option')
        expect(item.querySelector('.hb-menu-check')).not.toBeNull()
      }
      // The full name is still there on hover when "…" cuts it short
      expect(items(fixture)[1].querySelector('.hb-menu-label')!.getAttribute('title')).toBe('Homebridge')
    })

    it('moves through the menu with the arrow keys', async () => {
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })
      toggle(fixture).click()
      fixture.detectChanges()
      expectMenuKeys(fixture.nativeElement.querySelector('.logs-sources-menu.show'))
    })

    it('hides the filter tooltip while its menu is open, so it does not cover the menu', async () => {
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })
      const tip = fixture.debugElement.query(By.css('#logs-sources-toggle')).injector.get(NgbTooltip)
      // Shown by the hover just before the click. No fade, so it closes at once
      tip.animation = false
      tip.open()
      expect(tip.isOpen()).toBe(true)

      toggle(fixture).click()
      fixture.detectChanges()

      expect(tip.isOpen()).toBe(false)
      expect(tip.disableTooltip).toBe(true)
    })

    it('keeps the menu open while sources are picked', async () => {
      // Picking several sources one after another would otherwise mean opening
      // the menu again for each one
      const { fixture } = await open(LogsComponent, {
        arrange: () => log.sources.set(['Homebridge', 'Kitchen']),
      })
      const menu = fixture.nativeElement.querySelector('.logs-sources-menu') as HTMLElement
      toggle(fixture).click()
      fixture.detectChanges()
      expect(menu.classList).toContain('show')

      const item = items(fixture)[2]
      item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      item.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      item.click()
      await new Promise(resolve => setTimeout(resolve, 0))
      fixture.detectChanges()

      expect(menu.classList).toContain('show')
    })
  })

  describe('leaving a terminal page', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    /**
     * ⚠️ The log page and the shell page carry **their own copies** of this
     * transition logic, so the cases below run against both. A fix applied to one
     * and not the other is exactly the kind of drift this catches.
     */
    const PAGES: Array<[string, new (...args: any[]) => { canDeactivate: (nextUrl?: string) => Promise<boolean> | boolean }]> = [
      ['the log page', LogsComponent],
      ['the shell page', TerminalComponent],
    ]

    it.each(PAGES)('%s goes immediately when there is no theme change to ease', async (_name, type) => {
      const { page } = await open(type, {
        settings: { actualLightingMode: 'dark' },
      })

      await expect(page.canDeactivate()).resolves.toBe(true)

      // The background colours have to go, or the next page inherits them
      expect(bodyClasses()).not.toContain('bg-black')
      expect(bodyClasses()).not.toContain('bg-white')
    })

    it.each(PAGES)('%s waits for both animations before navigating away', async (_name, type) => {
      const { page } = await open(type, {
        settings: { actualLightingMode: 'light' },
      })
      let settled = false
      void Promise.resolve(page.canDeactivate('/plugins')).then(() => {
        settled = true
      })

      await vi.advanceTimersByTimeAsync(250)
      // The terminal has faded but the page is still black
      expect(settled).toBe(false)
      expect(bodyClasses()).not.toContain('bg-black')

      await vi.advanceTimersByTimeAsync(250)
      expect(settled).toBe(true)
    })

    it.each(PAGES)('%s leaves the background alone when the next page is also a terminal', async (_name, type) => {
      const { page } = await open(type, {
        settings: { actualLightingMode: 'light' },
      })

      const done = Promise.resolve(page.canDeactivate('/platform-tools/terminal'))
      await vi.advanceTimersByTimeAsync(250)
      await expect(done).resolves.toBe(true)

      // Fading the page back to white only to blacken it again would flash
      expect(bodyClasses()).toContain('bg-black')
    })

    it.each(PAGES)('%s keeps the background when going to the other terminal page', async (_name, type) => {
      const { page } = await open(type, {
        settings: { actualLightingMode: 'light' },
      })

      const done = Promise.resolve(page.canDeactivate('/logs'))
      await vi.advanceTimersByTimeAsync(250)
      await expect(done).resolves.toBe(true)

      expect(bodyClasses()).toContain('bg-black')
    })

    it('hides the search bar before fading, to avoid a mismatched strip', async () => {
      const { page } = await open(LogsComponent, {
        settings: { actualLightingMode: 'light' },
      })
      page.showSearch()

      const done = page.canDeactivate('/plugins')
      expect(page.showSearchBar()).toBe(false)

      await vi.advanceTimersByTimeAsync(500)
      await done
    })

    it('stays on the shell when the guard refuses', async () => {
      const { page } = await open(TerminalComponent, {
        arrange: () => {
          navigationGuard.canDeactivate = vi.fn(async () => false)
        },
      })

      await expect(page.canDeactivate('/plugins')).resolves.toBe(false)

      // A running command would be killed, so the guard's answer wins before any
      // of the theme handling runs
      expect(bodyClasses()).toContain('bg-black')
    })
  })

  describe('the shell page', () => {
    it('names itself in the page title', async () => {
      await open(TerminalComponent)

      expect(settings.setPageTitle).toHaveBeenCalledWith('menu.linux.label_terminal')
    })

    it('starts a fresh session by default', async () => {
      await open(TerminalComponent)

      expect(terminal.startTerminal).toHaveBeenCalled()
      expect(terminal.reconnectTerminal).not.toHaveBeenCalled()
    })

    it('asks for screen reader mode, unlike the log page', async () => {
      await open(TerminalComponent)

      // This terminal is typed into, so its hidden textarea is the input the
      // user is actually using
      expect(settings.getTerminalOptions).toHaveBeenCalledWith({ screenReaderMode: true })
    })

    it('reconnects to a session that is being kept alive', async () => {
      await open(TerminalComponent, {
        settings: {
          env: {
            terminal: { persistence: true },
          } as any,
        },
        arrange: () => {
          terminal.hasActiveSession = vi.fn(() => true)
        },
      })

      // With persistence on, the command the user left running is still going
      expect(terminal.reconnectTerminal).toHaveBeenCalled()
      expect(terminal.startTerminal).not.toHaveBeenCalled()
    })

    it('throws away a leftover session when persistence is off', async () => {
      await open(TerminalComponent, {
        arrange: () => {
          terminal.hasActiveSession = vi.fn(() => true)
        },
      })

      // The setting may have been switched off while a session was open, and
      // leaving it running would hold a shell on the server forever
      expect(terminal.destroyPersistentSession).toHaveBeenCalled()
      expect(terminal.startTerminal).toHaveBeenCalled()
    })

    it('clears an existing terminal before starting another', async () => {
      await open(TerminalComponent, {
        arrange: () => {
          terminal.isTerminalReady = vi.fn(() => true)
        },
      })

      // Revisiting the page otherwise stacks a second set of event handlers on
      // the same element
      expect(terminal.destroyTerminal).toHaveBeenCalled()
    })

    it('keeps the session alive on the way out when persistence is on', async () => {
      await open(TerminalComponent, {
        settings: {
          env: {
            terminal: { persistence: true },
          } as any,
        },
      })

      TestBed.resetTestingModule()

      expect(terminal.detachTerminal).toHaveBeenCalled()
      expect(terminal.destroyPersistentSession).not.toHaveBeenCalled()
    })

    it('ends the session on the way out when persistence is off', async () => {
      await open(TerminalComponent)

      TestBed.resetTestingModule()

      expect(terminal.destroyPersistentSession).toHaveBeenCalled()
      expect(terminal.detachTerminal).not.toHaveBeenCalled()
    })

    it('leaves no body classes behind', async () => {
      await open(TerminalComponent, {
        settings: { actualLightingMode: 'light' },
      })
      expect(bodyClasses()).toContain('bg-black')

      TestBed.resetTestingModule()

      // Navigating away from a crash or a hard route change skips canDeactivate,
      // so teardown has to clean up too
      expect(bodyClasses()).not.toContain('bg-black')
      expect(bodyClasses()).not.toContain('theme-transition')
    })

    it('wakes the terminal up when the user comes back to it', async () => {
      await open(TerminalComponent)
      // The page focuses the terminal once on init through a frame callback;
      // let that land before counting, or it is mistaken for the wake-up
      await flushFrames()
      terminal.isTerminalReady = vi.fn(() => true)
      terminal.activateTerminal.mockClear()

      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise(resolve => setTimeout(resolve, 0))

      // Switching browser tabs loses focus, and a terminal you have to click
      // before typing feels broken
      expect(terminal.activateTerminal).toHaveBeenCalled()
    })

    it('stops listening for tab changes once the page is gone', async () => {
      await open(TerminalComponent)
      await flushFrames()

      TestBed.resetTestingModule()
      terminal.activateTerminal.mockClear()
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise(resolve => setTimeout(resolve, 0))

      expect(terminal.activateTerminal).not.toHaveBeenCalled()
    })

    it('lets the guard decide about closing the browser tab', async () => {
      const { page } = await open(TerminalComponent)
      const event = new Event('beforeunload') as BeforeUnloadEvent

      page.onBeforeUnload(event)

      expect(navigationGuard.handleBeforeUnload).toHaveBeenCalledWith(event)
    })

    it.each([
      ['onTouchStart', 'onTouchStart'],
      ['onTouchEnd', 'onTouchEnd'],
    ])('hands %s to the terminal, which decides scroll from select', async (method, delegate) => {
      // ⚠️ Without these the terminal cannot be scrolled on a phone at all: the
      // service is what tells a drag-to-scroll apart from a drag-to-select
      const { page } = await open(TerminalComponent)
      const event = { touches: [] } as unknown as TouchEvent

      ;(page as any)[method](event)

      expect(terminal[delegate]).toHaveBeenCalledWith(event)
    })

    it('redraws the terminal when the window is resized', async () => {
      // xterm sizes itself in character cells, so it has to be told to re-measure
      // or the output keeps wrapping to the old width
      const { page } = await open(TerminalComponent)
      const resized = vi.fn()
      ;(page as any).resizeEvent.subscribe(resized)

      page.onWindowResize()

      expect(resized).toHaveBeenCalled()
    })

    /**
     * The full-page terminal's own copy of the live-region patch.
     *
     * ⚠️ **This is the third copy of these rules** — the shell widget and the
     * plugin install log each have their own. xterm asks for `assertive`, which
     * interrupts a screen reader for every line of output, so all three quieten it
     * and any one of them can be fixed without the others.
     */
    describe('what a screen reader hears', () => {
      it('quietens the live region xterm sets up', async () => {
        vi.useFakeTimers()
        const { page } = await open(TerminalComponent)
        const host = (page as any).termTarget()?.nativeElement as HTMLElement
        const live = document.createElement('div')
        live.setAttribute('aria-live', 'assertive')
        host.append(live)

        await vi.advanceTimersByTimeAsync(0)

        expect(live.getAttribute('aria-live')).toBe('polite')
        expect(live.getAttribute('role')).toBe('status')
        expect(live.getAttribute('aria-atomic')).toBe('true')
        vi.useRealTimers()
      })

      it('copes with xterm not having built one yet', async () => {
        // The patch runs on a timer that can beat the terminal into existence
        vi.useFakeTimers()
        await open(TerminalComponent)

        await expect(vi.advanceTimersByTimeAsync(0)).resolves.not.toThrow()
        vi.useRealTimers()
      })
    })

    it('activates the terminal when clicked', async () => {
      const { page } = await open(TerminalComponent)
      terminal.activateTerminal.mockClear()

      page.onClick()
      page.onWindowFocus()

      expect(terminal.activateTerminal).toHaveBeenCalledTimes(2)
    })
  })
})
