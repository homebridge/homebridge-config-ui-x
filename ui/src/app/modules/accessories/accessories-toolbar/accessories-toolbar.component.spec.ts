import type { AccessoryFilterState } from '@/app/core/accessories/filters/accessory-filters'
import type { ComponentFixture } from '@angular/core/testing'

import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { NgbDropdown } from '@ng-bootstrap/ng-bootstrap/dropdown'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslateService } from '@ngx-translate/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildBatteryIndex } from '@/app/core/accessories/filters/accessory-battery'
import { DEFAULT_FILTER_STATE } from '@/app/core/accessories/filters/accessory-filters'
import { KioskStartComponent } from '@/app/modules/kiosk/kiosk-start/kiosk-start.component'
import { expectMenuKeys } from '@/testing'
import { provideTestTranslate } from '@/testing/providers'

import { AccessoriesToolbarComponent } from './accessories-toolbar.component'

/**
 * The filter, grouping and sort controls on the accessories page.
 *
 * The toolbar holds no state: each test sets the filter as an input and checks
 * what it emits.
 */
describe('accessoriesToolbarComponent', () => {
  let modal: { open: ReturnType<typeof vi.fn> }
  let fixture: ComponentFixture<AccessoriesToolbarComponent>

  /** A service the toolbar can count. Matches the shape the accessories page passes it. */
  function service(uniqueId: string, overrides: Record<string, unknown> = {}): any {
    return {
      uniqueId,
      serviceName: uniqueId,
      customName: uniqueId,
      type: 'Switch',
      hidden: false,
      onDashboard: false,
      instance: { username: '0E:11:11:11:11:11', name: 'Homebridge' },
      ...overrides,
    }
  }

  const rooms = [
    {
      name: 'Kitchen',
      services: [
        service('kettle', { customName: 'Kettle' }),
        service('ceiling', { type: 'Lightbulb', customName: 'Ceiling' }),
        service('counter', {
          type: 'Lightbulb',
          customName: 'Counter',
          instance: { username: 'BB:22', name: 'Hue' },
        }),
      ],
    },
    {
      name: 'Office',
      services: [
        service('hidden', { hidden: true, type: 'Switch' }),
      ],
    },
  ]

  /**
   * Build the toolbar with the given inputs.
   * @param filter - the filter the toolbar shows
   * @param options - the other inputs
   * @param options.shown - accessories in the result
   * @param options.total - accessories on the page
   */
  function setup(filter: Partial<AccessoryFilterState> = {}, options: { shown?: number, total?: number } = {}) {
    fixture = TestBed.createComponent(AccessoriesToolbarComponent)
    fixture.componentRef.setInput('variant', 'actions')
    fixture.componentRef.setInput('filter', {
      ...DEFAULT_FILTER_STATE,
      ...filter,
    })
    fixture.componentRef.setInput('rooms', rooms)
    fixture.componentRef.setInput('bridges', ['Homebridge', 'Hue'])
    fixture.componentRef.setInput('batteryIndex', buildBatteryIndex(rooms.flatMap(room => room.services)))
    fixture.componentRef.setInput('shown', options.shown ?? 2)
    fixture.componentRef.setInput('total', options.total ?? 3)
    fixture.detectChanges()

    return fixture.componentInstance
  }

  /** The option rows in the Filters dropdown: the top-level options, or the subcategories */
  function rows(subcategory = false): HTMLButtonElement[] {
    const row = subcategory ? '.accessories-suboption' : ':not(.accessories-suboption)'
    return [
      ...document.querySelectorAll<HTMLButtonElement>(`.accessories-filters-menu button.accessories-menu-option${row}`),
    ]
  }

  /** The text of an option row, its label and count (the check column is empty when unticked) */
  function rowText(button: HTMLElement): string {
    return [
      ...button.querySelectorAll('span'),
    ].map(span => span.textContent!.trim()).filter(Boolean).join(' ')
  }

  /** A row of the Group and sort menu: section 0 is Group by, section 1 is Sort */
  function sortRow(section: 0 | 1, value: string): HTMLButtonElement {
    const sections = document.querySelectorAll<HTMLElement>('.accessories-sort-menu .accessories-menu-section')
    return sections[section].querySelector<HTMLButtonElement>(`[data-value="${value}"]`)!
  }

  /**
   * Check that a menu's lines are the theme's dropdown dividers, as in the
   * plugin menus, and not Bootstrap borders, which stay a light grey in dark
   * mode. One divider sits between each pair of sections.
   * @param menu - the open menu
   */
  function expectDividerLines(menu: HTMLElement): void {
    expect(menu.querySelectorAll('.border-top, .border-bottom')).toHaveLength(0)

    const sections = [
      ...menu.querySelectorAll<HTMLElement>('.accessories-menu-section'),
    ]
    expect(sections.length).toBeGreaterThan(1)
    expect(sections[0].previousElementSibling).toBeNull()
    for (const section of sections.slice(1)) {
      expect(section.previousElementSibling!.classList).toContain('dropdown-divider')
    }
    expect(menu.querySelector('.accessories-filters-footer')).toBeNull()
  }

  /**
   * Check that a menu has no title row and no close button: a click outside
   * closes it. Once something is set, a reset button sits in the top right
   * corner instead.
   * @param menu - the open menu
   * @param label - the reset button's label, or null when nothing is set
   */
  function expectCornerReset(menu: HTMLElement, label: string | null): void {
    expect(menu.querySelector('h5')).toBeNull()
    expect(menu.querySelector('.accessories-menu-header')).toBeNull()
    expect(menu.querySelector('.btn-close')).toBeNull()

    const reset = menu.querySelector<HTMLButtonElement>('.accessories-menu-reset')
    if (label === null) {
      expect(reset).toBeNull()
      return
    }
    expect(reset!.getAttribute('aria-label')).toBe(label)
    expect(reset!.querySelector('i')!.classList).toContain('fa-undo')
    // Outside the list, so it stays put while the list scrolls
    expect(reset!.parentElement).toBe(menu)
  }

  /**
   * Click somewhere on the page outside the menus, which closes an open menu.
   * The menu only starts listening a moment after it opens, so the click that
   * opened it does not close it again
   */
  async function clickOutside(): Promise<void> {
    const tick = () => new Promise(resolve => setTimeout(resolve, 0))
    await tick()
    for (const type of ['mousedown', 'mouseup', 'click']) {
      document.body.dispatchEvent(new MouseEvent(type, { bubbles: true }))
    }
    // The menu closes a tick after the mouse button comes up
    await tick()
    fixture.detectChanges()
  }

  function openPanel(): void {
    ;(fixture.nativeElement.querySelector('.accessories-filters-button') as HTMLButtonElement).click()
    fixture.detectChanges()
  }

  beforeEach(() => {
    modal = {
      open: vi.fn(() => ({
        componentInstance: {},
        result: new Promise(() => {}),
      })),
    }
    TestBed.configureTestingModule({
      imports: [AccessoriesToolbarComponent],
      providers: [
        provideTestTranslate(),
        { provide: NgbModal, useValue: modal },
      ],
    })

    // The page's own strings, so the assertions read like the screen
    TestBed.inject(TranslateService).setTranslation('en', {
      'accessories.toolbar.filters_summary': 'Filters, showing {{shown}} of {{total}}',
      'accessories.toolbar.filters_summary_active': 'Filters, {{count}} active, showing {{shown}} of {{total}}',
      'accessories.toolbar.filters': 'Filters',
      'accessories.toolbar.clear': 'Clear',
      'accessories.toolbar.clear_all': 'Clear all',
      'form.button_reset': 'Reset',
      'accessories.toolbar.show_hidden_accessories': 'Show hidden accessories',
      'accessories.control.close': 'Close',
      'accessories.toolbar.group_sort': 'Group and sort',
      'accessories.toolbar.group_by': 'Group by',
      'accessories.toolbar.sort_by': 'Sort',
      'accessories.toolbar.view': 'View',
      'accessories.categories.lights': 'Lights',
      'accessories.subcategories.onoff': 'On/off',
      'accessories.subcategories.dimmable': 'Dimmable',
      'accessories.subcategories.thermostat': 'Thermostat',
      'accessories.subcategories.group_lights': 'Light types',
    }, true)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('changing the filter', () => {
    it('waits for the typing to stop before it applies a search', () => {
      vi.useFakeTimers()
      const toolbar = setup()

      toolbar.onSearch('ket')
      toolbar.onSearch('kettle')
      vi.advanceTimersByTime(149)
      expect(toolbar.filter().search).toBe('')

      vi.advanceTimersByTime(1)
      expect(toolbar.filter().search).toBe('kettle')
    })

    it('adds a value to a multi-select filter, then removes it again', () => {
      const toolbar = setup({
        categories: ['switches'],
      })

      toolbar.toggleValue('categories', 'lights')
      expect(toolbar.filter().categories).toEqual(['switches', 'lights'])

      toolbar.toggleValue('categories', 'switches')
      expect(toolbar.filter().categories).toEqual(['lights'])
    })

    it('keeps the grouping, sort and hidden setting the user picks', () => {
      const toolbar = setup()

      toolbar.onGroupBy('bridge')
      expect(toolbar.filter()).toEqual(expect.objectContaining({ groupBy: 'bridge', sortBy: 'manual' }))

      toolbar.onSortBy('name')
      expect(toolbar.filter()).toEqual(expect.objectContaining({ groupBy: 'bridge', sortBy: 'name' }))

      toolbar.toggleShowHidden()
      expect(toolbar.filter().showHidden).toBe(true)
    })
  })

  describe('counts', () => {
    it('shows the count beside each option, so the user sees what a choice would show', () => {
      setup()
      openPanel()

      // Hidden accessories are not counted until the user asks for them
      const row = (label: string) => rows().find(entry => rowText(entry).includes(label))
      expect(rowText(row('Lights')!)).toContain('2')
      expect(rowText(row('Kitchen')!)).toContain('3')
      // Office holds only a hidden accessory, so it has no option until hidden ones are shown
      expect(row('Office')).toBeUndefined()
    })

    it('puts how many accessories are on screen out of the total in the Filters button label', () => {
      setup({}, { shown: 2, total: 3 })

      const button = fixture.nativeElement.querySelector('.accessories-filters-button') as HTMLButtonElement
      expect(button.getAttribute('aria-label')).toBe('Filters, showing 2 of 3')
    })

    it('adds the active filter count to the Filters button label', () => {
      setup({
        categories: ['lights'],
      }, { shown: 2, total: 3 })

      const button = fixture.nativeElement.querySelector('.accessories-filters-button') as HTMLButtonElement
      expect(button.getAttribute('aria-label')).toBe('Filters, 1 active, showing 2 of 3')
    })
  })

  describe('clearing', () => {
    it('has no Clear all button when no filter is set', () => {
      setup()
      openPanel()

      expectCornerReset(document.querySelector('.accessories-filters-menu')!, null)
    })

    it('shows Clear all as an icon in the top right corner when a filter is set', () => {
      setup({
        categories: ['lights'],
      })
      openPanel()

      expectCornerReset(document.querySelector('.accessories-filters-menu')!, 'Clear all')
    })

    it('has no Clear all button when only a search is set, as the search has its own clear button', () => {
      setup({ search: 'kettle' })
      openPanel()

      expectCornerReset(document.querySelector('.accessories-filters-menu')!, null)
    })

    it('clears the filters from the corner icon, which then goes away', () => {
      const toolbar = setup({
        categories: ['lights'],
      })
      openPanel()

      document.querySelector<HTMLButtonElement>('.accessories-filters-menu .accessories-menu-reset')!.click()
      fixture.detectChanges()

      expect(toolbar.filter()).toEqual(DEFAULT_FILTER_STATE)
      expectCornerReset(document.querySelector('.accessories-filters-menu')!, null)
    })

    it('clears every filter but keeps the search, grouping and sort the user picked', () => {
      const toolbar = setup({
        search: 'kettle',
        categories: ['lights'],
        showHidden: true,
        groupBy: 'category',
        sortBy: 'name',
      })

      toolbar.clear()

      expect(toolbar.filter()).toEqual({
        ...DEFAULT_FILTER_STATE,
        search: 'kettle',
        groupBy: 'category',
        sortBy: 'name',
      })
    })
  })

  describe('labels and floors', () => {
    it('offers a label facet, counting the accessories with each label', () => {
      const toolbar = setup()
      fixture.componentRef.setInput('labels', {
        kettle: ['Bedtime'],
        ceiling: ['Bedtime', 'Guest'],
      })
      fixture.detectChanges()

      const facet = toolbar.facets().find(entry => entry.key === 'labels')!
      expect(facet.options.map(option => [option.value, option.count])).toEqual([
        ['Bedtime', 2],
        ['Guest', 1],
      ])
    })

    it('filters by a label', () => {
      const toolbar = setup()
      fixture.componentRef.setInput('labels', {
        kettle: ['Bedtime'],
      })
      fixture.detectChanges()

      toolbar.toggleValue('labels', 'Bedtime')

      expect(toolbar.filter()).toEqual(expect.objectContaining({
        labels: ['Bedtime'],
      }))
    })

    it('offers Floor as a group-by option', () => {
      setup()

      const values = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.accessories-sort-menu [role="menuitemradio"][data-value]'),
      ].map(option => option.dataset.value)
      expect(values).toContain('floor')
    })
  })

  describe('group and sort menu', () => {
    function sortMenu(): HTMLElement {
      return fixture.nativeElement.querySelector('.accessories-sort-menu') as HTMLElement
    }

    function openSortMenu(): void {
      ;(fixture.nativeElement.querySelector('.accessories-sort-button') as HTMLButtonElement).click()
      fixture.detectChanges()
    }

    it('offers tiles or a list, ticks the one in use and passes the choice up, without counting it as a reset', () => {
      setup()
      const picked: string[] = []
      fixture.componentInstance.viewMode.subscribe(mode => picked.push(mode))
      openSortMenu()

      const viewRows = () => [
        ...sortMenu().querySelectorAll<HTMLButtonElement>('[aria-labelledby="accessories-sort-title-view"] button'),
      ]
      expect(viewRows().map(row => row.dataset.value)).toEqual(['tiles', 'list'])
      expect(viewRows().map(row => row.getAttribute('aria-checked'))).toEqual(['true', 'false'])

      viewRows()[1].click()
      fixture.detectChanges()

      expect(picked).toEqual(['list'])
      expect(viewRows().map(row => row.getAttribute('aria-checked'))).toEqual(['false', 'true'])
      expectCornerReset(sortMenu(), null)
    })

    it('opens under its button with no title, no close button and nothing to reset', () => {
      setup()
      openSortMenu()

      expect(sortMenu().classList.contains('show')).toBe(true)
      expectCornerReset(sortMenu(), null)
    })

    it('spans the screen under the top bar on phones, like the filters panel', () => {
      setup()
      openSortMenu()

      // Placed by itself, the menu stuck out past the right edge and the phone zoomed out
      expect(sortMenu().classList.contains('accessories-phone-panel')).toBe(true)
      expect(fixture.nativeElement.style.getPropertyValue('--accessories-menu-top')).toBe('0px')
    })

    it('opens both menus from the right edge of their button, so neither widens the page', () => {
      setup()

      // Tried first from the left edge, a menu sticks out past the right side of the
      // screen while it is placed, and a tablet zooms out to fit the wider page
      const placements = fixture.debugElement
        .queryAll(By.directive(NgbDropdown))
        .map(element => element.injector.get(NgbDropdown).placement)
      expect(placements).toEqual(['bottom-end', 'bottom-end'])
    })

    it('shows Reset as an icon in the top right corner once grouping or sort changes', () => {
      setup()
      openSortMenu()
      sortRow(1, 'name').click()
      fixture.detectChanges()

      expectCornerReset(sortMenu(), 'Reset')
    })

    it('draws its lines as dropdown dividers, like the plugin menus', () => {
      setup()
      openSortMenu()
      sortRow(1, 'name').click()
      fixture.detectChanges()

      expectDividerLines(sortMenu())
    })

    it('resets grouping and sort to the defaults, leaving the filters unchanged', () => {
      const toolbar = setup({
        search: 'kettle',
        categories: ['lights'],
        groupBy: 'floor',
        sortBy: 'name',
      })
      openSortMenu()

      sortMenu().querySelector<HTMLButtonElement>('.accessories-menu-reset')!.click()
      fixture.detectChanges()

      expect(toolbar.filter()).toEqual({
        ...DEFAULT_FILTER_STATE,
        search: 'kettle',
        categories: ['lights'],
      })
      expectCornerReset(sortMenu(), null)
    })

    it('lists Group by, Sort and View as tick rows with uppercase section headings', () => {
      setup()
      openSortMenu()

      const groups = [
        ...sortMenu().querySelectorAll<HTMLElement>('.accessories-menu-section[role="group"]'),
      ]
      expect(groups.map(group => group.querySelector('.accessories-menu-section-title')?.textContent?.trim())).toEqual([
        'Group by',
        'Sort',
        'View',
      ])
      for (const group of groups) {
        expect(document.getElementById(group.getAttribute('aria-labelledby')!)).not.toBeNull()
        const options = group.querySelectorAll<HTMLButtonElement>('button[role="menuitemradio"]')
        expect(options.length).toBeGreaterThan(0)
        expect(group.querySelector('input')).toBeNull()
      }
    })

    it('sets groupBy and sortBy from the tick rows', () => {
      const toolbar = setup()
      openSortMenu()

      sortRow(0, 'floor').click()
      fixture.detectChanges()
      expect(toolbar.filter().groupBy).toBe('floor')
      expect(sortRow(0, 'floor').getAttribute('aria-checked')).toBe('true')

      sortRow(1, 'name').click()
      fixture.detectChanges()
      expect(toolbar.filter().sortBy).toBe('name')
      expect(sortRow(1, 'name').querySelector('.fa-check')).not.toBeNull()
      expect(sortRow(1, 'manual').querySelector('.fa-check')).toBeNull()
    })

    it('closes on a click outside', async () => {
      setup()
      openSortMenu()

      await clickOutside()

      expect(sortMenu().classList.contains('show')).toBe(false)
    })
  })

  describe('filter panel', () => {
    /** Whether the Filters dropdown is open */
    function isOpen(): boolean {
      return (fixture.nativeElement.querySelector('.accessories-filters-menu') as HTMLElement).classList.contains('show')
    }

    it('opens a Filters dropdown under its button, not a side panel', () => {
      setup()
      expect(isOpen()).toBe(false)
      expect(document.querySelector('.offcanvas')).toBeNull()

      openPanel()

      const button = fixture.nativeElement.querySelector('.accessories-filters-button') as HTMLButtonElement
      expect(isOpen()).toBe(true)
      expect(button.getAttribute('aria-expanded')).toBe('true')
      expectCornerReset(fixture.nativeElement.querySelector('.accessories-filters-menu'), null)
    })

    it('draws its lines as dropdown dividers, like the plugin menus', () => {
      setup()
      openPanel()
      rows()[0].click()
      fixture.detectChanges()

      expectDividerLines(fixture.nativeElement.querySelector('.accessories-filters-menu'))
    })

    it('puts each option on one line, with its full name on hover for when it is cut short', () => {
      setup()
      openPanel()

      const labels = rows().map(row => row.querySelector<HTMLElement>('.accessories-menu-label-text')!)
      const bridge = labels.find(label => label.textContent!.trim() === 'Homebridge')!
      expect(bridge.getAttribute('title')).toBe('Homebridge')
      // Translated names get the translation, not the key
      const lights = labels.find(label => label.textContent!.trim() === 'Lights')!
      expect(lights.getAttribute('title')).toBe('Lights')
    })

    it('stays open while rows are ticked', () => {
      setup()
      openPanel()

      rows()[0].click()
      fixture.detectChanges()

      expect(isOpen()).toBe(true)
    })

    it('closes on a click outside', async () => {
      setup()
      openPanel()

      await clickOutside()

      expect(isOpen()).toBe(false)
    })

    it('closes on Escape', () => {
      setup()
      openPanel()

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      fixture.detectChanges()

      expect(isOpen()).toBe(false)
    })

    it('closes on a click outside the dropdown', async () => {
      setup()
      openPanel()

      // ng-bootstrap closes on a mouse press outside, released after a tick
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
      fixture.detectChanges()

      expect(isOpen()).toBe(false)
    })

    it('ticks a row on and off, multi-select, and labels it with its count', () => {
      const toolbar = setup()
      openPanel()

      const kitchen = () => rows().find(entry => rowText(entry).includes('Kitchen'))!
      expect(kitchen().getAttribute('aria-pressed')).toBe('false')
      expect(kitchen().querySelector('.fa-check')).toBeNull()
      expect(kitchen().querySelector('.accessories-pill-count')!.textContent).toContain('3')

      kitchen().click()
      fixture.detectChanges()
      expect(toolbar.filter().rooms).toEqual(['Kitchen'])
      expect(kitchen().getAttribute('aria-pressed')).toBe('true')
      expect(kitchen().querySelector('.fa-check')).not.toBeNull()

      kitchen().click()
      fixture.detectChanges()
      expect(toolbar.filter().rooms).toEqual([])
      expect(kitchen().getAttribute('aria-pressed')).toBe('false')
    })

    it('groups each section, labelled by its heading', () => {
      setup()
      openPanel()

      const groups = [
        ...document.querySelectorAll<HTMLElement>('.accessories-filters-menu .accessories-menu-section[role="group"]'),
      ]
      expect(groups.length).toBeGreaterThan(0)
      for (const group of groups) {
        expect(document.getElementById(group.getAttribute('aria-labelledby')!)).not.toBeNull()
      }
    })

    it('shows no count badge on the button when filters are set, while its label still says how many', () => {
      setup({
        categories: ['lights'],
        showHidden: true,
      })

      const button = fixture.nativeElement.querySelector('.accessories-filters-button') as HTMLButtonElement
      expect(button.querySelector('.badge')).toBeNull()
      expect(button.getAttribute('aria-label')).toBe('Filters, 2 active, showing 2 of 3')
    })

    it('leaves the search alone when Clear all is used', () => {
      const toolbar = setup({
        categories: ['lights'],
        search: 'kettle',
      })

      toolbar.clear()

      expect(toolbar.filter()).toEqual({ ...DEFAULT_FILTER_STATE, search: 'kettle' })
      expect(toolbar.searchText()).toBe('kettle')
    })

    it('collapses a long section behind Show all, and keeps selected options visible', () => {
      const toolbar = setup({
        labels: ['L8'],
      })
      const many = Array.from({ length: 10 }, (_, index) => service(`item${index}`))
      fixture.componentRef.setInput('rooms', [
        { name: 'Hall', services: many },
      ])
      fixture.componentRef.setInput('labels', Object.fromEntries(
        many.map((entry, index) => [
          entry.uniqueId,
          [`L${index}`],
        ]),
      ))
      fixture.detectChanges()

      const facet = toolbar.orderedFacets().find(entry => entry.key === 'labels')!
      expect(facet.options.length).toBe(10)
      expect(toolbar.visibleOptions(facet).map(option => option.value)).toContain('L8')
      expect(toolbar.visibleOptions(facet).length).toBe(9)

      toolbar.toggleExpanded('labels')
      expect(toolbar.visibleOptions(facet).length).toBe(10)
    })

    it('shows Show all as a menu row like the options, with an arrow that turns when open', () => {
      setup()
      const many = Array.from({ length: 10 }, (_, index) => service(`item${index}`))
      fixture.componentRef.setInput('rooms', [
        { name: 'Hall', services: many },
      ])
      fixture.componentRef.setInput('labels', Object.fromEntries(many.map((entry, index) => [
        entry.uniqueId,
        [`L${index}`],
      ])))
      fixture.detectChanges()

      const more = fixture.nativeElement.querySelector('.accessories-menu-more') as HTMLButtonElement
      // A menu row, so it lines up with the options and the arrow keys reach it, not a small link
      expect(more.classList).toContain('dropdown-item')
      expect(more.classList).toContain('hb-menu-option')
      expect(more.classList).not.toContain('btn-link')
      expect(more.querySelector('.hb-menu-check .fa-chevron-down')).not.toBeNull()
      expect(more.textContent).toContain('accessories.toolbar.show_all')
      expect(more.getAttribute('aria-expanded')).toBe('false')

      more.click()
      fixture.detectChanges()

      expect(more.textContent).toContain('accessories.toolbar.show_fewer')
      expect(more.getAttribute('aria-expanded')).toBe('true')
      expect(more.querySelector('.fa-chevron-down')!.classList).toContain('fa-rotate-180')
    })
  })

  describe('the search button', () => {
    function searchButton(): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.accessories-search-button') as HTMLButtonElement
    }

    it('closes its tooltip when clicked, so it does not cover the search bar that opens under it', () => {
      setup()
      const tip = fixture.debugElement.query(By.css('.accessories-search-button')).injector.get(NgbTooltip)
      // Shown by the hover just before the click. No fade, so it closes at once
      tip.animation = false
      tip.open()
      expect(tip.isOpen()).toBe(true)

      searchButton().click()

      expect(tip.isOpen()).toBe(false)
    })

    it('asks the page to open or close its search bar', () => {
      const toolbar = setup()
      const spy = vi.fn()
      toolbar.searchToggle.subscribe(spy)

      searchButton().click()

      expect(spy).toHaveBeenCalledTimes(1)
    })

    it('shows search as switched on while the page has its search bar open', () => {
      // The same on look as Search on the Plugins and Logs pages
      setup()
      expect(searchButton().classList).not.toContain('active')
      expect(searchButton().getAttribute('aria-expanded')).toBe('false')

      fixture.componentRef.setInput('searchOpen', true)
      fixture.detectChanges()

      expect(searchButton().classList).toContain('active')
      expect(searchButton().getAttribute('aria-expanded')).toBe('true')
      expect(searchButton().querySelector('i')!.classList).toContain('primary-text')
    })

    it('points at the search bar only while the page has it open', () => {
      // Pointing at a bar that is not on the page would confuse a screen reader
      setup()
      expect(searchButton().hasAttribute('aria-controls')).toBe(false)

      fixture.componentRef.setInput('searchOpen', true)
      fixture.detectChanges()

      expect(searchButton().getAttribute('aria-controls')).toBe('accessories-search-region')
    })
  })

  describe('kiosk mode', () => {
    it('renders no kiosk button while kiosk mode is hidden', () => {
      setup()

      expect(fixture.nativeElement.querySelector('.accessories-kiosk-button')).toBeNull()
    })

    it('opens the kiosk dialog when it is started, prefilled with the filter', () => {
      const toolbar = setup({
        rooms: ['Kitchen'],
        labels: ['Night'],
      })

      toolbar.openKioskMode()

      expect(modal.open).toHaveBeenCalledWith(KioskStartComponent, expect.anything())
      expect(modal.open.mock.results[0].value.componentInstance.preselectScope).toEqual({
        rooms: ['Kitchen'],
        categories: [],
        subcategories: [],
        labels: ['Night'],
      })
    })

    it('offers no tablet pairing on the accessories page', () => {
      setup()
      openPanel()

      expect(document.body.textContent).not.toContain('Pair a tablet')
    })
  })

  describe('subcategories', () => {
    /** Accessories in the kitchen: two lights (on/off and dimmable), one thermostat, one motion sensor */
    const subRooms = [
      {
        name: 'Kitchen',
        services: [
          service('plain', { type: 'Lightbulb', customName: 'Plain' }),
          service('dim', {
            type: 'Lightbulb',
            customName: 'Dim',
            serviceCharacteristics: [
              { type: 'Brightness', value: 50 },
            ],
          }),
          service('heat', { type: 'Thermostat', customName: 'Heat' }),
          service('motion', { type: 'MotionSensor', customName: 'Motion' }),
        ],
      },
    ]

    function setupSub(filter: Partial<AccessoryFilterState>) {
      fixture = TestBed.createComponent(AccessoriesToolbarComponent)
      fixture.componentRef.setInput('variant', 'actions')
      fixture.componentRef.setInput('filter', {
        ...DEFAULT_FILTER_STATE,
        ...filter,
      })
      fixture.componentRef.setInput('rooms', subRooms)
      fixture.componentRef.setInput('bridges', ['Homebridge'])
      fixture.componentRef.setInput('batteryIndex', new Map())
      fixture.detectChanges()
      return fixture.componentInstance
    }

    function subRows(): HTMLButtonElement[] {
      return rows(true)
    }

    beforeEach(() => {
      TestBed.inject(TranslateService).setTranslation('en', {
        'accessories.subcategories.onoff': 'On/off',
        'accessories.subcategories.dimmable': 'Dimmable',
        'accessories.subcategories.group_lights': 'Light types',
      }, true)
    })

    it('shows the subcategory rows beneath a selected category that has two or more kinds', () => {
      setupSub({
        categories: ['lights'],
      })
      openPanel()

      const labels = subRows().map(rowText)
      expect(labels).toEqual(['On/off 1', 'Dimmable 1'])
      expect(document.querySelector('.accessories-subcategories')!.textContent).toContain('Light types')
    })

    it('does not show subcategory rows for an unselected category', () => {
      setupSub({})
      openPanel()

      expect(subRows()).toEqual([])
    })

    it('does not show subcategory rows when the category has only one kind in the data', () => {
      setupSub({
        categories: ['climate'],
      })
      openPanel()

      expect(subRows()).toEqual([])
    })

    it('narrows the result to the picked subcategory', () => {
      const toolbar = setupSub({
        categories: ['lights'],
      })
      openPanel()

      subRows().find(entry => rowText(entry).includes('Dimmable'))!.click()
      fixture.detectChanges()

      expect(toolbar.filter().subcategories).toEqual(['dimmable'])
      expect(toolbar.filterCount()).toBe(2)
    })

    it('clears a subcategory when its category is deselected', () => {
      const toolbar = setupSub({
        categories: ['lights', 'climate'],
        subcategories: ['dimmable', 'thermostat'],
      })

      toolbar.toggleValue('categories', 'lights')

      expect(toolbar.filter().categories).toEqual(['climate'])
      expect(toolbar.filter().subcategories).toEqual(['thermostat'])
    })
  })

  describe('faceted counts', () => {
    it('counts each option under the other filters, search included', () => {
      setup({ search: 'counter' })
      openPanel()

      // Only Counter matches the search, and it is in Kitchen as a light
      const row = (label: string) => rows().find(entry => rowText(entry).includes(label))!
      expect(rowText(row('Kitchen'))).toContain('1')
      expect(rowText(row('Lights'))).toContain('1')
      expect(row('Switches')).toBeUndefined()
    })

    it('does not count an option under its own facet selection', () => {
      const toolbar = setup({
        categories: ['lights'],
        rooms: ['Kitchen'],
      })
      const category = (key: string) => toolbar.facets().find(entry => entry.key === 'categories')!.options.find(option => option.value === key)!
      const room = toolbar.facets().find(entry => entry.key === 'rooms')!.options.find(option => option.value === 'Kitchen')!

      // Lights: ceiling and counter, both in Kitchen. Switches: kettle, in Kitchen.
      expect(category('lights').count).toBe(2)
      expect(category('switches').count).toBe(1)
      // Kitchen under the Lights selection: ceiling and counter
      expect(room.count).toBe(2)
    })

    it('counts a category under the rooms that are selected, not under its own subcategories', () => {
      const toolbar = setup({
        rooms: ['Kitchen'],
      })
      const lights = toolbar.facets().find(entry => entry.key === 'categories')!.options.find(option => option.value === 'lights')!

      expect(lights.count).toBe(2)
    })
  })

  describe('the on look', () => {
    function filtersButton(): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.accessories-filters-button') as HTMLButtonElement
    }

    function sortButton(): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.accessories-sort-button') as HTMLButtonElement
    }

    it('shows Filters as switched on only while its menu is open, with the funnel used on the Logs page', async () => {
      // A set filter does not turn it on
      setup({
        rooms: ['Kitchen'],
      })
      expect(filtersButton().classList).not.toContain('active')
      expect(filtersButton().querySelector('i')!.classList).toContain('fa-filter')
      expect(filtersButton().querySelector('i')!.classList).not.toContain('primary-text')

      filtersButton().click()
      fixture.detectChanges()
      expect(filtersButton().classList).toContain('active')
      expect(filtersButton().querySelector('i')!.classList).toContain('primary-text')

      await clickOutside()
      expect(filtersButton().classList).not.toContain('active')
      expect(filtersButton().querySelector('i')!.classList).not.toContain('primary-text')
    })

    it('shows Group and sort as switched on only while its menu is open', async () => {
      // A changed grouping or sort does not turn it on
      setup({
        sortBy: 'name',
      })
      expect(sortButton().classList).not.toContain('active')

      sortButton().click()
      fixture.detectChanges()
      expect(sortButton().classList).toContain('active')
      expect(sortButton().querySelector('i')!.classList).toContain('primary-text')

      await clickOutside()
      expect(sortButton().classList).not.toContain('active')
      expect(sortButton().querySelector('i')!.classList).not.toContain('primary-text')
    })

    it('moves through both menus with the arrow keys', async () => {
      setup()
      filtersButton().click()
      fixture.detectChanges()
      expectMenuKeys(document.querySelector('.accessories-filters-menu.show')!)

      await clickOutside()
      sortButton().click()
      fixture.detectChanges()
      expectMenuKeys(document.querySelector('.accessories-sort-menu.show')!)
    })

    it('hides each button\'s tooltip while its menu is open, so it does not cover the menu', async () => {
      setup()
      for (const [button, menu] of [
        ['.accessories-filters-button', '.accessories-filters-menu'],
        ['.accessories-sort-button', '.accessories-sort-menu'],
      ] as const) {
        const element = fixture.debugElement.query(By.css(button))
        const tip = element.injector.get(NgbTooltip)
        // Shown by the hover just before the click. No fade, so it closes at once
        tip.animation = false
        tip.open()
        expect(tip.isOpen()).toBe(true)

        ;(element.nativeElement as HTMLButtonElement).click()
        fixture.detectChanges()
        expect(tip.isOpen()).toBe(false)
        expect(tip.disableTooltip).toBe(true)

        await clickOutside()
        expect(document.querySelector(`${menu}.show`)).toBeNull()
        expect(tip.disableTooltip).toBe(false)
      }
    })

    it('keeps every toolbar tooltip quiet while a menu is open, and tells the page', async () => {
      // A tooltip from a button beside the open menu would cover part of it
      setup()
      const opened: boolean[] = []
      fixture.componentInstance.menuOpenChange.subscribe(open => opened.push(open))
      const tips = ['.accessories-search-button', '.accessories-filters-button', '.accessories-sort-button']
        .map(selector => fixture.debugElement.query(By.css(selector)).injector.get(NgbTooltip))
      expect(tips.map(tip => tip.disableTooltip)).toEqual([false, false, false])

      filtersButton().click()
      fixture.detectChanges()
      expect(tips.map(tip => tip.disableTooltip)).toEqual([true, true, true])

      await clickOutside()
      expect(tips.map(tip => tip.disableTooltip)).toEqual([false, false, false])
      expect(opened).toEqual([true, false])
    })

    it('offers no Reset link beside the buttons, as each part clears itself', () => {
      // The search bar has its own clear button, Filters has Clear all, and
      // Group and sort has its own Reset
      setup({
        search: 'kettle',
        rooms: ['Kitchen'],
        sortBy: 'name',
      })

      const outsideMenus = [
        ...fixture.nativeElement.querySelectorAll('button'),
      ].filter((button: HTMLButtonElement) => !button.closest('.accessories-menu'))
      expect(outsideMenus.map((button: HTMLButtonElement) => button.textContent!.trim())).not.toContain('Reset')
    })
  })

  describe('tick rows', () => {
    it('draws a check only on the selected option, with a fixed check column', () => {
      setup({
        rooms: ['Kitchen'],
      })
      openPanel()

      const kitchen = rows().find(entry => rowText(entry).includes('Kitchen'))!
      const office = rows().find(entry => rowText(entry).includes('Office'))
      expect(kitchen.querySelector('.accessories-check .fa-check.primary-text')).not.toBeNull()
      expect(kitchen.getAttribute('aria-pressed')).toBe('true')
      expect(office).toBeUndefined()
      expect(fixture.nativeElement.querySelectorAll('.accessories-filters-menu input[type="checkbox"]').length).toBe(0)
    })

    it('uses the shared header menu look, the same as the Logs and JSON config menus', () => {
      setup()
      for (const selector of ['.accessories-filters-menu', '.accessories-sort-menu']) {
        const menu = fixture.nativeElement.querySelector(selector) as HTMLElement
        expect(menu.classList).toContain('hb-menu')
        expect(menu.querySelector('.hb-menu-body .hb-menu-section .hb-menu-section-title')).not.toBeNull()
        const option = menu.querySelector('.accessories-menu-option')!
        expect(option.classList).toContain('hb-menu-option')
        expect(option.querySelector('.hb-menu-check')).not.toBeNull()
        expect(option.querySelector('.hb-menu-label')).not.toBeNull()
      }
    })

    it('shows Show hidden accessories as a tick row', () => {
      const toolbar = setup()
      openPanel()

      const hidden = document.querySelector<HTMLButtonElement>('.accessories-filters-menu button[aria-pressed]:not(.accessories-suboption)')
      const row = [
        ...document.querySelectorAll<HTMLButtonElement>('.accessories-filters-menu button.accessories-menu-option'),
      ]
        .find(entry => entry.textContent!.includes('Show hidden accessories'))!
      expect(hidden).not.toBeNull()
      expect(row.getAttribute('aria-pressed')).toBe('false')

      row.click()
      fixture.detectChanges()
      expect(toolbar.filter().showHidden).toBe(true)
      expect(row.getAttribute('aria-pressed')).toBe('true')
    })
  })

  describe('hidden accessories count', () => {
    /** The Show hidden accessories row */
    function hiddenRow(): HTMLButtonElement {
      return rows().find(row => row.textContent!.includes('Show hidden accessories'))!
    }

    it('shows how many accessories are hidden, in grey at the right like the other counts', () => {
      setup()
      openPanel()

      expect(rowText(hiddenRow())).toBe('Show hidden accessories 1')
      expect(hiddenRow().querySelector('.accessories-pill-count')).not.toBeNull()
    })

    it('sits under its own Other heading, like the sections above it', () => {
      setup()
      openPanel()

      const section = hiddenRow().closest('.accessories-menu-section')!
      expect(section.getAttribute('role')).toBe('group')
      expect(section.querySelector('#accessories-menu-section-other')!.textContent!.trim()).toBe('accessories.toolbar.facet_other')
      expect(section.getAttribute('aria-labelledby')).toBe('accessories-menu-section-other')
    })

    it('counts only the hidden accessories that match the other filters, and leaves the section out at none', () => {
      // The hidden switch is in the Office
      const toolbar = setup({
        rooms: ['Kitchen'],
      })
      openPanel()

      expect(toolbar.hiddenCount()).toBe(0)
      expect(hiddenRow()).toBeUndefined()
      expect(document.querySelector('#accessories-menu-section-other')).toBeNull()
    })

    it('keeps the section while hidden accessories are shown, even with none to show, so it can be switched off', () => {
      const toolbar = setup({
        rooms: ['Kitchen'],
        showHidden: true,
      })
      openPanel()

      expect(toolbar.hiddenCount()).toBe(0)
      expect(rowText(hiddenRow())).toBe('Show hidden accessories 0')
    })

    it('keeps the same count while hidden accessories are shown', () => {
      const toolbar = setup({
        showHidden: true,
      })

      expect(toolbar.hiddenCount()).toBe(1)
    })
  })

  describe('empty sections', () => {
    it('leaves out a section with nothing to pick, rather than saying nothing matches', () => {
      // None of these accessories is on, not responding or low on battery
      const toolbar = setup()
      openPanel()

      expect(toolbar.orderedFacets().some(facet => facet.key === 'states')).toBe(false)
      expect(document.getElementById('accessories-menu-section-states')).toBeNull()
      expect(document.querySelector('.accessories-filters-menu')!.textContent).not.toContain('accessories.toolbar.no_matches')
    })

    it('keeps a section while one of its values is picked, even with nothing matching', () => {
      // Otherwise there would be no way to untick it
      setup({
        states: ['on'],
      })
      openPanel()

      const section = document.getElementById('accessories-menu-section-states')
      expect(section).not.toBeNull()
      expect(rows().some(row => row.getAttribute('aria-pressed') === 'true')).toBe(true)
    })
  })

  describe('label section', () => {
    it('is left out of the panel when no accessory has a label', () => {
      const toolbar = setup()
      openPanel()

      expect(toolbar.orderedFacets().some(facet => facet.key === 'labels')).toBe(false)
      expect(document.getElementById('accessories-menu-section-labels')).toBeNull()
    })

    it('is shown once an accessory has a label', () => {
      const toolbar = setup()
      fixture.componentRef.setInput('labels', {
        kettle: ['Bedtime'],
      })
      fixture.detectChanges()

      expect(toolbar.orderedFacets().some(facet => facet.key === 'labels')).toBe(true)
    })
  })

  describe('variants', () => {
    /** Build the search bar variant. */
    function searchBar(search = '') {
      fixture = TestBed.createComponent(AccessoriesToolbarComponent)
      fixture.componentRef.setInput('variant', 'search')
      fixture.componentRef.setInput('filter', {
        ...DEFAULT_FILTER_STATE,
        search,
      })
      fixture.detectChanges()
      return fixture.componentInstance
    }

    it('renders only the search bar in the search variant, the same as on the Plugins page', () => {
      searchBar()

      expect(fixture.nativeElement.querySelector('#accessories-search-region input.search-bar')).not.toBeNull()
      expect(fixture.nativeElement.querySelector('.accessories-filters-button')).toBeNull()
      expect(fixture.nativeElement.querySelector('.accessories-search-button')).toBeNull()
    })

    it('shows the clear button only while there is a search, and clears it', () => {
      vi.useFakeTimers()
      const toolbar = searchBar('kettle')
      const clear = fixture.nativeElement.querySelector('.search-bar-clear') as HTMLButtonElement
      expect(clear).not.toBeNull()

      clear.click()
      vi.advanceTimersByTime(150)
      fixture.detectChanges()

      expect(toolbar.filter().search).toBe('')
      expect(fixture.nativeElement.querySelector('.search-bar-clear')).toBeNull()
    })

    it('puts the cursor in the search bar when the page asks', () => {
      const toolbar = searchBar()

      toolbar.focusSearch()

      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('input.search-bar'))
    })

    it('joins Search, Filters and Group and sort in the actions variant, with no search bar', () => {
      // All three change what the page shows. Manage layout is the page's own
      setup()

      const group = fixture.nativeElement.querySelector('.btn-group[role="group"]') as HTMLElement
      expect(group.querySelector('.accessories-search-button')).not.toBeNull()
      expect(group.querySelector('.accessories-filters-button')).not.toBeNull()
      expect(group.querySelector('.accessories-sort-button')).not.toBeNull()
      expect(fixture.nativeElement.querySelector('input.search-bar')).toBeNull()
      expect(fixture.nativeElement.querySelector('[aria-label="accessories.manage_layout"]')).toBeNull()
    })

    it('tucks the buttons away when asked, and closes a menu left open', () => {
      // The page tucks them away while Manage Layout is off
      setup()
      openPanel()
      expect(document.querySelector('.accessories-filters-menu.show')).not.toBeNull()

      fixture.componentRef.setInput('tucked', true)
      fixture.detectChanges()

      const buttons = [
        ...fixture.nativeElement.querySelectorAll('.btn-group[role="group"] .btn.reveal-btn'),
      ] as HTMLButtonElement[]
      expect(buttons).toHaveLength(3)
      expect(buttons.every(button => button.classList.contains('tucked') && button.hasAttribute('inert'))).toBe(true)
      expect(document.querySelector('.accessories-filters-menu.show')).toBeNull()
    })
  })
})
