import type { BatteryInfo } from '@/app/core/accessories/filters/accessory-battery'
import type { AccessoryCategory } from '@/app/core/accessories/filters/accessory-categories'
import type { AccessoryFilterState, AccessoryGroupBy, AccessorySortBy, AccessoryViewMode, FilterContext, RoomInput } from '@/app/core/accessories/filters/accessory-filters'

import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, model, output, signal, untracked, viewChild } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { NgbDropdown, NgbDropdownItem, NgbDropdownMenu, NgbDropdownToggle } from '@ng-bootstrap/ng-bootstrap/dropdown'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe } from '@ngx-translate/core'
import { debounceTime, Subject } from 'rxjs'

import { ACCESSORY_CATEGORIES, ACCESSORY_SUBCATEGORIES, getAccessorySubcategory } from '@/app/core/accessories/filters/accessory-categories'
import { DEFAULT_FILTER_STATE, isFilterActive, matchesFilter } from '@/app/core/accessories/filters/accessory-filters'
import { MenuKeysDirective } from '@/app/core/directives/menu-keys.directive'
import { scopeFromFilter } from '@/app/modules/kiosk/kiosk-scope'
import { KioskStartComponent } from '@/app/modules/kiosk/kiosk-start/kiosk-start.component'

export type FacetKey = 'rooms' | 'categories' | 'bridges' | 'protocols' | 'states' | 'labels'

/** The order the filter panel shows its sections in */
const FACET_ORDER: FacetKey[] = [
  'rooms',
  'categories',
  'labels',
  'bridges',
  'protocols',
  'states',
]

/** Sections with more options than this collapse behind Show all */
const COLLAPSED_OPTION_COUNT = 8

/** Whether the kiosk mode button shows in the toolbar. Kiosk mode is hidden for now; the code stays. */
const SHOW_KIOSK_MODE = false

export interface FacetOption {
  value: string
  /** The label, or a translation key when `translate` is set */
  label: string
  translate: boolean
  /** Accessories this option would show, ignoring the other filters (but not hidden ones unless shown) */
  count: number
}

export interface Facet {
  key: FacetKey
  labelKey: string
  options: FacetOption[]
  selected: FacetOption[]
}

/** A subcategory section shown beneath a selected category */
export interface SubcategoryGroup {
  category: AccessoryCategory
  labelKey: string
  options: FacetOption[]
}

/**
 * The filter with every filter in the Filters menu cleared (hidden included). The search, which
 * has its own clear button, and the grouping and sort the user picked are kept.
 */
function clearedFilter(state: AccessoryFilterState): AccessoryFilterState {
  return {
    ...DEFAULT_FILTER_STATE,
    search: state.search,
    groupBy: state.groupBy,
    sortBy: state.sortBy,
  }
}

function countMatching(
  rooms: RoomInput[],
  state: AccessoryFilterState,
  batteryIndex: Map<string, BatteryInfo>,
  context: FilterContext,
): number {
  let total = 0
  for (const room of rooms) {
    for (const service of room.services) {
      if (matchesFilter(service, room.name, state, batteryIndex, context)) {
        total++
      }
    }
  }
  return total
}

/**
 * The filter state an option's count is taken under: every filter applied except this facet's own
 * selection, which is replaced by the option itself. Search and the hidden setting always apply.
 */
function facetCountState(current: AccessoryFilterState, key: FacetKey, value: string): AccessoryFilterState {
  const state = {
    ...current,
    [key]: [value],
  } as AccessoryFilterState
  if (key === 'categories') {
    // Subcategories narrow their category, so they are part of the category facet's own selection
    state.subcategories = []
  }
  return state
}

/**
 * The search, filter, grouping and sort controls for the accessories page. It holds no state of
 * its own: it shows `filter` and emits the next filter whenever the user changes something.
 * The filters sit in a slide-out panel, opened from the Filters button.
 */
