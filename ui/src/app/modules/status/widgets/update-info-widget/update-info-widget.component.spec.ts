import type { FakeApi, FakeIoNamespace, FakeModalService, FakeSettings, FakeToastr, FakeWs } from '@/testing'

import { NgTemplateOutlet } from '@angular/common'
import { NO_ERRORS_SCHEMA, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { TranslatePipe } from '@ngx-translate/core'
import { Subject } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { InformationComponent } from '@/app/core/components/information/information.component'
import { HB_V2_MODAL_DATA, INFORMATION_MODAL_DATA, NODE_VERSION_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { ManagePluginsService } from '@/app/core/plugins/manage-plugins.service'
import { UpdateAllModalComponent } from '@/app/core/update-all/update-all-modal.component'
import { CONFIRMED_ACTION_STATE } from '@/app/core/utilities/confirmed-action'
import { AptPackageModalComponent } from '@/app/modules/status/widgets/update-info-widget/apt-package-modal/apt-package-modal.component'
import { AptPackageService } from '@/app/modules/status/widgets/update-info-widget/apt-package.service'
import { HbV2ModalComponent } from '@/app/modules/status/widgets/update-info-widget/hb-v2-modal/hb-v2-modal.component'
import { NodeVersionModalComponent } from '@/app/modules/status/widgets/update-info-widget/node-version-modal/node-version-modal.component'
import { SystemUpdatesModalComponent } from '@/app/modules/status/widgets/update-info-widget/system-updates-modal/system-updates-modal.component'
import { UpdateInfoWidgetComponent } from '@/app/modules/status/widgets/update-info-widget/update-info-widget.component'
import { AptPackageDetails } from '@/app/modules/status/widgets/widgets.interfaces'
import { environment } from '@/environments/environment'
import { fakeApi, fakeWs, makeAuth, makeSettings, modalServiceSpy, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

const SPINNER = 'fa-circle-notch fa-spin primary-text'
const WARNING = 'fa-exclamation-circle orange-text'
const UPDATE = 'fa-arrow-alt-circle-up orange-text'
const UP_TO_DATE = 'fa-check-circle green-text'
const POLICY_OFF = 'fa-circle green-text'

/**
 * The four icon functions are pure functions of widget state, so they are
 * called off the prototype with a hand-built context. Booting the widget would
 * mean a socket, the plugin service and the settings service, none of which
 * change the answer.
 * @param method - the icon function to call
 * @param state - the widget fields it reads
 */
function iconClass(method: string, state: Record<string, any>): string {
  const widget = Object.assign(Object.create(UpdateInfoWidgetComponent.prototype), state)
  return widget[method]()
}

describe('UpdateInfoWidgetComponent', () => {
  describe('getHomebridgeIconClass', () => {
    const homebridge = (pkg: Record<string, any>, homebridgeUpdatePolicy = 'all') =>
      iconClass('getHomebridgeIconClass', {
        homebridgePkg: signal(pkg),
        homebridgeUpdatePolicy,
      })

    it('spins until the installed version is known', () => {
      expect(homebridge({})).toBe(SPINNER)
    })

    it('warns about multiple instances before anything else', () => {
      expect(homebridge({ installedVersion: '2.0.0', multipleInstances: true, updateAvailable: true })).toBe(WARNING)
    })

    it.each([
      ['all', true, UPDATE],
      ['all', false, UP_TO_DATE],
      ['beta', true, UPDATE],
      ['none', true, POLICY_OFF],
      ['none', false, POLICY_OFF],
      ['major', false, POLICY_OFF],
      ['major', true, UPDATE],
    ])('shows policy %s with update=%s as %s', (policy, updateAvailable, expected) => {
      expect(homebridge({ installedVersion: '2.0.0', updateAvailable }, policy)).toBe(expected)
    })
  })

  describe('getHomebridgeUiIconClass', () => {
    const ui = (pkg: Record<string, any>, homebridgeUiUpdatePolicy = 'all') =>
      iconClass('getHomebridgeUiIconClass', {
        homebridgeUiPkg: signal(pkg),
        homebridgeUiUpdatePolicy,
      })

    it('spins until the installed version is known', () => {
      expect(ui({})).toBe(SPINNER)
    })

    it('has no multiple-instances warning, unlike homebridge itself', () => {
      expect(ui({ installedVersion: '5.0.0', multipleInstances: true, updateAvailable: false })).toBe(UP_TO_DATE)
    })

    it.each([
      ['all', true, UPDATE],
      ['all', false, UP_TO_DATE],
      ['none', true, POLICY_OFF],
      ['major', false, POLICY_OFF],
      ['major', true, UPDATE],
    ])('shows policy %s with update=%s as %s', (policy, updateAvailable, expected) => {
      expect(ui({ installedVersion: '5.0.0', updateAvailable }, policy)).toBe(expected)
    })
  })

  describe('getPluginsIconClass', () => {
    it('spins until the plugin check has finished', () => {
      expect(iconClass('getPluginsIconClass', {
        homebridgePluginStatusDone: signal(false),
        homebridgePluginStatus: signal([]),
      })).toBe(SPINNER)
    })

    it('offers an update when any plugin has one, and is not policy-gated', () => {
      const done = (plugins: unknown[]) => iconClass('getPluginsIconClass', {
        homebridgePluginStatusDone: signal(true),
        homebridgePluginStatus: signal(plugins),
      })

      expect(done([
        { name: 'homebridge-test' },
      ])).toBe(UPDATE)
      expect(done([])).toBe(UP_TO_DATE)
    })
  })

  describe('getNodejsIconClass', () => {
    const node = (info: Record<string, any> | null, nodeUpdatePolicy = 'all', done = true) =>
      iconClass('getNodejsIconClass', {
        nodejsInfo: signal(info),
        nodejsStatusDone: signal(done),
        nodeUpdatePolicy,
      })

    it('spins until the node check has finished', () => {
      expect(node(null, 'all', false)).toBe(SPINNER)
    })

    it('lets the policy win over an unsupported-version warning', () => {
      // The policy check runs first, so a user who turned node updates off
      // never sees the warning icon
      expect(node({ showNodeUnsupportedWarning: true, updateAvailable: false }, 'none')).toBe(POLICY_OFF)
      expect(node({ showNodeUnsupportedWarning: true, updateAvailable: false }, 'all')).toBe(WARNING)
    })

    it.each([
      ['all', true, UPDATE],
      ['all', false, UP_TO_DATE],
      ['none', true, POLICY_OFF],
      ['major', false, POLICY_OFF],
      ['major', true, UPDATE],
    ])('shows policy %s with update=%s as %s', (policy, updateAvailable, expected) => {
      expect(node({ updateAvailable, showNodeUnsupportedWarning: false }, policy)).toBe(expected)
    })

    it('treats a missing node reading as up to date', () => {
      expect(node(null)).toBe(UP_TO_DATE)
    })
  })

  /**
   * The rest of the widget, which is about one aggregated payload.
   *
   * ⚠️ **A null field in the payload means that upstream call failed on the
   * server**, and the tile it belongs to has to stay in its loading state rather
   * than claim everything is up to date. Filling in a default there would tell the
   * user their box is fine when nothing was actually checked.
   */
  describe('the version overview it loads', () => {
    let settings: FakeSettings
    let api: FakeApi
    let toastr: FakeToastr
    let modal: FakeModalService
    let ws: FakeWs
    let io: FakeIoNamespace
    let managePlugins: { installAlternateVersion: ReturnType<typeof vi.fn>, upgradeHomebridge: ReturnType<typeof vi.fn>, openUpdateAllModal: ReturnType<typeof vi.fn> }
    let saveWidgets: Subject<void>
    let element: HTMLElement
    let detectChanges: () => void

    /** The aggregated payload, with everything present by default. */
    function overview(overrides: Record<string, any> = {}) {
      return {
        serverInfo: { nodeVersion: '22.0.0', homebridgeRunningInDocker: false, homebridgeRunningInSynologyPackage: false },
        node: {
          updateAvailable: false,
          showNodeUnsupportedWarning: false,
          architecture: 'arm64',
          supportsNodeJs24: true,
        },
        homebridge: {
          name: 'homebridge',
          installedVersion: '1.8.0',
          latestVersion: '1.8.0',
          updateAvailable: false,
        },
        homebridgeUi: { name: 'homebridge-config-ui-x', installedVersion: '5.0.0', updateAvailable: true },
        outOfDatePlugins: [],
        docker: { latestVersion: null, latestReleaseBody: '', updateAvailable: false },
        hbV2Ready: true,
        ...overrides,
      }
    }

    /**
     * Build the widget with a payload waiting for it.
     * @param options - how to set it up
     * @param options.payload - the version overview the server returns
     * @param options.env - settings env overrides
     * @param options.admin - whether the signed-in user is an admin
     * @param options.fails - make the overview request fail
     * @param options.expanded - whether the row of the package is expanded, off unless said otherwise
     * @param options.saved - other saved settings of the widget, such as one that a beta had
     * @param options.showSystemUpdates - whether the line of the system is turned on
     */
    function create(options: { payload?: Record<string, any>, env?: Record<string, any>, admin?: boolean, fails?: boolean, expanded?: boolean, showSystemUpdates?: boolean, saved?: Record<string, any> } = {}) {
      TestBed.resetTestingModule()
      toastr = toastrStub()
      modal = modalServiceSpy()
      ws = fakeWs()
      saveWidgets = new Subject<void>()
      settings = makeSettings({
        env: { packageVersion: '5.0.0', homebridgeVersion: '1.8.0', ...options.env },
      })
      managePlugins = {
        installAlternateVersion: vi.fn(),
        upgradeHomebridge: vi.fn(),
        // routes through the fake modal service so the specs can reach the ref
        openUpdateAllModal: vi.fn(() => modal.open(UpdateAllModalComponent)),
      }

      io = ws.namespace('status')
      if (options.fails) {
        io.socket.respondTo('get-version-overview', () => {
          throw new Error('socket error')
        })
      } else {
        io.socket.respondTo('get-version-overview', overview(options.payload))
      }

      TestBed.configureTestingModule({
        imports: [UpdateInfoWidgetComponent],
        providers: [
          provideRouter([]),
          provideTestTranslate(),
          provideFakes({
            api,
            settings,
            toastr,
            modal,
            ws,
            auth: makeAuth({
              user: { username: 'admin', admin: options.admin ?? true },
            }),
          }),
          { provide: ManagePluginsService, useValue: managePlugins },
        ],
      })

      TestBed.overrideComponent(UpdateInfoWidgetComponent, {
        set: {
          imports: [NgTemplateOutlet, TranslatePipe],
          schemas: [NO_ERRORS_SCHEMA],
        },
      })

      const fixture = TestBed.createComponent(UpdateInfoWidgetComponent)
      fixture.componentRef.setInput('widget', {
        $saveWidgetsEvent: saveWidgets,
        dockerExpanded: options.expanded,
        showSystemUpdates: options.showSystemUpdates,
        ...options.saved,
      })
      fixture.detectChanges()
      element = fixture.nativeElement
      detectChanges = () => fixture.detectChanges()
      return fixture.componentInstance
    }

    async function settle() {
      for (let tick = 0; tick < 15; tick += 1) {
        await Promise.resolve()
      }
    }

    beforeEach(() => {
      api = fakeApi()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(console.error).mockClear()
    })

    it('takes the homebridge version from the payload', async () => {
      const widget = create({
        payload: {
          homebridge: { installedVersion: '1.9.0', updateAvailable: true },
        },
      })
      await settle()

      expect(widget.homebridgePkg().installedVersion).toBe('1.9.0')
      expect(widget.homebridgeVersion).toBe('1.9.0')
    })

    it('tells the rest of the app which homebridge is running', async () => {
      // Several other pages read this rather than asking again
      create({
        payload: {
          homebridge: { installedVersion: '1.9.0' },
        },
      })
      await settle()

      expect(settings.env.homebridgeVersion).toBe('1.9.0')
    })

    it('names it Homebridge, whatever the package is called', async () => {
      const widget = create()
      await settle()

      expect(widget.homebridgePkg().displayName).toBe('Homebridge')
    })

    it.each([
      ['2.0.0', true],
      ['2.0.0-beta.7', true],
      ['10.1.0', true],
      ['1.8.0', false],
      ['1.10.0', false],
    ])('reads %s as running v2: %s', async (installedVersion, expected) => {
      // ⚠️ By major version, not by a string prefix: '1.10.0' starts with '1.1'
      // and a prefix test on '2' would also match '20.x' one day
      const widget = create({
        payload: {
          homebridge: { installedVersion },
        },
      })
      await settle()

      expect(widget.isRunningHbV2()).toBe(expected)
    })

    it('shows the plugins that are out of date', async () => {
      const widget = create({
        payload: {
          outOfDatePlugins: [
            { name: 'homebridge-example' },
          ],
        },
      })
      await settle()

      expect(widget.homebridgePluginStatus().map(p => p.name)).toEqual(['homebridge-example'])
      expect(widget.homebridgePluginStatusDone()).toBe(true)
    })

    it('never counts the ui among them', async () => {
      // It has its own row in the widget
      const widget = create({
        payload: {
          outOfDatePlugins: [
            { name: 'homebridge-config-ui-x' },
            { name: 'homebridge-example' },
          ],
        },
      })
      await settle()

      expect(widget.homebridgePluginStatus().map(p => p.name)).toEqual(['homebridge-example'])
    })

    it('leaves out a plugin the user muted', async () => {
      const widget = create({
        payload: {
          outOfDatePlugins: [
            { name: 'homebridge-example' },
          ],
        },
        env: {
          plugins: {
            hideUpdatesFor: ['homebridge-example'],
          },
        },
      })
      await settle()

      expect(widget.homebridgePluginStatus()).toEqual([])
    })

    it('keeps the node tile loading when the server could not check', async () => {
      // ⚠️ Not "up to date": nothing was checked
      const widget = create({
        payload: { node: null },
      })
      await settle()

      expect(widget.nodejsStatusDone()).toBe(false)
      expect(widget.nodejsInfo()).toBeNull()
    })

    it('keeps the homebridge tile empty when the server could not check', async () => {
      const widget = create({
        payload: { homebridge: null },
      })
      await settle()

      expect(widget.homebridgePkg().installedVersion).toBeUndefined()
    })

    it('finishes the docker tile when homebridge is not in docker', async () => {
      // There is nothing to check, so it must not spin for ever
      const widget = create({
        payload: {
          serverInfo: { homebridgeRunningInDocker: false },
          docker: null,
        },
      })
      await settle()

      expect(widget.dockerStatusDone()).toBe(true)
    })

    it('shows the docker version when it is', async () => {
      const widget = create({
        payload: {
          serverInfo: { homebridgeRunningInDocker: true },
          docker: { latestVersion: '2.0.0', latestReleaseBody: 'notes', updateAvailable: true },
        },
      })
      await settle()

      expect(widget.dockerInfo().latestVersion).toBe('2.0.0')
      expect(widget.dockerStatusDone()).toBe(true)
    })

    it('keeps the docker tile loading when that check failed', async () => {
      const widget = create({
        payload: {
          serverInfo: { homebridgeRunningInDocker: true },
          docker: null,
        },
      })
      await settle()

      expect(widget.dockerStatusDone()).toBe(false)
    })

    it('says nothing went wrong quietly', async () => {
      const widget = create({ fails: true })
      await settle()

      expect(toastr.error).toHaveBeenCalled()
      expect(console.error).toHaveBeenCalled()
      expect(widget.homebridgePluginStatusDone()).toBe(false)
    })

    describe('the v2 readiness button', () => {
      it('shows the answer the server worked out', async () => {
        const widget = create({
          payload: { hbV2Ready: false },
        })
        await settle()

        expect(widget.isHbV2Ready()).toBe(false)
        expect(widget.isHbV2Loaded()).toBe(true)
      })

      it('is not offered to a non-admin', async () => {
        // Only an admin can act on it
        const widget = create({
          payload: { hbV2Ready: false },
          admin: false,
        })
        await settle()

        expect(widget.isHbV2Loaded()).toBe(false)
        expect(widget.isHbV2Ready()).toBe(true)
      })

      it('is not offered once v2 is already running', async () => {
        const widget = create({
          payload: {
            homebridge: { installedVersion: '2.0.0' },
            hbV2Ready: false,
          },
        })
        await settle()

        expect(widget.isHbV2Loaded()).toBe(false)
        expect(widget.isHbV2Ready()).toBe(true)
      })

      it('opens the readiness modal', async () => {
        const widget = create()
        await settle()

        widget.readyForV2Modal()

        expect(modal.lastOpened()!.content).toBe(HbV2ModalComponent)
        expect(modal.dataFor(HB_V2_MODAL_DATA)).toMatchObject({ isUpdating: false, skipIfCompatible: false })
      })
    })

    describe('the node version modal', () => {
      it('hands it everything it needs to decide what to offer', async () => {
        const widget = create()
        await settle()

        widget.nodeVersionModal('24.0.0')

        expect(modal.lastOpened()!.content).toBe(NodeVersionModalComponent)
        expect(modal.dataFor(NODE_VERSION_MODAL_DATA)).toMatchObject({
          nodeVersion: '22.0.0',
          latestVersion: '24.0.0',
          architecture: 'arm64',
          supportsNodeJs24: true,
        })
      })

      it('passes on where homebridge is running', async () => {
        // A synology package or a docker container cannot update node the usual way
        const widget = create({
          payload: {
            serverInfo: { nodeVersion: '22.0.0', homebridgeRunningInDocker: true, homebridgeRunningInSynologyPackage: true },
          },
        })
        await settle()

        widget.nodeVersionModal('24.0.0')

        expect(modal.dataFor(NODE_VERSION_MODAL_DATA)).toMatchObject({
          homebridgeRunningInDocker: true,
          homebridgeRunningInSynologyPackage: true,
        })
      })

      it('gives it the socket, so it can clear the version cache itself', async () => {
        const widget = create()
        await settle()

        widget.nodeVersionModal('24.0.0')

        expect(modal.dataFor(NODE_VERSION_MODAL_DATA)?.statusIo).toBe(io)
      })

      it('re-reads the node version after an update', async () => {
        // The widget would otherwise go on showing the old version
        const widget = create()
        await settle()
        widget.nodeVersionModal('24.0.0')
        io.socket.respondTo('nodejs-version-check', { updateAvailable: false, showNodeUnsupportedWarning: false })
        io.socket.respondTo('get-homebridge-server-info', { nodeVersion: '24.0.0' })

        await modal.dataFor(NODE_VERSION_MODAL_DATA)!.onUpdate!()

        expect(widget.serverInfo()?.nodeVersion).toBe('24.0.0')
      })
    })

    describe('the docker update window', () => {
      it('shows the release notes in the information modal', async () => {
        const widget = create({
          payload: {
            serverInfo: { homebridgeRunningInDocker: true },
            docker: {
              currentVersion: '1.0.0',
              latestVersion: '2.0.0',
              latestReleaseBody: 'what changed',
              updateAvailable: true,
            },
          },
        })
        await settle()

        widget.dockerUpdateModal()

        expect(modal.lastOpened()!.content).toBe(InformationComponent)
        expect(modal.dataFor(INFORMATION_MODAL_DATA)).toMatchObject({
          title: 'status.widget.info.docker_update_title',
          markdownMessage2: 'what changed',
          subtitle: '1.0.0 &rarr; 2.0.0',
        })
      })

      it('shows only the installed version when there is no update', async () => {
        const widget = create({
          payload: {
            serverInfo: { homebridgeRunningInDocker: true },
            docker: {
              currentVersion: '2026-12-22',
              latestVersion: '2026-12-22',
              latestReleaseBody: 'what changed',
              updateAvailable: false,
            },
          },
        })
        await settle()

        widget.dockerUpdateModal()

        const data = modal.dataFor(INFORMATION_MODAL_DATA)
        expect(data).toMatchObject({ title: 'Docker-Homebridge', subtitle: '2026-12-22' })
        expect(data?.markdownMessage2).toBeFalsy()
      })

      it('says the versions are unknown rather than showing an empty arrow', async () => {
        const widget = create({
          payload: {
            serverInfo: { homebridgeRunningInDocker: true },
            docker: { latestVersion: null },
          },
        })
        await settle()

        widget.dockerUpdateModal()

        expect(modal.dataFor(INFORMATION_MODAL_DATA)?.subtitle).toBe('accessories.control.unknown')
      })
    })

    describe('the updates of the system', () => {
      const env = { canCheckSystemUpdates: true, systemName: 'Raspberry Pi OS' }
      const url = '/platform-tools/linux/system-updates'
      const update = {
        name: 'openssl',
        currentVersion: '3.5.1',
        latestVersion: '3.5.4',
        isSecurity: true,
      }
      const details = {
        updates: [
          update,
          { ...update, name: 'libc6' },
        ],
        securityMarks: 'some',
        listsDate: '2027-01-01T06:12:00Z',
        isOutdated: false,
        isChecking: false,
        hasCheckFailed: false,
        canCheck: true,
      }
      const line = () => element.querySelector('.hb-system')
      const lineText = () => line()!.textContent!.replace(/\s+/g, ' ').trim()
      const iconClasses = () => [
        ...line()!.querySelector('i')!.classList,
      ]

      async function show(overrides: Record<string, any> = {}, options: Parameters<typeof create>[0] = {}) {
        api.respond('get', url, {
          ...details,
          ...overrides,
        })
        create({ env, ...options })
        await settle()
        detectChanges()
      }

      it.each([
        [
          'updates',
          {},
          'status.widget.info.system_updates_many',
          UPDATE,
        ],
        [
          'one update',
          {
            updates: [update],
          },
          'status.widget.info.system_updates_one',
          UPDATE,
        ],
        [
          'updates in an old list',
          { isOutdated: true },
          'status.widget.info.system_updates_many',
          UPDATE,
        ],
        [
          'no updates',
          { updates: [] },
          'status.homebridge.up_to_date',
          UP_TO_DATE,
        ],
        [
          'no updates in an old list',
          { updates: [], isOutdated: true },
          'accessories.control.unknown',
          WARNING,
        ],
        [
          'updates that could not be counted',
          { updates: null },
          'accessories.control.unknown',
          WARNING,
        ],
        [
          'a check that is running',
          { updates: null, isChecking: true },
          'status.homebridge.checking',
          SPINNER,
        ],
      ])('shows %s', async (_label, overrides, expected, icon) => {
        await show(overrides)

        expect(lineText()).toBe(`Raspberry Pi OS ${expected}`)
        expect(iconClasses()).toEqual(expect.arrayContaining(icon.split(' ')))
      })

      it('does not say that all is well when the request failed', async () => {
        api.fail('get', url, new Error('offline'))
        create({ env })
        await settle()
        detectChanges()

        expect(lineText()).toContain('accessories.control.unknown')
        expect(toastr.error).not.toHaveBeenCalled()
      })

      it.each([
        [
          'an install that cannot look for them',
          { env: {} },
        ],
        [
          'a user who is not an admin',
          { admin: false },
        ],
        [
          'a widget with the line turned off',
          { showSystemUpdates: false },
        ],
      ])('does not show or load them for %s', async (_label, options) => {
        await show({}, options)

        expect(line()).toBeNull()
        expect(api.calls).toEqual([])
      })

      it('is not inside the outline of the package', async () => {
        await show({}, {
          env: { ...env, canUpdateAptPackage: true },
          expanded: true,
        })

        expect(line()).not.toBeNull()
        expect(element.querySelector('.hb-package .hb-system')).toBeNull()
      })

      it('opens the window from the name and from the number', async () => {
        await show()

        const buttons = [
          ...line()!.querySelectorAll('button'),
        ]
        expect(buttons).toHaveLength(2)
        buttons.forEach(button => button.click())

        expect(modal.open).toHaveBeenCalledTimes(2)
        expect(modal.open).toHaveBeenCalledWith(SystemUpdatesModalComponent, expect.anything())
      })

      it('asks again until the check is done, and stops when the widget is gone', async () => {
        vi.useFakeTimers()
        try {
          await show({ updates: null, isChecking: true })
          expect(api.callsTo('get', url)).toHaveLength(1)

          await vi.advanceTimersByTimeAsync(5000)
          expect(api.callsTo('get', url)).toHaveLength(2)

          api.respond('get', url, details)
          await vi.advanceTimersByTimeAsync(5000)
          detectChanges()
          expect(lineText()).toContain('system_updates_many')

          await vi.advanceTimersByTimeAsync(60000)
          expect(api.callsTo('get', url)).toHaveLength(3)

          await show({ updates: null, isChecking: true })
          const before = api.callsTo('get', url).length
          TestBed.resetTestingModule()
          await vi.advanceTimersByTimeAsync(60000)
          expect(api.callsTo('get', url)).toHaveLength(before)
        } finally {
          vi.useRealTimers()
        }
      })
    })

    describe('the package that homebridge comes from', () => {
      const APT = { runningInPackageMode: true, canUpdateAptPackage: true }
      const DOCKER = { runningInDocker: true }
      const aptPackage = {
        currentVersion: '2.0.30',
        latestVersion: '2.0.31',
        latestReleaseBody: 'what changed',
        updateAvailable: true,
        channel: 'stable',
        channelVersions: { stable: '2.0.31' },
        canSetChannel: true,
        canStartJobs: true,
      }
      const text = (selector: string) => [
        ...element.querySelectorAll(selector),
      ].map(item => item.textContent!.replace(/\s+/g, ' ').trim())
      const nameButton = () => element.querySelector<HTMLButtonElement>('.hb-package-header .card-link-title')
      const updateButton = () => element.querySelector<HTMLButtonElement>('.hb-package-header .primary-text.btn')

      it.each([
        ['docker', DOCKER, 'Docker-Homebridge 2026-12-10'],
        ['apt', APT, 'status.widget.info.apt_package v2.0.30'],
      ])('has homebridge, the ui and node in its row when expanded (%s)', async (_label, env, header) => {
        create({
          env,
          expanded: true,
          payload: {
            serverInfo: { nodeVersion: '22.0.0', homebridgeRunningInDocker: true },
            homebridge: { name: 'homebridge', installedVersion: '1.8.0', updateAvailable: true },
            docker: {
              currentVersion: '2026-12-10',
              latestVersion: '2026-12-24',
              latestReleaseBody: '',
              updateAvailable: false,
            },
            aptPackage: { ...aptPackage, updateAvailable: false },
          },
        })
        await settle()
        detectChanges()

        expect(text('.hb-package-header .hb-version-text')).toEqual([header])
        expect(text('.hb-package-items .hb-version-text > div:first-child')).toEqual(['Homebridge', 'Homebridge UI', 'Node.js'])
        // Each version is there once: not again outside the row
        expect(text('.hb-version-text')).toHaveLength(5)
        // Plugins do not come with the package
        expect(element.querySelector('.hb-package')!.textContent).not.toContain('menu.label_plugins')
        // The versions inside can still be updated without the package
        expect(text('.hb-package-items .hb-version-text')[0]).toContain('plugins.button_update')
        expect(updateButton()).toBeNull()
      })

      it.each([
        ['docker', DOCKER],
        ['apt', APT],
      ])('is collapsed until the user expands it, which is saved (%s)', async (_label, env) => {
        const widget = create({ env })
        const saved = vi.fn()
        saveWidgets.subscribe(saved)
        await settle()
        detectChanges()

        const header = element.querySelector<HTMLElement>('.hb-package-header')!
        expect(header.getAttribute('aria-expanded')).toBe('false')
        expect(element.querySelector('.hb-package-items')).toBeNull()
        // Only the package and the plugins
        expect(text('.hb-version-text')).toHaveLength(2)

        header.click()
        detectChanges()

        expect(header.getAttribute('aria-expanded')).toBe('true')
        expect(element.querySelector('.hb-package-items')).not.toBeNull()
        expect(widget.widget().dockerExpanded).toBe(true)
        expect(saved).toHaveBeenCalledTimes(1)

        header.click()
        detectChanges()

        expect(element.querySelector('.hb-package-items')).toBeNull()
        expect(widget.widget().dockerExpanded).toBe(false)
      })

      it.each([
        ['docker', DOCKER],
        ['apt', APT],
      ])('is always shown, also when the package was turned off in a beta (%s)', async (_label, env) => {
        create({
          env,
          saved: { showPackage: false },
        })
        await settle()
        detectChanges()

        expect(element.querySelector('.hb-package')).not.toBeNull()
      })

      it.each([
        ['docker', DOCKER],
        ['apt', APT],
      ])('keeps the outline clear of the settings button, which grows a little under the mouse (%s)', async (_label, env) => {
        create()
        await settle()
        detectChanges()

        // The title is 40px high. The settings button is 44px, and 46px under the mouse
        let content = element.querySelector('.gridster-item-content')!
        expect(content.classList).toContain('mt-1')
        expect(content.classList).not.toContain('mt-2')

        create({ env })
        await settle()
        detectChanges()

        content = element.querySelector('.gridster-item-content')!
        expect(content.classList).toContain('mt-2')
        expect(content.classList).not.toContain('mt-1')
      })

      it('does not expand the row when the update is opened', async () => {
        const widget = create({
          env: APT,
          payload: { aptPackage },
        })
        await settle()
        detectChanges()

        updateButton()!.click()
        nameButton()!.click()

        expect(widget.widget().dockerExpanded).toBeFalsy()
      })

      it.each([
        [
          'another kind of install',
          { runningInPackageMode: false },
        ],
        [
          'the synology package',
          { runningInPackageMode: true, runningInSynologyPackage: true },
        ],
        [
          'an apt package from before it could update itself',
          { runningInPackageMode: true, canUpdateAptPackage: false },
        ],
      ])('has no package row on %s', async (_label, env) => {
        create({ env })
        await settle()
        detectChanges()

        expect(element.querySelector('.hb-package')).toBeNull()
        expect(text('.hb-version-text > div:first-child')).toEqual([
          'Homebridge',
          'Homebridge UI',
          'Node.js',
          'menu.label_plugins',
        ])
      })

      it('keeps loading when the check failed', async () => {
        const widget = create({
          env: APT,
          payload: { aptPackage: null },
        })
        await settle()

        expect(widget.packageInfo()).toBeNull()
        expect(widget.getPackageIconClass()).toBe(SPINNER)
      })

      it.each([
        [true, UPDATE],
        [false, UP_TO_DATE],
      ])('shows whether there is an update (%s)', async (updateAvailable, icon) => {
        const widget = create({
          env: APT,
          payload: {
            aptPackage: { ...aptPackage, updateAvailable },
          },
        })
        await settle()

        expect(widget.getPackageIconClass()).toBe(icon)
      })

      it('offers the update to admins only', async () => {
        create({
          env: APT,
          payload: { aptPackage },
          admin: false,
        })
        await settle()
        detectChanges()

        expect(updateButton()).toBeNull()
        expect(nameButton()).toBeNull()
      })

      it('opens the docker window for docker', async () => {
        create({
          env: DOCKER,
          payload: {
            serverInfo: { homebridgeRunningInDocker: true },
            docker: {
              currentVersion: '1.0.0',
              latestVersion: '2.0.0',
              latestReleaseBody: 'docker notes',
              updateAvailable: true,
            },
          },
        })
        await settle()
        detectChanges()

        updateButton()!.click()

        expect(modal.dataFor(INFORMATION_MODAL_DATA)).toMatchObject({ markdownMessage2: 'docker notes' })
      })

      it('opens the docker window from the name, also when there is no update', async () => {
        const payload = {
          serverInfo: { homebridgeRunningInDocker: true },
          docker: {
            currentVersion: '2026-12-22',
            latestVersion: '2026-12-22',
            latestReleaseBody: '',
            updateAvailable: false,
          },
        }
        create({ env: DOCKER, payload, admin: false })
        await settle()
        detectChanges()
        expect(nameButton()).toBeNull()
        expect(text('.hb-package-header .hb-version-text')).toEqual(['Docker-Homebridge 2026-12-22'])

        create({ env: DOCKER, payload })
        await settle()
        detectChanges()
        nameButton()!.click()

        expect(modal.lastOpened()!.content).toBe(InformationComponent)
        expect(modal.dataFor(INFORMATION_MODAL_DATA)).toMatchObject({ subtitle: '2026-12-22' })
      })

      it('says that the docker version is unknown rather than showing an empty line', async () => {
        create({
          env: DOCKER,
          payload: {
            serverInfo: { homebridgeRunningInDocker: true },
            docker: { latestVersion: '2026-12-22', latestReleaseBody: '', updateAvailable: false },
          },
        })
        await settle()
        detectChanges()

        expect(text('.hb-package-header .hb-version-text')).toEqual(['Docker-Homebridge accessories.control.unknown'])
      })

      it.each([
        ['the name', nameButton],
        ['the update button', updateButton],
      ])('opens the apt window from %s, and starts the update once the user agrees', async (_label, button) => {
        create({
          env: APT,
          payload: { aptPackage },
        })
        await settle()
        detectChanges()
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)

        button()!.click()

        expect(modal.lastOpened()!.content).toBe(AptPackageModalComponent)
        expect(TestBed.inject(AptPackageService).aptPackage()).toEqual(aptPackage)
        expect(navigate).not.toHaveBeenCalled()

        modal.lastOpened()!.ref.close()
        await settle()

        expect(navigate).toHaveBeenCalledWith(['/platform-tools/linux/update-apt-package'], { state: CONFIRMED_ACTION_STATE })
      })

      it('shows the new versions when the channel was changed in the window', async () => {
        create({
          env: APT,
          payload: {
            aptPackage: { ...aptPackage, latestVersion: aptPackage.currentVersion, updateAvailable: false },
          },
        })
        await settle()
        detectChanges()
        expect(updateButton()).toBeNull()

        TestBed.inject(AptPackageService).load({ ...aptPackage, channel: 'beta' } as AptPackageDetails)
        await settle()
        detectChanges()

        expect(updateButton()).not.toBeNull()
      })

      it('does not show the details of the last visit, which can be from before an update', async () => {
        const lastVisit = create({
          env: APT,
          payload: { aptPackage },
        })
        await settle()
        expect(lastVisit.packageInfo()).toEqual(aptPackage)

        const fixture = TestBed.createComponent(UpdateInfoWidgetComponent)
        fixture.componentRef.setInput('widget', { $saveWidgetsEvent: saveWidgets })
        fixture.detectChanges()

        expect(fixture.componentInstance.packageInfo()).toBeNull()
      })

      it('does nothing when the user closes the window', async () => {
        const widget = create({
          env: APT,
          payload: { aptPackage },
        })
        await settle()
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)

        widget.packageUpdateModal()
        modal.lastOpened()!.ref.dismiss('Dismiss')
        await settle()

        expect(navigate).not.toHaveBeenCalled()
      })
    })

    describe('changing a version by hand', () => {
      it('opens the version picker for the package', async () => {
        const widget = create()
        await settle()
        const pkg = { name: 'homebridge' } as any

        widget.installAlternateVersion(pkg)

        expect(managePlugins.installAlternateVersion).toHaveBeenCalledWith(pkg, expect.any(Function))
      })

      it('re-reads the homebridge version afterwards', async () => {
        // The row would otherwise still show the version that was replaced
        const widget = create()
        await settle()
        widget.installAlternateVersion({ name: 'homebridge' } as any)
        io.socket.respondTo('homebridge-version-check', { installedVersion: '2.0.0', updateAvailable: false })

        await managePlugins.installAlternateVersion.mock.calls[0][1]()

        expect(widget.homebridgePkg().installedVersion).toBe('2.0.0')
        expect(widget.isRunningHbV2()).toBe(true)
      })

      it('re-reads the ui version afterwards', async () => {
        const widget = create()
        await settle()
        widget.installAlternateVersion({ name: 'homebridge-config-ui-x' } as any)
        io.socket.respondTo('homebridge-ui-version-check', { installedVersion: '5.1.0', updateAvailable: true })

        await managePlugins.installAlternateVersion.mock.calls[0][1]()

        expect(widget.homebridgeUiPkg().installedVersion).toBe('5.1.0')
      })

      it('reads nothing again for any other package', async () => {
        const widget = create()
        await settle()
        widget.installAlternateVersion({ name: 'homebridge-example' } as any)
        io.requests.length = 0

        await managePlugins.installAlternateVersion.mock.calls[0][1]()

        expect(io.requests).toEqual([])
      })

      it('says so when the version cannot be re-read', async () => {
        const widget = create()
        await settle()
        widget.installAlternateVersion({ name: 'homebridge' } as any)
        io.socket.respondTo('homebridge-version-check', () => {
          throw new Error('socket error')
        })

        await managePlugins.installAlternateVersion.mock.calls[0][1]()

        expect(toastr.error).toHaveBeenCalled()
      })

      it('sends an update straight to the upgrade flow', async () => {
        const widget = create()
        await settle()
        const pkg = { name: 'homebridge', latestVersion: '1.9.0' } as any

        widget.updatePackage(pkg)

        expect(managePlugins.upgradeHomebridge).toHaveBeenCalledWith(pkg, '1.9.0')
      })
    })

    describe('the update all button', () => {
      /**
       * Everything reporting an update at once.
       *
       * ⚠️ A fresh object each time: the widget writes onto the payload it is
       * given (`hbUi.updateAvailable = false` in a dev build), so a shared one
       * would carry that edit into the next test.
       */
      function allOutOfDate() {
        return {
          homebridge: {
            name: 'homebridge',
            installedVersion: '1.8.0',
            latestVersion: '1.9.0',
            updateAvailable: true,
          },
          homebridgeUi: { name: 'homebridge-config-ui-x', installedVersion: '5.0.0', updateAvailable: true },
          outOfDatePlugins: [
            {
              name: 'homebridge-example',
              displayName: 'Example',
              installedVersion: '1.0.0',
              latestVersion: '1.1.0',
            },
          ],
        }
      }

      it('counts homebridge and every out-of-date plugin', async () => {
        // The count gates the button (from two): with a single update the
        // existing one-package flow is the right tool.
        // ⚠️ Two, not three: this is a dev build, and the widget forces the
        // ui's own update off in anything but production - see below
        const widget = create({
          payload: allOutOfDate(),
        })
        await settle()

        expect(widget.updateAllCount()).toBe(2)
      })

      it('counts the ui itself only in a real build', async () => {
        // A dev build must never offer to update the ui out from under the
        // developer running it, so `updateAvailable` is cleared on load
        environment.production = true
        try {
          const widget = create({
            payload: allOutOfDate(),
          })
          await settle()

          expect(widget.updateAllCount()).toBe(3)
        } finally {
          environment.production = false
        }
      })

      it('counts nothing when everything is up to date', async () => {
        const widget = create({
          payload: {
            homebridge: {
              name: 'homebridge',
              installedVersion: '1.8.0',
              latestVersion: '1.8.0',
              updateAvailable: false,
            },
            homebridgeUi: { name: 'homebridge-config-ui-x', installedVersion: '5.0.0', updateAvailable: false },
            outOfDatePlugins: [],
          },
        })
        await settle()

        expect(widget.updateAllCount()).toBe(0)
      })

      it('opens the plan modal through the shared opener', async () => {
        // Options are asserted with ManagePluginsService - both entry points share it
        const widget = create()
        await settle()

        widget.updateAllModal()

        expect(managePlugins.openUpdateAllModal).toHaveBeenCalledTimes(1)
        expect(modal.lastOpened()!.content).toBe(UpdateAllModalComponent)
      })

      it('reloads the widget data when the modal is closed', async () => {
        // A run that only restarts child bridges never drops the status
        // socket, so without this reload completed updates would keep
        // showing as available
        const widget = create()
        await settle()
        const countOverviewRequests = () => io.requests.filter(entry => entry.resource === 'get-version-overview').length
        const before = countOverviewRequests()

        widget.updateAllModal()
        modal.lastOpened()!.ref.close()
        await settle()

        expect(countOverviewRequests()).toBe(before + 1)
      })
    })

    it('does not reload on the handover close - the server is restarting', async () => {
      // 'handover' precedes the navigation to /restart; a reload then
      // hangs on a socket whose server is going away
      const widget = create()
      await settle()
      const countOverviewRequests = () => io.requests.filter(entry => entry.resource === 'get-version-overview').length
      const before = countOverviewRequests()

      widget.updateAllModal()
      modal.lastOpened()!.ref.close('handover')
      await settle()

      expect(countOverviewRequests()).toBe(before)
    })
  })
})
