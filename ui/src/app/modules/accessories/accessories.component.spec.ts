import type { FakeIoNamespace, FakeModalService, FakeSettings, FakeToastr, FakeWs } from '@/testing'

import { NgTemplateOutlet } from '@angular/common'
import { ChangeDetectorRef, NO_ERRORS_SCHEMA, signal } from '@angular/core'
import { ComponentFixture, DeferBlockState, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideRouter } from '@angular/router'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe } from '@ngx-translate/core'
import { DragulaService } from 'ng2-dragula'
import { Subject } from 'rxjs'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AccessoriesService } from '@/app/core/accessories/accessories.service'
import { DEFAULT_FILTER_STATE } from '@/app/core/accessories/filters/accessory-filters'
import { ConvertTempPipe } from '@/app/core/pipes/convert-temp.pipe'
import { AccessoriesToolbarComponent } from '@/app/modules/accessories/accessories-toolbar/accessories-toolbar.component'
import { AccessoriesComponent } from '@/app/modules/accessories/accessories.component'
import { AccessorySupportComponent } from '@/app/modules/accessories/accessory-support/accessory-support.component'
import { AddRoomComponent } from '@/app/modules/accessories/add-room/add-room.component'
import { EditRoomComponent } from '@/app/modules/accessories/edit-room/edit-room.component'
import { ADD_ROOM_MODAL_DATA, EDIT_ROOM_MODAL_DATA } from '@/app/modules/accessories/modal-data-tokens'
import { expectOneLineHeader, fakeWs, makeAuth, makeSettings, modalServiceSpy, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The accessories page.
 *
 * Two features overlap here in a way that caused #2790: a bridge filter that
 * hides tiles, and drag-and-drop reordering that splices a model by index. With
 * tiles hidden, the model indexes and the DOM indexes no longer line up, and a
 * drop moves an accessory the user was not touching.
 *
 * The fix is that the two never share a drag system. Manage-layout mode with no
 * filter uses dragula, where every tile is shown and the model stays 1-to-1 with
 * the DOM. With a filter on, manage-layout mode uses CDK drag-and-drop, which moves
 * accessories by uniqueId, so hidden tiles keep their places. Each bridge is named by
 * the name it advertises on its accessories.
 */
describe('accessoriesComponent', () => {
  let settings: FakeSettings
  let ws: FakeWs
  let statusIo: FakeIoNamespace
  let childIo: FakeIoNamespace
  let modal: FakeModalService
  let toastr: FakeToastr
  let accessories: Record<string, any>
  let accessoryData: Subject<any>
  let dragula: Record<string, ReturnType<typeof vi.fn>>
  let dropEvents: Subject<any>
  let fixture: ComponentFixture<AccessoriesComponent>

  /**
   * Build the page.
   * @param options - how to set it up
   * @param options.rooms - the room layout the service reports
   * @param options.availableBridges - the bridges the filter can offer
   * @param options.filter - the filter's starting state
   * @param options.env - settings env overrides
   * @param options.admin - whether the signed-in user is an admin
   * @param options.bridgeNames - the username-to-name map the service holds
   * @param options.childBridges - what the child-bridge socket reports
   * @param options.viewMode - tiles or the compact list
   */
  async function open(options: {
    rooms?: any[]
    availableBridges?: string[]
    filter?: Record<string, any>
    env?: Record<string, any>
    admin?: boolean
    bridgeNames?: Map<string, string>
    childBridges?: Array<{ username: string, name: string }>
    viewMode?: 'tiles' | 'list'
  } = {}) {
    TestBed.resetTestingModule()
    settings = makeSettings({ env: options.env })
    ws = fakeWs()
    statusIo = ws.namespace('status')
    childIo = ws.namespace('child-bridges')
    modal = modalServiceSpy()
    toastr = toastrStub()
    accessoryData = new Subject()
    dropEvents = new Subject()

    // The page calls `.forEach` on this straight away, so an unanswered request
    // throws inside an rxjs subscriber rather than failing an assertion
    childIo.socket.respondTo('get-homebridge-child-bridge-status', options.childBridges ?? [])

    accessories = {
      bridgeUsernameToNameMap: new Map<string, string>(options.bridgeNames ?? []),
      rooms: signal(options.rooms ?? []),
      availableBridges: signal(options.availableBridges ?? []),
      layoutSaved: new Subject<void>(),
      metadataSaved: new Subject<void>(),
      labels: signal<Record<string, string[]>>({}),
      floors: signal<any[]>([]),
      filterContext: vi.fn(() => ({
        labels: new Map(),
        floors: [],
      })),
      renameRoomInFloors: vi.fn(),
      removeRoomFromFloors: vi.fn(),
      setRoomFloor: vi.fn(),
      filterState: signal<any>({
        ...DEFAULT_FILTER_STATE,
        ...(options.filter ?? {}),
      }),
      setFilterState: vi.fn((state: any) => accessories.filterState.set(state)),
      moveServicesToRoom: vi.fn(),
      setServicesHidden: vi.fn(),
      showAccessoryInformation: vi.fn(async () => false),
      viewMode: signal<'tiles' | 'list'>(options.viewMode ?? 'tiles'),
      setViewMode: vi.fn((mode: 'tiles' | 'list') => accessories.viewMode.set(mode)),
      getRoomNameForService: vi.fn((uniqueId: string) => accessories.rooms().find((room: any) => room.services.some((service: any) => service.uniqueId === uniqueId))?.name),
      addRoom: vi.fn((name: string) => {
        const trimmed = name.trim()
        const taken = accessories.rooms().some((room: any) => room.name.toLowerCase() === trimmed.toLowerCase())
        if (!trimmed || taken) {
          return false
        }
        accessories.rooms.update((current: any[]) => [
          ...current,
          { name: trimmed, services: [] },
        ])
        return true
      }),
      placeService: vi.fn(),
      placeRoom: vi.fn(),
      accessoryData,
      start: vi.fn(async () => undefined),
      stop: vi.fn(),
      saveLayout: vi.fn(),
      loadLayout: vi.fn(async () => undefined),
    }

    dragula = {
      createGroup: vi.fn(),
      destroy: vi.fn(),
      drop: vi.fn(() => dropEvents),
    }

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestTranslate(),
        provideFakes({
          settings,
          ws,
          modal,
          toastr,
          auth: makeAuth({
            user: { admin: options.admin ?? true },
          }),
        }),
        { provide: AccessoriesService, useValue: accessories },
        { provide: DragulaService, useValue: dragula },
      ],
    })

    // The tiles are covered by their own routing spec, and dragula needs a real
    // layout to do anything useful. The toolbar is real, so the page can hand
    // it the cursor, and NgbTooltip backs the header's `#layoutTip` reference
    TestBed.overrideComponent(AccessoriesComponent, {
      set: {
        imports: [
          NgTemplateOutlet,
          TranslatePipe,
          ConvertTempPipe,
          NgbTooltip,
          AccessoriesToolbarComponent,
        ],
        schemas: [NO_ERRORS_SCHEMA],
      },
    })

    fixture = TestBed.createComponent(AccessoriesComponent)
    fixture.detectChanges()
    await fixture.whenStable()

    for (let tick = 0; tick < 10; tick += 1) {
      await Promise.resolve()
    }

    return fixture.componentInstance
  }

  /** A room as the page receives it. */
  function roomOf(name: string, services: any[]): any {
    return { name, services }
  }

  /**
   * A service as the accessories page receives it.
   * @param overrides - fields to change
   */
  function makeService(overrides: Record<string, any> = {}): any {
    return {
      uniqueId: 'service-1',
      hidden: false,
      instance: { username: '0E:11:11:11:11:11', name: 'Homebridge' },
      ...overrides,
    }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('opening the page', () => {
    it('names itself in the page title', async () => {
      await open()

      expect(settings.setPageTitle).toHaveBeenCalledWith('menu.label_accessories')
    })

    it('starts the accessory feed', async () => {
      await open()

      expect(accessories.start).toHaveBeenCalled()
    })

    it('starts with the layout locked', async () => {
      const page = await open()

      // Rooms and tiles are only draggable once the user asks for it, or a
      // stray touch on a phone reorders their home
      expect(page.layoutLocked()).toBe(true)
      expect(page.manageLayoutMode).toBe(false)
    })

    it('stops the feed when the page closes', async () => {
      await open()

      TestBed.resetTestingModule()

      expect(accessories.stop).toHaveBeenCalled()
    })

    it('uses the saved filter, so the toolbar opens as the user left it', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
          showHidden: true,
        },
      })

      expect(page.filter().rooms).toEqual(['Kitchen'])
      expect(page.filter().showHidden).toBe(true)
    })

    it('does not offer the toolbar when no plugins are installed', async () => {
      const page = await open({
        env: { hasInstalledPlugins: false },
      })

      expect(page.hasPlugins()).toBe(false)
    })
  })

  describe('the page header', () => {
    /** Re-render after a change the page made to itself. */
    function render(): void {
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
    }

    function searchBar(): HTMLElement | null {
      return fixture.nativeElement.querySelector('#accessories-search-region')
    }

    function addRoomButton(): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.page-header-buttons [aria-label="accessories.button_add_room"]') as HTMLButtonElement
    }

    function manageLayoutButton(): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.page-header-buttons .accessories-manage-layout') as HTMLButtonElement
    }

    it('keeps the header buttons on one line, letting the title shrink instead', async () => {
      // On a phone the buttons would otherwise drop onto a second line
      await open()

      expectOneLineHeader(fixture.nativeElement)
    })

    it('keeps the Add Room and Manage Layout tooltips quiet while a toolbar menu is open', async () => {
      // Their tooltips drop down beside the menus and would cover part of one
      await open()
      const tips = [
        addRoomButton(),
        manageLayoutButton(),
      ]
        .map(button => fixture.debugElement.query(By.css(`[aria-label="${button.getAttribute('aria-label')}"]`)).injector.get(NgbTooltip))
      const toolbar = fixture.debugElement.query(By.directive(AccessoriesToolbarComponent)).componentInstance as AccessoriesToolbarComponent

      toolbar.menuOpenChange.emit(true)
      render()
      expect(tips.map(tip => tip.disableTooltip)).toEqual([true, true])

      toolbar.menuOpenChange.emit(false)
      render()
      expect(tips.map(tip => tip.disableTooltip)).toEqual([false, false])
    })

    it('opens the search bar from the Search button and puts the cursor in it', async () => {
      vi.useFakeTimers()
      const page = await open()
      expect(searchBar()).toBeNull()

      page.toggleSearch()
      render()
      await vi.advanceTimersByTimeAsync(0)

      expect(page.showSearchBar()).toBe(true)
      expect(document.activeElement).toBe(searchBar()!.querySelector('input.search-bar'))
    })

    it('clears the search when the bar is closed again', async () => {
      const page = await open({
        filter: { search: 'kettle' },
      })

      page.toggleSearch()
      render()

      // Left running with the bar hidden, the search would filter the page with
      // nothing on screen to show why
      expect(page.showSearchBar()).toBe(false)
      expect(page.filter().search).toBe('')
      expect(searchBar()).toBeNull()
    })

    it('opens with the search bar showing when a remembered search is still set', async () => {
      const page = await open({
        filter: { search: 'kettle' },
      })

      expect(page.showSearchBar()).toBe(true)
      expect(searchBar()).not.toBeNull()
    })

    it('joins Add Room to Manage Layout, tucked away while the layout is locked', async () => {
      // The same as the edit buttons behind Manage Layout on the status page
      await open()

      expect(addRoomButton().closest('.btn-group')).toBe(manageLayoutButton().closest('.btn-group'))
      expect(addRoomButton().classList).toContain('tucked')
      expect(addRoomButton().hasAttribute('inert')).toBe(true)
      expect(manageLayoutButton().classList).toContain('alone')
      expect(manageLayoutButton().getAttribute('aria-label')).toBe('accessories.manage_layout')
    })

    it('joins Search, Filters and Group and sort onto Add Room, all tucked away until Manage Layout is on', async () => {
      const page = await open()
      const viewButtons = () => [
        ...fixture.nativeElement.querySelectorAll('.accessories-search-button, .accessories-filters-button, .accessories-sort-button'),
      ] as HTMLButtonElement[]
      expect(viewButtons()).toHaveLength(3)
      // One button group, in this order
      const group = manageLayoutButton().closest('.page-header-buttons > .btn-group')!
      expect(group.firstElementChild!.tagName).toBe('APP-ACCESSORIES-TOOLBAR')
      expect(viewButtons().every(button => group.contains(button))).toBe(true)
      expect(viewButtons().every(button => button.classList.contains('tucked') && button.hasAttribute('inert'))).toBe(true)

      page.toggleManageLayout()
      render()
      expect(viewButtons().every(button => !button.classList.contains('tucked') && !button.hasAttribute('inert'))).toBe(true)

      page.toggleManageLayout()
      render()
      expect(viewButtons().every(button => button.classList.contains('tucked'))).toBe(true)
    })

    it('closes the search bar and clears its search when Manage Layout is switched off', async () => {
      // Its button tucks away, so the bar goes as that button would close it
      const page = await open()
      page.toggleManageLayout()
      page.toggleSearch()
      page.onFilterChange({
        ...page.filter(),
        search: 'kettle',
      })
      render()
      expect(searchBar()).not.toBeNull()

      page.toggleManageLayout()
      render()

      expect(page.showSearchBar()).toBe(false)
      expect(searchBar()).toBeNull()
      expect(page.filter().search).toBe('')
    })

    it('slides Add Room out and shows Manage Layout as switched on while it is on', async () => {
      const page = await open()

      page.toggleManageLayout()
      render()

      expect(addRoomButton().classList).not.toContain('tucked')
      expect(addRoomButton().hasAttribute('inert')).toBe(false)
      expect(manageLayoutButton().classList).toContain('active')
      expect(manageLayoutButton().classList).not.toContain('alone')
      expect(manageLayoutButton().querySelector('i')!.classList).toContain('primary-text')
    })

    it('names the button Save Layout while the layout is being managed', async () => {
      // The same button finishes the job, so it says what a click will do
      const page = await open()

      page.toggleManageLayout()
      render()
      expect(manageLayoutButton().getAttribute('aria-label')).toBe('accessories.save_layout')
      expect(manageLayoutButton().getAttribute('aria-pressed')).toBeNull()

      page.toggleManageLayout()
      render()
      expect(manageLayoutButton().getAttribute('aria-label')).toBe('accessories.manage_layout')
    })

    it('draws Manage Layout with the sliders, as on the status page', async () => {
      await open()

      const icon = manageLayoutButton().querySelector('i')!
      expect(icon.classList).toContain('fa-sliders')
      expect(icon.classList).not.toContain('fa-up-down-left-right')
    })
  })

  describe('the tile layout', () => {
    /** Render the tile blocks, which otherwise wait to scroll into view. */
    async function renderTiles(): Promise<HTMLElement[]> {
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      for (const block of await fixture.getDeferBlocks()) {
        await block.render(DeferBlockState.Complete)
      }
      return [
        ...fixture.nativeElement.querySelectorAll('.group-tiles'),
      ]
    }

    it('keeps the tiles spread across the row when manage layout is switched on', async () => {
      // Nothing moves on the switch, so the tile the user is aiming for stays
      // put. A filter keeps manage layout on this view rather than dragula's
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
        },
      })

      const spread = await renderTiles()
      expect(spread.length).toBeGreaterThan(0)
      expect(spread.every(tiles => tiles.classList.contains('tiles-spread'))).toBe(true)

      page.toggleManageLayout()
      const managing = await renderTiles()
      expect(managing.length).toBeGreaterThan(0)
      expect(managing.every(tiles => tiles.classList.contains('tiles-spread'))).toBe(true)
    })

    it('spreads the tiles in the dragula view too, with the last row lined up and nothing to drag in it', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
            makeService({ uniqueId: 'b' }),
          ]),
        ],
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()

      const bag = fixture.nativeElement.querySelector('.services-bag') as HTMLElement
      expect(bag.classList).toContain('tiles-spread')
      const fillers = [
        ...bag.querySelectorAll('.accessory-box-placeholder'),
      ]
      expect(fillers.length).toBeGreaterThan(0)
      // The fillers come after the tiles, and dragula leaves them where they are
      expect(bag.lastElementChild!.classList).toContain('accessory-box-placeholder')
      expect(fillers.every(filler => filler.classList.contains('no-drag'))).toBe(true)
    })

    it('keeps the room chevrons in the dragula view, so rooms can still be folded', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
          roomOf('Office', [
            makeService({ uniqueId: 'b' }),
          ]),
        ],
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      expect(page.usesDragula()).toBe(true)

      const toggles = [
        ...fixture.nativeElement.querySelectorAll('.group-toggle'),
      ] as HTMLButtonElement[]
      expect(toggles).toHaveLength(2)
      expect(fixture.nativeElement.querySelectorAll('.services-bag')).toHaveLength(2)

      toggles[0].click()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()

      expect(toggles[0].getAttribute('aria-expanded')).toBe('false')
      expect(fixture.nativeElement.querySelectorAll('.services-bag')).toHaveLength(1)
      // The same folded state as the normal view, so it carries across
      expect(page.isCollapsed(page.roomGroup({ name: 'Kitchen', services: [] }))).toBe(true)
    })

    it('shows the move cursor on the tiles in the dragula view', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()

      const tiles = [
        ...fixture.nativeElement.querySelectorAll('.services-bag .accessory-item'),
      ]
      expect(tiles.length).toBeGreaterThan(0)
      expect(tiles.every(tile => tile.classList.contains('cursor-move'))).toBe(true)
    })

    it('shows the move cursor on the tiles in the CDK view only while managing the layout', async () => {
      // With a filter, manage layout uses the CDK view. Outside it the tiles
      // cannot be dragged, so they keep their pointer
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
        },
      })

      const moveTiles = async () => {
        await renderTiles()
        return fixture.nativeElement.querySelectorAll('.group-tiles .accessory-item.cursor-move').length
      }
      expect(await moveTiles()).toBe(0)

      page.toggleManageLayout()
      expect(page.tilesDraggable()).toBe(true)
      expect(await moveTiles()).toBeGreaterThan(0)
    })

    it('keeps the room name rows the same height when the room settings buttons appear', async () => {
      // The settings button is taller than the room name. It overlaps the space
      // above and below instead, so the tiles do not jump down. Layout is not
      // measured here, so this checks the hooks the styles hang off
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()

      const settings = fixture.nativeElement.querySelector('[aria-label="accessories.button_edit_room"]') as HTMLElement
      expect(settings.classList).toContain('room-edit-btn')
      // The same gap under the room name as the normal view's group header
      expect(settings.parentElement!.classList).toContain('mb-1')
    })

    it('keeps the accessory count beside the room name in the dragula view', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
            makeService({ uniqueId: 'b' }),
          ]),
        ],
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      expect(page.usesDragula()).toBe(true)

      const count = fixture.nativeElement.querySelector('h5.drag-handle .group-count') as HTMLElement
      expect(count, 'the room count').not.toBeNull()
      expect(count.textContent!.trim()).toBe('· 2')
      // A press on the count still grabs the room name, which drags the room
      expect(count.classList).toContain('pe-none')
    })

    it('drags a room by its name in the filtered view, with no grip icon, as in the dragula view', async () => {
      // A grip before the room's arrow would push the name along when manage layout opens
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
        },
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      expect(page.manageFiltered()).toBe(true)

      expect(fixture.nativeElement.querySelector('.fa-grip-vertical')).toBeNull()
      const name = fixture.nativeElement.querySelector('.group-header h5.room-title') as HTMLElement
      expect(name.hasAttribute('cdkDragHandle')).toBe(true)
      expect(name.classList).toContain('cursor-move')
      expect(fixture.nativeElement.querySelector('.group-header')!.hasAttribute('cdkDragHandle')).toBe(false)
    })

    it('puts the room settings button at the right end of the row in the filtered view, as in the dragula view', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
        },
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      expect(page.manageFiltered()).toBe(true)

      const settings = fixture.nativeElement.querySelector('.group-header .room-edit-btn') as HTMLElement
      expect(settings, 'the room settings button').not.toBeNull()
      expect(settings.classList).toContain('ms-auto')
    })

    it('sorts the tiles across wrapping rows, not as a single column', async () => {
      await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
        },
      })

      const lists = await renderTiles()
      expect(lists.length).toBeGreaterThan(0)
      expect(lists.every(tiles => tiles.getAttribute('cdkDropListOrientation') === 'mixed')).toBe(true)
    })
  })

  describe('the filtered result', () => {
    it('shows the accessories of every room by default', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
          roomOf('Office', [
            makeService({ uniqueId: 'b' }),
          ]),
        ],
      })

      expect(page.groups().map(group => group.key)).toEqual(['Kitchen', 'Office'])
      expect(page.shownCount()).toBe(2)
      expect(page.totalCount()).toBe(2)
    })

    it('hides hidden accessories until the user asks for them', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
            makeService({ uniqueId: 'h', hidden: true }),
          ]),
        ],
      })

      expect(page.shownCount()).toBe(1)

      page.onFilterChange({
        ...page.filter(),
        showHidden: true,
      })

      expect(page.shownCount()).toBe(2)
    })

    it('narrows to the rooms picked', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
          roomOf('Office', [
            makeService({ uniqueId: 'b' }),
          ]),
        ],
        filter: {
          rooms: ['Office'],
        },
      })

      expect(page.groups().map(group => group.key)).toEqual(['Office'])
      expect(page.shownCount()).toBe(1)
    })

    it('searches the custom name, ignoring case', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a', customName: 'Kettle' }),
            makeService({ uniqueId: 'b', customName: 'Lamp' }),
          ]),
        ],
        filter: { search: 'KETT' },
      })

      expect(page.groups()[0].services.map(service => service.uniqueId)).toEqual(['a'])
    })

    it('filters by the bridge name each accessory advertises', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({
              uniqueId: 'a',
              instance: { username: 'AA:11', name: 'Kitchen Bridge' },
            }),
            makeService({
              uniqueId: 'b',
              instance: { username: 'BB:22', name: 'Homebridge' },
            }),
          ]),
        ],
        availableBridges: ['Kitchen Bridge', 'Homebridge'],
        filter: {
          bridges: ['Kitchen Bridge'],
        },
      })

      expect(page.groups()[0].services.map(service => service.uniqueId)).toEqual(['a'])
    })

    it('drops rooms with nothing left once a filter is on', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a', customName: 'Kettle' }),
          ]),
          roomOf('Office', [
            makeService({ uniqueId: 'b', customName: 'Lamp' }),
          ]),
        ],
        filter: { search: 'lamp' },
      })

      expect(page.groups().map(group => group.key)).toEqual(['Office'])
    })

    it('groups by category, keyed by the category', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a', type: 'Lightbulb' }),
            makeService({ uniqueId: 'b', type: 'TemperatureSensor' }),
          ]),
        ],
        filter: { groupBy: 'category' },
      })

      expect(page.groups().map(group => group.key)).toEqual(['lights', 'sensors'])
      expect(page.groups().map(group => group.label)).toEqual(['accessories.categories.lights', 'accessories.categories.sensors'])
    })

    it('sorts by name when asked', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'b', customName: 'Lamp' }),
            makeService({ uniqueId: 'a', customName: 'Kettle' }),
          ]),
        ],
        filter: { sortBy: 'name' },
      })

      expect(page.groups()[0].services.map(service => service.uniqueId)).toEqual(['a', 'b'])
    })

    it('shows absolutely everything in manage layout mode', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
            makeService({ uniqueId: 'h', hidden: true }),
          ]),
        ],
      })

      page.toggleManageLayout()
      fixture.detectChanges()

      // The drag model and the DOM must match one-to-one, so the hidden tile is still drawn
      expect(fixture.nativeElement.querySelectorAll('app-accessory-tile').length).toBe(2)
    })
  })

  describe('manage layout mode', () => {
    it('unlocks the layout and keeps the filter while on', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
          showHidden: true,
        },
      })

      page.toggleManageLayout()

      expect(page.manageLayoutMode).toBe(true)
      expect(page.layoutLocked()).toBe(false)
      expect(page.filter().rooms).toEqual(['Kitchen'])
      expect(page.filter().showHidden).toBe(true)
    })

    it('keeps the grouping, sort and filters unchanged when manage layout turns on and off', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          groupBy: 'category',
          sortBy: 'name',
          rooms: ['Kitchen'],
        },
      })
      const before = {
        ...page.filter(),
      }

      page.toggleManageLayout()
      expect(page.filter()).toEqual(before)

      page.toggleManageLayout()
      expect(page.manageLayoutMode).toBe(false)
      expect(page.layoutLocked()).toBe(true)
      expect(page.filter()).toEqual(before)
      expect(accessories.setFilterState).not.toHaveBeenCalled()
    })

    it('lets the user change the grouping, sort and filters while manage layout is on', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })
      page.toggleManageLayout()

      page.onFilterChange({
        ...page.filter(),
        groupBy: 'bridge',
        sortBy: 'name',
      })

      expect(page.filter().groupBy).toBe('bridge')
      expect(page.filter().sortBy).toBe('name')
      expect(page.manageLayoutMode).toBe(true)
    })

    it('keeps manage mode when a filter is picked, and keeps the layout unlocked', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
        filter: {
          rooms: ['Kitchen'],
        },
      })

      page.toggleManageLayout()
      page.onFilterChange({
        ...page.filter(),
        rooms: ['Office'],
      })

      expect(page.manageLayoutMode).toBe(true)
      expect(page.layoutLocked()).toBe(false)
      expect(page.filter().rooms).toEqual(['Office'])
    })

    it('places a dragged tile by where the pointer is across the row', async () => {
      // The tiles sit side by side, so reading the pointer up and down only
      // dropped a tile dragged to the right before the first tile in the row
      await open()

      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const roomsGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'rooms-bag')![1]
      expect(servicesGroup.direction).toBe('horizontal')
      // Rooms stack one above another, so they keep the up and down default
      expect(roomsGroup.direction).toBeUndefined()
    })

    it('only allows dragging while in manage layout mode', async () => {
      const page = await open()
      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const roomsGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'rooms-bag')![1]
      const handle = document.createElement('div')
      handle.classList.add('drag-handle')
      const tile = document.createElement('div')

      expect(servicesGroup.moves(tile, null, tile)).toBe(false)
      expect(roomsGroup.moves(null, null, handle)).toBe(false)

      page.toggleManageLayout()

      expect(servicesGroup.moves(tile, null, tile)).toBe(true)
      expect(roomsGroup.moves(null, null, handle)).toBe(true)
    })

    it('needs the handle to drag a room', async () => {
      const page = await open()
      page.toggleManageLayout()
      const roomsGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'rooms-bag')![1]

      // Rooms move by their handle only, so dragging a tile does not take the
      // whole room with it
      expect(roomsGroup.moves(null, null, document.createElement('div'))).toBe(false)
    })

    it('refuses to drag a tile marked no-drag', async () => {
      const page = await open()
      page.toggleManageLayout()
      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const tile = document.createElement('div')
      tile.classList.add('no-drag')

      expect(servicesGroup.moves(tile, null, tile)).toBe(false)
    })

    it('saves the layout after a drop', async () => {
      vi.useFakeTimers()
      await open()

      dropEvents.next({})
      await vi.advanceTimersByTimeAsync(0)

      // Deferred a tick so dragula has finished mutating the model first
      expect(accessories.saveLayout).toHaveBeenCalled()
    })

    it('tears down its drag groups when the page closes', async () => {
      await open()

      TestBed.resetTestingModule()

      // The groups are registered globally, so leaving them behind would let a
      // later page drag things it should not
      expect(dragula.destroy).toHaveBeenCalledWith('rooms-bag')
      expect(dragula.destroy).toHaveBeenCalledWith('services-bag')
    })
  })

  describe('the toolbar filter', () => {
    it('applies the filter the toolbar emits, and saves it', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })

      page.onFilterChange({
        ...page.filter(),
        search: 'kettle',
      })

      expect(accessories.setFilterState).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'kettle' }))
      expect(page.filter().search).toBe('kettle')
    })
  })

  describe('collapsing groups', () => {
    afterEach(() => {
      localStorage.clear()
    })

    it('collapses a group and remembers it', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })

      page.toggleGroup(page.groups()[0])

      expect(page.isCollapsed(page.groups()[0])).toBe(true)
      expect(localStorage.getItem('accessories-collapsed-v1')).toContain('room:Kitchen')
    })

    /**
     * Press and release the pointer on an element, as a click or a drag does.
     * @param element - where the pointer goes down
     * @param moveBy - how far the pointer moves before it comes up
     */
    function pressAndRelease(element: HTMLElement, moveBy = 0): void {
      element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }))
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10 + moveBy, clientY: 10 }))
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
    }

    it('folds and opens a group from a click on its name, the same as its arrow', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })
      for (const block of await fixture.getDeferBlocks()) {
        await block.render(DeferBlockState.Complete)
      }

      const name = fixture.nativeElement.querySelector('.group-header h5.group-name-toggle') as HTMLElement
      expect(name, 'the group name').not.toBeNull()
      pressAndRelease(name)
      expect(page.isCollapsed(page.groups()[0])).toBe(true)
      expect(fixture.nativeElement.querySelector('.group-toggle')!.getAttribute('aria-expanded')).toBe('false')

      pressAndRelease(name)
      expect(page.isCollapsed(page.groups()[0])).toBe(false)
    })

    it('folds a room from a click on its name in the dragula view too', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })
      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      expect(page.usesDragula()).toBe(true)

      pressAndRelease(fixture.nativeElement.querySelector('h5.drag-handle.group-name-toggle'))

      expect(page.isCollapsed(page.roomGroup({ name: 'Kitchen', services: [] }))).toBe(true)
    })

    it('does not fold a room when its name is dragged, as the name is also what moves the room', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })
      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()

      pressAndRelease(fixture.nativeElement.querySelector('h5.drag-handle.group-name-toggle'), 30)

      expect(page.isCollapsed(page.roomGroup({ name: 'Kitchen', services: [] }))).toBe(false)
    })

    it('opens with the groups collapsed last time', async () => {
      localStorage.setItem('accessories-collapsed-v1', JSON.stringify(['room:Kitchen']))
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })

      expect(page.isCollapsed(page.groups()[0])).toBe(true)
    })

    it('ignores saved data it cannot read', async () => {
      localStorage.setItem('accessories-collapsed-v1', '{not json')
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })

      expect(page.isCollapsed(page.groups()[0])).toBe(false)
    })

    it('offers no Collapse all or Expand all link, as each room folds on its own', async () => {
      await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
          roomOf('Office', [
            makeService({ uniqueId: 'b' }),
          ]),
        ],
      })

      // The rooms wait to scroll into view, so render them first
      for (const block of await fixture.getDeferBlocks()) {
        await block.render(DeferBlockState.Complete)
      }
      expect(fixture.nativeElement.querySelectorAll('.group-toggle')).toHaveLength(2)
      expect(fixture.nativeElement.textContent).not.toContain('accessories.collapse_all')
      expect(fixture.nativeElement.textContent).not.toContain('accessories.expand_all')
    })
  })

  describe('room badges', () => {
    it('hides the badges that are zero', async () => {
      await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a', type: 'Switch' }),
          ]),
        ],
      })
      fixture.detectChanges()

      expect(fixture.nativeElement.querySelectorAll('.badge-summary').length).toBe(0)
    })

    it('shows the average temperature of the room', async () => {
      await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({
              uniqueId: 'a',
              type: 'TemperatureSensor',
              values: { CurrentTemperature: 20 },
            }),
            makeService({
              uniqueId: 'b',
              type: 'TemperatureSensor',
              values: { CurrentTemperature: 22 },
            }),
          ]),
        ],
      })
      fixture.detectChanges()

      const badges = fixture.nativeElement.querySelectorAll('.badge-summary')
      expect(badges.length).toBe(1)
      expect(badges[0].textContent).toContain('21')
    })

    it('keeps the badges when manage layout switches to the dragula view, so the header does not change', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({
              uniqueId: 'a',
              type: 'TemperatureSensor',
              values: { CurrentTemperature: 20 },
            }),
          ]),
        ],
      })

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      expect(page.usesDragula()).toBe(true)

      const badges = fixture.nativeElement.querySelectorAll('.badge-summary')
      expect(badges.length).toBe(1)
      expect(badges[0].textContent).toContain('20')
    })
  })

  describe('the rooms', () => {
    it('reads and writes the layout through the service', async () => {
      const page = await open({
        rooms: [
          { name: 'Default Room', isDefault: true, services: [] },
        ],
      })

      expect(page.rooms.map(room => room.name)).toEqual(['Default Room'])

      page.rooms = [
        { name: 'Kitchen', services: [] },
      ]
      // The service owns this so it survives navigation, and the setter is what
      // dragula's two-way binding writes through
      expect(accessories.rooms().map((room: any) => room.name)).toEqual(['Kitchen'])
    })

    it('replaces only the room that was reordered', async () => {
      const kitchen = {
        name: 'Kitchen',
        services: [
          makeService(),
        ],
      }
      const hall = { name: 'Hall', services: [] }
      const page = await open({
        rooms: [kitchen, hall],
      })

      page.onServicesReorder(kitchen, [])

      const [first, second] = accessories.rooms()
      expect(first.services).toEqual([])
      // The other room is the same object, so nothing about it re-renders
      expect(second).toBe(hall)
    })

    it('opens the add room modal', async () => {
      const page = await open()

      void page.addRoom()

      expect(modal.lastOpened()?.content).toBe(AddRoomComponent)
    })

    it('opens the support modal', async () => {
      const page = await open()

      page.openSupport()

      expect(modal.lastOpened()?.content).toBe(AccessorySupportComponent)
    })
  })

  describe('bridge names from the socket', () => {
    it('connects to both namespaces it needs', async () => {
      await open()

      // Bridge names come from the child-bridge feed, not from the accessory
      // data, so the page needs its own subscription
      expect(ws.connectToNamespace).toHaveBeenCalledWith('child-bridges')
      expect(statusIo).toBeDefined()
      expect(childIo).toBeDefined()
    })

    it('learns the child bridge names from the socket', async () => {
      const page = await open({
        childBridges: [
          { username: '0E:11:11:11:11:11', name: 'Kitchen Bridge' },
        ],
        rooms: [
          roomOf('Kitchen', [
            makeService(),
          ]),
        ],
        availableBridges: ['Kitchen Bridge'],
        filter: {
          bridges: ['Kitchen Bridge'],
        },
      })

      // The name the user gave the bridge only exists on this feed, and it is
      // what the filter matches against
      expect(page.shownCount()).toBe(1)
    })

    it('picks up a bridge renamed while the page is open', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService(),
          ]),
        ],
        availableBridges: ['Kitchen Bridge'],
        filter: {
          bridges: ['Kitchen Bridge'],
        },
      })
      expect(page.shownCount()).toBe(0)

      childIo.socket.fire('child-bridge-status-update', { username: '0E:11:11:11:11:11', name: 'Kitchen Bridge' })

      expect(page.shownCount()).toBe(1)
    })

    it('re-reads the available bridges when the accessories change', async () => {
      const page = await open({ availableBridges: [] })

      accessoryData.next([
        makeService(),
      ])
      await Promise.resolve()

      // A plugin restarting adds and removes bridges, so the filter list cannot
      // be worked out once at startup
      expect(page.availableBridges()).toBeDefined()
    })
  })

  describe('what a non-admin sees', () => {
    it('knows the user is not an admin', async () => {
      const page = await open({ admin: false })

      expect(page.isAdmin).toBe(false)
    })

    it('reports whether accessory control is switched on at all', async () => {
      expect((await open({
        env: { enableAccessories: false },
      })).enableAccessories).toBe(false)
      expect((await open()).enableAccessories).toBe(true)
    })
  })

  /**
   * Adding, renaming and deleting rooms.
   *
   * ⚠️ **Deleting a room must not delete the accessories in it.** They are moved to
   * the default room first — and if the room being deleted *is* the default, another
   * room becomes the default and takes them. Getting this wrong loses tiles from the
   * page entirely, and the layout is then saved in that state.
   */
  describe('managing the rooms', () => {
    const room = (name: string, overrides: Record<string, any> = {}) => ({
      name,
      isDefault: false,
      services: [],
      ...overrides,
    })

    async function settle() {
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve()
      }
    }

    describe('adding one', () => {
      it('tells the modal which rooms already exist', async () => {
        // So it can refuse a duplicate name
        const page = await open({
          rooms: [
            room('Kitchen'),
          ],
        })

        void page.addRoom()
        await settle()

        expect(modal.lastOpened()!.content).toBe(AddRoomComponent)
        expect(modal.dataFor(ADD_ROOM_MODAL_DATA)?.existingRooms).toHaveLength(1)
      })

      it('adds the room and saves the layout', async () => {
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
          ],
        })

        void page.addRoom()
        await settle()
        modal.lastOpened()!.ref.close({ name: 'Hall', isDefault: false })
        await settle()

        expect(accessories.rooms().map((r: any) => r.name)).toEqual(['Kitchen', 'Hall'])
        expect(accessories.saveLayout).toHaveBeenCalled()
      })

      it('adds it empty, so no accessory moves into it by surprise', async () => {
        const page = await open({ rooms: [] })

        void page.addRoom()
        await settle()
        modal.lastOpened()!.ref.close({ name: 'Hall', isDefault: false })
        await settle()

        expect(accessories.rooms()[0].services).toEqual([])
      })

      it('makes it the only default when it is added as one', async () => {
        // Two default rooms would fight over every new accessory
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
          ],
        })

        void page.addRoom()
        await settle()
        modal.lastOpened()!.ref.close({ name: 'Hall', isDefault: true })
        await settle()

        expect(accessories.rooms().filter((r: any) => r.isDefault).map((r: any) => r.name)).toEqual(['Hall'])
      })

      it('leaves the layout alone when the modal is dismissed', async () => {
        const page = await open({
          rooms: [
            room('Kitchen'),
          ],
        })

        void page.addRoom()
        await settle()
        modal.lastOpened()!.ref.dismiss()
        await settle()

        expect(accessories.rooms()).toHaveLength(1)
        expect(accessories.saveLayout).not.toHaveBeenCalled()
      })

      it('adds nothing for a nameless room', async () => {
        const page = await open({
          rooms: [
            room('Kitchen'),
          ],
        })

        void page.addRoom()
        await settle()
        modal.lastOpened()!.ref.close({ name: '', isDefault: false })
        await settle()

        expect(accessories.rooms()).toHaveLength(1)
      })

      it('unlocks the layout, so the new room can be filled', async () => {
        const page = await open({
          rooms: [
            room('Kitchen'),
          ],
        })
        expect(page.layoutLocked()).toBe(true)

        void page.addRoom()
        await settle()
        modal.lastOpened()!.ref.close({ name: 'Hall', isDefault: false })
        await settle()

        expect(page.layoutLocked()).toBe(false)
      })
    })

    describe('renaming one', () => {
      it('tells the modal the room it is editing, and which one that is', async () => {
        const page = await open({
          rooms: [
            room('Kitchen'),
            room('Hall'),
          ],
        })

        void page.editRoom(1)
        await settle()

        expect(modal.lastOpened()!.content).toBe(EditRoomComponent)
        expect(modal.dataFor(EDIT_ROOM_MODAL_DATA)).toMatchObject({ roomName: 'Hall', currentRoomIndex: 1 })
      })

      it('renames it in place, keeping its accessories', async () => {
        const service = makeService()
        const page = await open({
          rooms: [
            room('Kitchen', {
              services: [service],
            }),
          ],
        })

        void page.editRoom(0)
        await settle()
        modal.lastOpened()!.ref.close({ name: 'Kitchenette', isDefault: false })
        await settle()

        expect(accessories.rooms()[0]).toMatchObject({
          name: 'Kitchenette',
          services: [service],
        })
        expect(accessories.saveLayout).toHaveBeenCalled()
      })

      it('moves the default over when a room is made the default', async () => {
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
            room('Hall'),
          ],
        })

        void page.editRoom(1)
        await settle()
        modal.lastOpened()!.ref.close({ name: 'Hall', isDefault: true })
        await settle()

        expect(accessories.rooms().map((r: any) => r.isDefault)).toEqual([false, true])
      })

      it('does nothing for a room index that is not there', async () => {
        const page = await open({
          rooms: [
            room('Kitchen'),
          ],
        })

        await page.editRoom(5)

        expect(modal.opened).toEqual([])
      })

      it('leaves the room alone when the modal is dismissed', async () => {
        const page = await open({
          rooms: [
            room('Kitchen'),
          ],
        })

        void page.editRoom(0)
        await settle()
        modal.lastOpened()!.ref.dismiss()
        await settle()

        expect(accessories.rooms()[0].name).toBe('Kitchen')
        expect(accessories.saveLayout).not.toHaveBeenCalled()
      })

      it('ignores a blank name', async () => {
        const page = await open({
          rooms: [
            room('Kitchen'),
          ],
        })

        void page.editRoom(0)
        await settle()
        modal.lastOpened()!.ref.close({ name: '', isDefault: false })
        await settle()

        expect(accessories.rooms()[0].name).toBe('Kitchen')
      })
    })

    describe('deleting one', () => {
      it('moves its accessories into the default room', async () => {
        // ⚠️ The whole point: they would otherwise vanish from the page, and the
        // layout would be saved without them
        const service = makeService()
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
            room('Spare', {
              services: [service],
            }),
          ],
        })

        void page.editRoom(1)
        await settle()
        modal.lastOpened()!.ref.close({ delete: true })
        await settle()

        expect(accessories.rooms().map((r: any) => r.name)).toEqual(['Kitchen'])
        expect(accessories.rooms()[0].services).toEqual([service])
      })

      it('hands the accessories of a deleted default room to another room', async () => {
        const service = makeService()
        const page = await open({
          rooms: [
            room('Kitchen', {
              isDefault: true,
              services: [service],
            }),
            room('Hall'),
          ],
        })

        void page.editRoom(0)
        await settle()
        modal.lastOpened()!.ref.close({ delete: true })
        await settle()

        expect(accessories.rooms().map((r: any) => r.name)).toEqual(['Hall'])
        expect(accessories.rooms()[0].services).toEqual([service])
      })

      it('makes the receiving room the new default', async () => {
        // Something has to be the default, or the next new accessory has nowhere
        // to land
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
            room('Hall'),
          ],
        })

        void page.editRoom(0)
        await settle()
        modal.lastOpened()!.ref.close({ delete: true })
        await settle()

        expect(accessories.rooms()[0]).toMatchObject({ name: 'Hall', isDefault: true })
      })

      it('leaves the default where it is when deleting another room', async () => {
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
            room('Spare'),
          ],
        })

        void page.editRoom(1)
        await settle()
        modal.lastOpened()!.ref.close({ delete: true })
        await settle()

        expect(accessories.rooms()[0]).toMatchObject({ name: 'Kitchen', isDefault: true })
      })

      it('copes with a layout that has no default room at all', async () => {
        // Older layouts predate the default-room flag
        const service = makeService()
        const page = await open({
          rooms: [
            room('Kitchen'),
            room('Spare', {
              services: [service],
            }),
          ],
        })

        void page.editRoom(1)
        await settle()
        modal.lastOpened()!.ref.close({ delete: true })
        await settle()

        expect(accessories.rooms()[0].services).toEqual([service])
      })

      it('saves the layout afterwards', async () => {
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
            room('Spare'),
          ],
        })

        void page.editRoom(1)
        await settle()
        modal.lastOpened()!.ref.close({ delete: true })
        await settle()

        expect(accessories.saveLayout).toHaveBeenCalled()
      })

      it('does not rename anything on the way out', async () => {
        const page = await open({
          rooms: [
            room('Kitchen', { isDefault: true }),
            room('Spare'),
          ],
        })

        void page.editRoom(1)
        await settle()
        modal.lastOpened()!.ref.close({ delete: true })
        await settle()

        expect(accessories.rooms().map((r: any) => r.name)).toEqual(['Kitchen'])
      })
    })
  })

  /**
   * Keeping the bridge filter in step with what is on the page.
   *
   * ⚠️ **The bridge names arrive after the accessories do.** They come over a
   * separate socket, so an early pass sees fewer bridges than the last one — and
   * shrinking the list would deselect bridges the user is filtering by, hiding
   * their accessories for no reason. The list therefore only ever grows.
   */
  describe('the list of bridges to filter by', () => {
    const service = (username: string, name: string) => makeService({
      instance: { username, name },
    })
    const room = (services: any[]) => ({ name: 'Kitchen', isDefault: true, services })

    /** Recompute the list from the current rooms. */
    function recompute(page: any) {
      page.updateAvailableBridges()
    }

    it('names a child bridge from the child-bridge feed and the main bridge from its advertised name', async () => {
      const page = await open({
        rooms: [
          room([
            service('0E:11:11:11:11:11', 'homebridge'),
            service('0E:22:22:22:22:22', 'Hue Bridge 3F2A'),
          ]),
        ],
        childBridges: [
          { username: '0E:22:22:22:22:22', name: 'Hue' },
        ],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['homebridge', 'Hue'])
      const names = page.labelledRooms()[0].services.map((s: any) => s.instance.name)
      expect(names).toEqual(['homebridge', 'Hue'])
    })

    it('lists the bridge each accessory belongs to', async () => {
      const page = await open({
        rooms: [
          room([
            service('0E:11:11:11:11:11', 'Homebridge'),
            service('0E:22:22:22:22:22', 'Kitchen Bridge'),
          ]),
        ],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Homebridge', 'Kitchen Bridge'])
    })

    it('puts homebridge itself first, then the rest by name', async () => {
      // It is the one everybody has, and the list reads better with it at the top
      const page = await open({
        rooms: [
          room([
            service('0E:33:33:33:33:33', 'Zebra Bridge'),
            service('0E:11:11:11:11:11', 'Homebridge'),
            service('0E:22:22:22:22:22', 'Apple Bridge'),
          ]),
        ],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Homebridge', 'Apple Bridge', 'Zebra Bridge'])
    })

    it('names each bridge by the name it advertises', async () => {
      const page = await open({
        rooms: [
          room([
            service('0E:22:22:22:22:22', 'Kitchen Bridge'),
          ]),
        ],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Kitchen Bridge'])
    })

    it('lists a bridge once however many accessories it has', async () => {
      const page = await open({
        rooms: [
          room([
            service('0E:11:11:11:11:11', 'Homebridge'),
            service('0E:11:11:11:11:11', 'Homebridge'),
          ]),
        ],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Homebridge'])
    })

    it('ignores an accessory with no bridge attached', async () => {
      const page = await open({
        rooms: [
          room([
            makeService({ instance: undefined }),
          ]),
        ],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual([])
    })

    it('lists the bridges now present, dropping one that has gone', async () => {
      // ⚠️ Only when the new list is not *shorter* than the old one — a shorter list
      // is treated as the names not having arrived yet (see the case below), so a
      // bridge that really has gone is dropped when another appears in its place
      const page = await open({
        rooms: [
          room([
            service('0E:11:11:11:11:11', 'Apple Bridge'),
            service('0E:33:33:33:33:33', 'New Bridge'),
          ]),
        ],
        availableBridges: ['Apple Bridge', 'Gone Bridge'],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Apple Bridge', 'New Bridge'])
    })

    it('keeps a bridge in the list when the new pass is shorter', async () => {
      // The other half of the same rule: nothing is removed on a shrinking pass,
      // because the names may simply not have arrived yet
      const page = await open({
        rooms: [
          room([
            service('0E:11:11:11:11:11', 'Apple Bridge'),
          ]),
        ],
        availableBridges: ['Apple Bridge', 'Kitchen Bridge'],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Apple Bridge', 'Kitchen Bridge'])
    })

    it('ignores a pass that sees fewer bridges than the last one', async () => {
      // ⚠️ The race: the names arrive on their own socket, so an early pass can see
      // fewer bridges. Shrinking here would deselect bridges the user is filtering
      // by and hide their accessories
      const page = await open({
        rooms: [
          room([
            service('0E:11:11:11:11:11', 'Homebridge'),
          ]),
        ],
        availableBridges: ['Homebridge', 'Kitchen Bridge'],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Homebridge', 'Kitchen Bridge'])
    })

    it('changes nothing when the list is the same as before', async () => {
      const page = await open({
        rooms: [
          room([
            service('0E:11:11:11:11:11', 'Homebridge'),
          ]),
        ],
        availableBridges: ['Homebridge'],
      })

      recompute(page)

      expect(accessories.availableBridges()).toEqual(['Homebridge'])
    })
  })

  describe('moving tiles', () => {
    it('shows no per-tile move menu on the tiles, and moves tiles by drag only', async () => {
      await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'kettle' }),
          ]),
          roomOf('Office', []),
        ],
        filter: {
          groupBy: 'room',
          rooms: ['Kitchen'],
        },
      })

      expect(fixture.nativeElement.querySelector('.accessory-move')).toBeNull()
      expect(fixture.nativeElement.querySelector('.accessory-move-toggle')).toBeNull()
    })

    it('does not move tiles between rooms outside manage layout, even with a filter on', async () => {
      // Tiles only move while the layout is being managed, so a slip of the
      // mouse in the normal view cannot move an accessory to another room
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'kettle' }),
          ]),
          roomOf('Office', []),
        ],
        filter: {
          groupBy: 'room',
          rooms: ['Kitchen'],
        },
      })

      expect(page.tilesDraggable()).toBe(false)
      page.onRoomDrop({
        previousContainer: { data: 'Kitchen' },
        container: { data: 'Office' },
        item: { data: 'kettle' },
      } as any)

      expect(accessories.moveServicesToRoom).not.toHaveBeenCalled()
      expect(accessories.placeService).not.toHaveBeenCalled()
    })
  })

  describe('manage layout with a filter', () => {
    /** Kitchen has a hidden tile between visible ones; the filter keeps Kitchen and Office in view */
    async function openFiltered() {
      return open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
            makeService({ uniqueId: 'h', hidden: true }),
            makeService({ uniqueId: 'b' }),
            makeService({ uniqueId: 'c' }),
          ]),
          roomOf('Hall', [
            makeService({ uniqueId: 'hall-1' }),
          ]),
          roomOf('Office', [
            makeService({ uniqueId: 'x' }),
            makeService({ uniqueId: 'y' }),
          ]),
        ],
        filter: {
          groupBy: 'room',
          rooms: ['Kitchen', 'Office'],
        },
      })
    }

    it('places a tile reordered within a room by its visible neighbours', async () => {
      const page = await openFiltered()
      page.toggleManageLayout()
      const group = { data: 'Kitchen' }

      // Visible Kitchen is a, b, c. c moves to the top.
      page.onRoomDrop({
        previousContainer: group,
        container: group,
        item: { data: 'c' },
        previousIndex: 2,
        currentIndex: 0,
      } as any)

      expect(accessories.placeService).toHaveBeenCalledWith('c', 'Kitchen', 'a', null)
      expect(accessories.moveServicesToRoom).not.toHaveBeenCalled()
    })

    it('places a tile moved into another room between its visible neighbours', async () => {
      const page = await openFiltered()
      page.toggleManageLayout()

      // Visible Office is x, y. a is dropped at position 1, between x and y.
      page.onRoomDrop({
        previousContainer: { data: 'Kitchen' },
        container: { data: 'Office' },
        item: { data: 'a' },
        previousIndex: 0,
        currentIndex: 1,
      } as any)

      expect(accessories.placeService).toHaveBeenCalledWith('a', 'Office', 'y', 'x')
    })

    it('reorders a room by its visible neighbours', async () => {
      const page = await openFiltered()
      page.toggleManageLayout()

      // Every room is a row now, Kitchen, Hall, Office. Kitchen moves to the end, after Office.
      page.onRoomReorder({
        previousIndex: 0,
        currentIndex: 2,
      } as any)

      expect(accessories.placeRoom).toHaveBeenCalledWith('Kitchen', null, 'Office')
    })

    it('uses dragula with no filter, and CDK with a filter, never both', async () => {
      const page = await open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'a' }),
          ]),
        ],
      })
      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const tile = document.createElement('div')

      page.toggleManageLayout()
      expect(page.usesDragula()).toBe(true)
      expect(page.manageFiltered()).toBe(false)
      expect(page.tilesDraggable()).toBe(false)
      expect(servicesGroup.moves(tile, null, tile)).toBe(true)

      page.onFilterChange({
        ...page.filter(),
        rooms: ['Kitchen'],
      })
      expect(page.usesDragula()).toBe(false)
      expect(page.manageFiltered()).toBe(true)
      expect(page.tilesDraggable()).toBe(true)
      expect(servicesGroup.moves(tile, null, tile)).toBe(false)
    })

    it('renders every room in filtered manage mode, including empty ones', async () => {
      const page = await openFiltered()
      page.toggleManageLayout()
      fixture.detectChanges()

      // Hall has only filtered-out services, so it has no visible tiles but is still a row
      expect(fixture.nativeElement.querySelectorAll('section.accessory-group').length).toBe(3)
      expect(fixture.nativeElement.textContent).toContain('accessories.manage_no_matches')
    })

    it('drops a tile into an empty room, placed at the end of its full list', async () => {
      const page = await openFiltered()
      page.toggleManageLayout()

      page.onRoomDrop({
        previousContainer: { data: 'Kitchen' },
        container: { data: 'Hall' },
        item: { data: 'a' },
        previousIndex: 0,
        currentIndex: 0,
      } as any)

      expect(accessories.placeService).toHaveBeenCalledWith('a', 'Hall', null, null)
    })

    it('reorders an empty room by its neighbours', async () => {
      const page = await openFiltered()
      page.toggleManageLayout()

      // Rows are Kitchen, Hall, Office. Hall moves to the top, before Kitchen.
      page.onRoomReorder({
        previousIndex: 1,
        currentIndex: 0,
      } as any)

      expect(accessories.placeRoom).toHaveBeenCalledWith('Hall', 'Kitchen', null)
    })
  })

  describe('manage layout views', () => {
    /**
     * The hint for the view shows once, in an info toast rather than a line on
     * the page, and ends by saying how to save.
     * @param hint - the translation key of the view's hint
     */
    /** The toast for the view. `save` is false for a view where nothing can move, so nothing needs saving */
    function expectManageToast(hint: string, save = true): void {
      expect(toastr.at('info')).toHaveLength(1)
      expect(toastr.last()!.message).toBe(save
        ? `${hint} accessories.manage_layout_save`
        : hint)
      // Named after the button, as its tooltip is
      expect(toastr.last()!.title).toBe('accessories.manage_layout')
      expect(fixture.nativeElement.textContent).not.toContain(hint)
    }

    it('closes the hint when manage layout is switched off again', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'manual' })

      page.toggleManageLayout()
      page.toggleManageLayout()

      expect(toastr.at('info')).toHaveLength(1)
      expect(toastr.clear).toHaveBeenCalledWith(toastr.last()!.toastId)
    })

    it('shows the hint only once while the page stays open', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'manual' })

      page.toggleManageLayout()
      page.toggleManageLayout()
      page.toggleManageLayout()

      expect(toastr.at('info')).toHaveLength(1)
    })

    it('closes the hint when the page is left, and shows it again on the next visit', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'manual' })
      page.toggleManageLayout()

      fixture.destroy()
      expect(toastr.clear).toHaveBeenCalledWith(toastr.last()!.toastId)

      const nextVisit = await openView({ groupBy: 'room', sortBy: 'manual' })
      nextVisit.toggleManageLayout()
      expect(toastr.at('info')).toHaveLength(1)
    })

    /** Two rooms, one with two tiles, so a drop has something to move */
    async function openView(filter: Record<string, any>) {
      return open({
        rooms: [
          roomOf('Kitchen', [
            makeService({ uniqueId: 'kettle' }),
            makeService({ uniqueId: 'ceiling' }),
          ]),
          roomOf('Office', []),
        ],
        filter,
      })
    }

    it('uses dragula for room grouping in manual sort with no filter, and shows the layout hint', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'manual' })
      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const tile = document.createElement('div')

      page.toggleManageLayout()
      fixture.detectChanges()

      expect(page.manageView()).toBe('dragula')
      expect(page.usesDragula()).toBe(true)
      expect(page.manageFiltered()).toBe(false)
      expect(page.manageSorted()).toBe(false)
      expect(page.tilesDraggable()).toBe(false)
      expect(servicesGroup.moves(tile, null, tile)).toBe(true)
      expectManageToast('accessories.manage_layout_hint')
    })

    it('uses CDK with every room and room reordering for room grouping in manual sort with a filter', async () => {
      const page = await openView({
        groupBy: 'room',
        sortBy: 'manual',
        rooms: ['Kitchen'],
      })
      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const tile = document.createElement('div')

      page.toggleManageLayout()
      fixture.detectChanges()

      expect(page.manageView()).toBe('filtered')
      expect(page.usesDragula()).toBe(false)
      expect(page.manageFiltered()).toBe(true)
      expect(page.tilesDraggable()).toBe(true)
      expect(page.displayGroups().map(group => group.key)).toEqual(['Kitchen', 'Office'])
      expect(servicesGroup.moves(tile, null, tile)).toBe(false)
      expectManageToast('accessories.manage_filtered_hint')
    })

    it('moves tiles between rooms only, with room reordering off, for room grouping in another sort', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'name' })
      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const tile = document.createElement('div')

      page.toggleManageLayout()
      fixture.detectChanges()

      expect(page.manageView()).toBe('sorted')
      expect(page.usesDragula()).toBe(false)
      expect(page.manageFiltered()).toBe(false)
      expect(page.manageSorted()).toBe(true)
      expect(page.tilesDraggable()).toBe(true)
      expect(servicesGroup.moves(tile, null, tile)).toBe(false)
      expectManageToast('accessories.manage_sorted_hint')
    })

    it('disables tile drag when not grouped by room, and shows the group-by-room hint', async () => {
      const page = await openView({ groupBy: 'category' })

      page.toggleManageLayout()
      fixture.detectChanges()

      expect(page.manageView()).toBe('ungrouped')
      expect(page.usesDragula()).toBe(false)
      expect(page.tilesDraggable()).toBe(false)
      expect(page.manageRoomRows()).toBe(false)
      expectManageToast('accessories.manage_ungrouped_hint', false)
    })

    it('moves a tile into another room when sorted, appending it, with one call', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'name' })
      page.toggleManageLayout()

      page.onRoomDrop({
        previousContainer: { data: 'Kitchen' },
        container: { data: 'Office' },
        item: { data: 'kettle' },
      } as any)

      expect(accessories.moveServicesToRoom).toHaveBeenCalledTimes(1)
      expect(accessories.moveServicesToRoom).toHaveBeenCalledWith(['kettle'], 'Office')
      expect(accessories.placeService).not.toHaveBeenCalled()
    })

    it('does nothing for a drop within the same room when sorted', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'name' })
      page.toggleManageLayout()
      const group = { data: 'Kitchen' }

      page.onRoomDrop({
        previousContainer: group,
        container: group,
        item: { data: 'kettle' },
        previousIndex: 0,
        currentIndex: 1,
      } as any)

      expect(accessories.moveServicesToRoom).not.toHaveBeenCalled()
      expect(accessories.placeService).not.toHaveBeenCalled()
    })

    it('does not reorder rooms when sorted', async () => {
      const page = await openView({ groupBy: 'room', sortBy: 'name' })
      page.toggleManageLayout()

      page.onRoomReorder({ previousIndex: 0, currentIndex: 1 } as any)

      expect(accessories.placeRoom).not.toHaveBeenCalled()
    })

    it('does not move tiles between groups when not grouped by room, even in manage layout', async () => {
      const page = await openView({ groupBy: 'category' })
      page.toggleManageLayout()

      page.onRoomDrop({
        previousContainer: { data: 'Kitchen' },
        container: { data: 'Office' },
        item: { data: 'kettle' },
      } as any)

      expect(accessories.moveServicesToRoom).not.toHaveBeenCalled()
      expect(accessories.placeService).not.toHaveBeenCalled()
    })
  })

  /**
   * Picking many accessories to move, hide or unhide at once, and the compact list view. Both are
   * for a house with a lot of accessories, where doing these one tile at a time is slow.
   */
  describe('bulk selection and the list view', () => {
    const house = () => [
      roomOf('Kitchen', [
        makeService({
          uniqueId: 'kettle',
          serviceName: 'Kettle',
          type: 'Switch',
          values: { On: 1 },
        }),
        makeService({
          uniqueId: 'ceiling',
          serviceName: 'Ceiling',
          type: 'Lightbulb',
          values: { On: 0 },
        }),
      ]),
      roomOf('Office', [
        makeService({
          uniqueId: 'lamp',
          serviceName: 'Lamp',
          type: 'Lightbulb',
          hidden: true,
        }),
      ]),
    ]

    async function renderAll(): Promise<void> {
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      for (const block of await fixture.getDeferBlocks()) {
        await block.render(DeferBlockState.Complete)
      }
      fixture.detectChanges()
    }

    const overlays = (): HTMLButtonElement[] => [
      ...fixture.nativeElement.querySelectorAll('.accessory-select-overlay'),
    ]

    it('keeps Select tucked away with the other edit buttons until manage layout is on', async () => {
      const page = await open({
        rooms: house(),
      })
      const select = fixture.nativeElement.querySelector('.accessories-select-button') as HTMLButtonElement
      expect(select.classList).toContain('tucked')

      page.toggleManageLayout()
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
      fixture.detectChanges()
      expect(select.classList).not.toContain('tucked')
    })

    it('turns every tile into a checkbox, and stops tiles being dragged meanwhile', async () => {
      const page = await open({
        rooms: house(),
      })
      page.toggleManageLayout()
      const servicesGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-bag')![1]
      const tile = document.createElement('div')
      expect(servicesGroup.moves(tile)).toBe(true)

      page.toggleSelectionMode()
      await renderAll()

      expect(overlays().length).toBe(3)
      expect(servicesGroup.moves(tile)).toBe(false)
      expect(fixture.nativeElement.querySelector('.accessory-selection-bar')).not.toBeNull()

      overlays()[0].click()
      overlays()[1].click()
      overlays()[0].click()
      fixture.detectChanges()
      expect([
        ...page.selectedIds(),
      ]).toEqual(['ceiling'])
      expect(overlays()[1].getAttribute('aria-pressed')).toBe('true')
    })

    it('stops CDK tiles being dragged while selecting, in a filtered view', async () => {
      const page = await open({
        rooms: house(),
        filter: { search: 'e' },
      })
      page.toggleManageLayout()
      expect(page.tilesDraggable()).toBe(true)

      page.toggleSelectionMode()
      expect(page.tilesDraggable()).toBe(false)
    })

    it('selects only what is shown, with a filter on', async () => {
      const page = await open({
        rooms: house(),
        filter: { search: 'kettle' },
      })
      page.toggleManageLayout()
      page.toggleSelectionMode()

      page.selectAllShown()

      expect([
        ...page.selectedIds(),
      ]).toEqual(['kettle'])
    })

    it('selects every accessory in the unfiltered manage view, hidden ones included', async () => {
      const page = await open({
        rooms: house(),
      })
      page.toggleManageLayout()
      page.toggleSelectionMode()

      page.selectAllShown()

      expect([
        ...page.selectedIds(),
      ].sort()).toEqual(['ceiling', 'kettle', 'lamp'])
    })

    it('moves the selection to the room picked, in one save, then clears it', async () => {
      const page = await open({
        rooms: house(),
      })
      page.toggleManageLayout()
      page.toggleSelectionMode()
      page.toggleSelected({ uniqueId: 'kettle' } as any)
      page.toggleSelected({ uniqueId: 'ceiling' } as any)

      page.moveSelected()
      expect(accessories.moveServicesToRoom).not.toHaveBeenCalled()

      page.moveTarget.set('Office')
      page.moveSelected()

      expect(accessories.moveServicesToRoom).toHaveBeenCalledTimes(1)
      expect(accessories.moveServicesToRoom).toHaveBeenCalledWith(['kettle', 'ceiling'], 'Office')
      expect(toastr.success).toHaveBeenCalled()
      expect(page.selectedIds().size).toBe(0)
      expect(page.selectionMode()).toBe(true)
    })

    it('hides and unhides the selection', async () => {
      const page = await open({
        rooms: house(),
      })
      page.toggleManageLayout()
      page.toggleSelectionMode()
      page.toggleSelected({ uniqueId: 'kettle' } as any)

      page.setSelectedHidden(true)
      expect(accessories.setServicesHidden).toHaveBeenLastCalledWith(new Set(['kettle']), true)
      expect(page.selectedIds().size).toBe(0)

      page.setSelectedHidden(false)
      expect(accessories.setServicesHidden).toHaveBeenCalledTimes(1)

      page.toggleSelected({ uniqueId: 'lamp' } as any)
      page.setSelectedHidden(false)
      expect(accessories.setServicesHidden).toHaveBeenLastCalledWith(new Set(['lamp']), false)
    })

    it('ends selection, and forgets it, when manage layout is switched off', async () => {
      const page = await open({
        rooms: house(),
      })
      page.toggleManageLayout()
      page.toggleSelectionMode()
      page.toggleSelected({ uniqueId: 'kettle' } as any)

      page.toggleManageLayout()

      expect(page.selectionMode()).toBe(false)
      expect(page.selectedIds().size).toBe(0)
    })

    it('shows rows instead of tiles in the list view, with each one\'s state', async () => {
      await open({
        rooms: house(),
        viewMode: 'list',
      })
      await renderAll()

      expect(fixture.nativeElement.querySelectorAll('app-accessory-tile').length).toBe(0)
      const rows = [
        ...fixture.nativeElement.querySelectorAll('.accessory-list .list-group-item'),
      ] as HTMLElement[]
      // The hidden lamp is filtered out of the normal view, as its tile would be
      expect(rows.map(row => row.textContent!.includes('Kettle') || row.textContent!.includes('Ceiling'))).toEqual([true, true])
      expect(rows[0].textContent).toContain('accessories.toolbar.state_on')
      expect(rows[1].textContent).not.toContain('accessories.toolbar.state_on')
    })

    it('opens an accessory\'s settings from its row', async () => {
      await open({
        rooms: house(),
        viewMode: 'list',
      })
      await renderAll()

      const button = fixture.nativeElement.querySelector('.accessory-list .list-group-item button') as HTMLButtonElement
      button.click()

      expect(accessories.showAccessoryInformation).toHaveBeenCalledWith(expect.objectContaining({ uniqueId: 'kettle' }))
    })

    it('uses its own vertical drag group for rows in the unfiltered manage view', async () => {
      const page = await open({
        rooms: house(),
        viewMode: 'list',
      })
      const listGroup = dragula.createGroup.mock.calls.find(call => call[0] === 'services-list-bag')![1]
      expect(listGroup.direction).toBe('vertical')
      const row = document.createElement('li')
      expect(listGroup.moves(row)).toBe(false)

      page.toggleManageLayout()
      fixture.detectChanges()

      expect(listGroup.moves(row)).toBe(true)
      // Every row is drawn, hidden ones included, so the drag model matches the DOM one-to-one
      expect(fixture.nativeElement.querySelectorAll('.accessory-list .list-group-item').length).toBe(3)
      expect(fixture.nativeElement.querySelector('.accessory-list').getAttribute('dragula')).toBe('services-list-bag')
    })

    it('saves the view picked in the toolbar', async () => {
      const page = await open({
        rooms: house(),
      })

      page.setViewMode('list')

      expect(accessories.setViewMode).toHaveBeenCalledWith('list')
      expect(page.viewMode()).toBe('list')
    })
  })
})