@Component({
  selector: 'app-accessories-toolbar',
  imports: [
    MenuKeysDirective,
    NgbDropdown,
    NgbDropdownToggle,
    NgbDropdownMenu,
    NgbDropdownItem,
    NgbTooltip,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './accessories-toolbar.component.html',
  styleUrl: './accessories-toolbar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.accessories-toolbar-actions]': 'variant() === \'actions\'',
  },
})
export class AccessoriesToolbarComponent {
  /** `search` is the search bar under the page title; `actions` is the Search, Filters and Group and sort buttons */
  public readonly variant = input<'search' | 'actions'>('search')
  public readonly showKioskMode = SHOW_KIOSK_MODE
  public readonly filter = model.required<AccessoryFilterState>()
  /** Tiles or a compact list, chosen in the Group and sort menu */
  public readonly viewMode = model<AccessoryViewMode>('tiles')
  public readonly rooms = input<RoomInput[]>([])
  public readonly bridges = input<string[]>([])
  public readonly batteryIndex = input<Map<string, BatteryInfo>>(new Map())
  /** Accessories in the current result */
  public readonly shown = input(0)
  /** Accessories on the page, before filtering */
  public readonly total = input(0)
  /** Whether the page has its search bar open, for the Search button's on look */
  public readonly searchOpen = input(false)
  /**
   * Whether the buttons are tucked away, while Manage Layout is off. They slide
   * out beside Add Room when it is switched on
   */
  public readonly tucked = input(false)
  private readonly filtersDropdown = viewChild<NgbDropdown>('filtersDropdown')
  private readonly sortDropdown = viewChild<NgbDropdown>('sortDropdown')

  /** Whether each menu is open. Its button shows as switched on only while it is */
  public readonly filtersOpen = signal(false)
  public readonly sortOpen = signal(false)
  /**
   * Whether either menu is open. The toolbar's tooltips stay quiet meanwhile,
   * so one never covers part of the open menu
   */
  public readonly menuOpen = computed(() => this.filtersOpen() || this.sortOpen())
  /** Tells the page when a menu opens or closes, so its own buttons' tooltips can stay quiet too */
  public readonly menuOpenChange = output<boolean>()
  /** uniqueId -> labels */
  public readonly labels = input<Record<string, string[]>>({})

  /** The Search button was pressed: the page opens or closes its search bar */
  public readonly searchToggle = output<void>()

  public readonly groupOptions: Array<{ value: AccessoryGroupBy, labelKey: string }> = [
    { value: 'room', labelKey: 'accessories.toolbar.group_room' },
    { value: 'category', labelKey: 'accessories.toolbar.group_category' },
    { value: 'bridge', labelKey: 'accessories.toolbar.group_bridge' },
    { value: 'floor', labelKey: 'accessories.toolbar.group_floor' },
    { value: 'none', labelKey: 'accessories.toolbar.group_none' },
  ]

  public readonly sortOptions: Array<{ value: AccessorySortBy, labelKey: string }> = [
    { value: 'manual', labelKey: 'accessories.toolbar.sort_manual' },
    { value: 'name', labelKey: 'accessories.toolbar.sort_name' },
    { value: 'category', labelKey: 'accessories.toolbar.sort_category' },
  ]

  public readonly searchText = signal('')
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput')
  /** Sections the user expanded past the first options */
  public readonly expandedFacets = signal<ReadonlySet<FacetKey>>(new Set())

  public readonly active = computed(() => isFilterActive(this.filter()))

  /** Whether grouping or sorting differ from the defaults, so the Group and sort menu offers a reset */
  public readonly groupSortChanged = computed(() => this.filter().groupBy !== DEFAULT_FILTER_STATE.groupBy
    || this.filter().sortBy !== DEFAULT_FILTER_STATE.sortBy)

  /** The labels on the accessories, as the matching context needs them */
  private readonly labelContext = computed<FilterContext>(() => ({
    labels: new Map(Object.entries(this.labels())),
  }))

  /** Every label in use, sorted */
  public readonly allLabels = computed(() => [
    ...new Set(Object.values(this.labels()).flat()),
  ].sort((a, b) => a.localeCompare(b)))

  private readonly $modal = inject(NgbModal)
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef)

  /** How many accessories each subcategory holds under the other filters, search included */
  private readonly subcategoryCounts = computed(() => {
    const counts = new Map<string, number>()
    // Every filter applies except the subcategories themselves
    const base: AccessoryFilterState = {
      ...this.filter(),
      subcategories: [],
    }
    const batteryIndex = this.batteryIndex()
    const context = this.labelContext()
    for (const room of this.rooms()) {
      for (const service of room.services) {
        if (matchesFilter(service, room.name, base, batteryIndex, context)) {
          const key = getAccessorySubcategory(service)
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
      }
    }
    return counts
  })

  /** For each selected category with 2 or more subcategories in the data, its subcategory options */
  public readonly subcategoryGroups = computed<SubcategoryGroup[]>(() => {
    const current = this.filter()
    const counts = this.subcategoryCounts()
    const groups: SubcategoryGroup[] = []
    for (const category of ACCESSORY_CATEGORIES) {
      if (!current.categories.includes(category)) {
        continue
      }
      const options = ACCESSORY_SUBCATEGORIES[category]
        .map(value => ({
          value,
          label: `accessories.subcategories.${value}`,
          translate: true,
          count: counts.get(value) ?? 0,
        }))
        .filter(option => option.count > 0 || current.subcategories.includes(option.value))
      if (options.length >= 2) {
        groups.push({ category, labelKey: `accessories.subcategories.group_${category}`, options })
      }
    }
    return groups
  })

  /** One entry per filter section, with the count each option would show */
  public readonly facets = computed<Facet[]>(() => {
    const current = this.filter()
    const rooms = this.rooms()
    const batteryIndex = this.batteryIndex()
    const context = this.labelContext()

    const build = (key: FacetKey, labelKey: string, base: Array<{ value: string, label: string, translate: boolean }>): Facet => {
      const selectedValues = current[key] as string[]
      const options = base
        .map(option => ({
          ...option,
          count: countMatching(rooms, facetCountState(current, key, option.value), batteryIndex, context),
        }))
        .filter(option => option.count > 0 || selectedValues.includes(option.value))
      return {
        key,
        labelKey,
        options,
        selected: options.filter(option => selectedValues.includes(option.value)),
      }
    }

    return [
      build('rooms', 'accessories.toolbar.facet_room', rooms.map(room => ({ value: room.name, label: room.name, translate: false }))),
      build('categories', 'accessories.toolbar.facet_category', ACCESSORY_CATEGORIES.map(category => ({
        value: category,
        label: `accessories.categories.${category}`,
        translate: true,
      }))),
      build('bridges', 'accessories.toolbar.facet_bridge', this.bridges().map(bridge => ({ value: bridge, label: bridge, translate: false }))),
      build('protocols', 'accessories.toolbar.facet_protocol', [
        { value: 'hap', label: 'accessories.toolbar.protocol_hap', translate: true },
        { value: 'matter', label: 'accessories.toolbar.protocol_matter', translate: true },
      ]),
      build('states', 'accessories.toolbar.facet_state', [
        { value: 'on', label: 'accessories.toolbar.state_on', translate: true },
        { value: 'notResponding', label: 'accessories.toolbar.state_not_responding', translate: true },
        { value: 'lowBattery', label: 'accessories.toolbar.state_low_battery', translate: true },
      ]),
      build('labels', 'accessories.toolbar.facet_label', this.allLabels().map(label => ({ value: label, label, translate: false }))),
    ]
  })

  /**
   * The filter sections, in the order the panel shows them. A section with
   * nothing to pick is left out, such as State when no accessory is on, or
   * Label when no accessory has a label. A picked value always counts as
   * something to pick, so a section with a filter set never disappears.
   */
  public readonly orderedFacets = computed<Facet[]>(() => {
    const byKey = new Map(this.facets().map(facet => [facet.key, facet]))
    const hasLabels = this.allLabels().length > 0
    return FACET_ORDER
      .filter(key => key !== 'labels' || hasLabels)
      .map(key => byKey.get(key))
      .filter((facet): facet is Facet => !!facet && facet.options.length > 0)
  })

  /**
   * How many hidden accessories match the other filters, for the Show hidden
   * accessories row. Like the other counts, it ignores its own setting.
   */
  public readonly hiddenCount = computed(() => {
    const current = this.filter()
    const rooms = this.rooms()
    const batteryIndex = this.batteryIndex()
    const context = this.labelContext()
    const withHidden = countMatching(rooms, { ...current, showHidden: true }, batteryIndex, context)
    const withoutHidden = countMatching(rooms, { ...current, showHidden: false }, batteryIndex, context)
    return withHidden - withoutHidden
  })

  /** How many filters the panel holds on, for the badge on its button */
  public readonly filterCount = computed(() =>
    this.facets().reduce((total, facet) => total + facet.selected.length, 0)
    + this.filter().subcategories.length
    + (this.filter().showHidden
      ? 1
      : 0))

  private searchPending = false
  private search$ = new Subject<string>()

  constructor() {
    this.search$
      .pipe(debounceTime(150), takeUntilDestroyed())
      .subscribe((text) => {
        this.searchPending = false
        this.emit({ search: text })
      })

    // A menu left open would hang under a button that has tucked away
    effect(() => {
      if (this.tucked()) {
        untracked(() => {
          this.filtersDropdown()?.close()
          this.sortDropdown()?.close()
        })
      }
    })

    // Keep the search box in step when the filter changes from elsewhere (Clear, or the page)
    effect(() => {
      const search = this.filter().search
      untracked(() => {
        if (!this.searchPending && search !== this.searchText()) {
          this.searchText.set(search)
        }
      })
    })
  }

  /** Put the cursor in the search bar, when the page has just opened it */
  public focusSearch(): void {
    this.searchInput()?.nativeElement.focus()
  }

  public onSearch(text: string): void {
    this.searchText.set(text)
    this.searchPending = true
    this.search$.next(text)
  }

  public onGroupBy(value: AccessoryGroupBy): void {
    this.emit({ groupBy: value })
  }

  public onSortBy(value: AccessorySortBy): void {
    this.emit({ sortBy: value })
  }

  public readonly viewOptions: Array<{ value: AccessoryViewMode, labelKey: string }> = [
    { value: 'tiles', labelKey: 'accessories.toolbar.view_tiles' },
    { value: 'list', labelKey: 'accessories.toolbar.view_list' },
  ]

  /** Put grouping and sort back to their defaults, leaving the filters as they are */
  public resetGroupSort(): void {
    this.emit({ groupBy: DEFAULT_FILTER_STATE.groupBy, sortBy: DEFAULT_FILTER_STATE.sortBy })
  }

  public toggleShowHidden(): void {
    this.emit({ showHidden: !this.filter().showHidden })
  }

  /**
   * On phones the Filters and Group & Sort menus span the viewport under the top bar. Record where
   * the top bar ends when one opens, so the menu can be placed there.
   */
  public placeMenuUnderHeader(open: boolean): void {
    if (!open) {
      return
    }
    const header = this.host.nativeElement.closest<HTMLElement>('.accessories-page-header')
    const bottom = header?.getBoundingClientRect().bottom ?? 0
    this.host.nativeElement.style.setProperty('--accessories-menu-top', `${bottom}px`)
  }

  /** Add or remove one value from a multi-select filter. Any selected value matches within a filter. */
  public toggleValue(key: FacetKey, value: string): void {
    const current = this.filter()
    const selected = current[key] as string[]
    const next = selected.includes(value)
      ? selected.filter(entry => entry !== value)
      : [...selected, value]
    if (key === 'categories' && selected.includes(value)) {
      // Deselecting a category drops its subcategories too
      const own = ACCESSORY_SUBCATEGORIES[value as AccessoryCategory] ?? []
      this.emit({
        categories: next as AccessoryCategory[],
        subcategories: current.subcategories.filter(entry => !own.includes(entry)),
      })
      return
    }
    this.emit({ [key]: next } as Partial<AccessoryFilterState>)
  }

  /** Add or remove one subcategory, which narrows within its category */
  public toggleSubcategory(value: string): void {
    const current = this.filter().subcategories
    this.emit({
      subcategories: current.includes(value)
        ? current.filter(entry => entry !== value)
        : [...current, value],
    })
  }

  /** The subcategory section that sits beneath a category pill, when that category is selected and has one */
  public subcategoryGroupFor(facet: Facet, option: FacetOption): SubcategoryGroup | undefined {
    if (facet.key !== 'categories') {
      return undefined
    }
    return this.subcategoryGroups().find(group => group.category === option.value)
  }

  public isSubcategorySelected(value: string): boolean {
    return this.filter().subcategories.includes(value)
  }

  public isSelected(facet: Facet, option: FacetOption): boolean {
    return facet.selected.some(entry => entry.value === option.value)
  }

  /** The options a section shows: the first few, every selected one, or all once expanded */
  public visibleOptions(facet: Facet): FacetOption[] {
    if (this.expandedFacets().has(facet.key) || facet.options.length <= COLLAPSED_OPTION_COUNT) {
      return facet.options
    }
    return facet.options.filter((option, index) => index < COLLAPSED_OPTION_COUNT || this.isSelected(facet, option))
  }

  public toggleExpanded(key: FacetKey): void {
    const next = new Set(this.expandedFacets())
    if (next.has(key)) {
      next.delete(key)
    } else {
      next.add(key)
    }
    this.expandedFacets.set(next)
  }

  /** Start kiosk mode for the accessories in the filter, from a dialog that can change the scope first */
  public openKioskMode(): void {
    const ref = this.$modal.open(KioskStartComponent, { size: 'lg' })
    ref.componentInstance.preselectScope = scopeFromFilter(this.filter())
    ref.result.catch(() => {
      // Dismissed: nothing to do
    })
  }

  /** Clear the filters in the Filters menu. The search is left as it is */
  public clear(): void {
    this.filter.set(clearedFilter(this.filter()))
  }

  private emit(patch: Partial<AccessoryFilterState>): void {
    this.filter.set({
      ...this.filter(),
      ...patch,
    })
  }
}
