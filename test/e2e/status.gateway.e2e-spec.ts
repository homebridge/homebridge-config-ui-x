import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { TestingModule } from '@nestjs/testing'
import type { } from '@nestjs/websockets'
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'

import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import process from 'node:process'

import { HttpService } from '@nestjs/axios'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { WsException } from '@nestjs/websockets'
import { copy, pathExists, readFile, remove, writeFile } from 'fs-extra'
import { of } from 'rxjs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { WsAdminGuard } from '../../src/core/auth/guards/ws-admin-guard.js'
import { ConfigService } from '../../src/core/config/config.service.js'
import { HomebridgeIpcService } from '../../src/core/homebridge-ipc/homebridge-ipc.service.js'
import { AptPackageService } from '../../src/modules/platform-tools/linux/apt-package.service.js'
import { PluginsService } from '../../src/modules/plugins/plugins.service.js'
import { StatusGateway } from '../../src/modules/status/status.gateway.js'
import { StatusModule } from '../../src/modules/status/status.module.js'
import { StatusService } from '../../src/modules/status/status.service.js'

// Near the top of the file (after imports)
const NETWORK_TEST_TIMEOUT
  = process.platform === 'win32' && process.arch === 'arm64'
    ? 60_000
    : 30_000

const admin = {
  data: {
    user: { username: 'admin', admin: true },
  },
}
const guest = {
  data: {
    user: { username: 'guest', admin: false },
  },
}

describe('StatusGateway (e2e)', () => {
  let app: NestFastifyApplication

  let statusGateway: StatusGateway
  let statusService: StatusService
  let pluginsService: PluginsService
  let configService: ConfigService
  let httpService: HttpService
  let ipcService: HomebridgeIpcService
  let client: EventEmitter & { data?: unknown }

  // `test/.homebridge` is also the storage path `npm run watch` runs against,
  // so the dashboard tests below write over the developer's own saved layout.
  // The dummy layout they save has no `component` field, which the UI filters
  // out entirely — leaving a blank status page until the file is deleted by
  // hand. Snapshot the real file here and put it back in afterAll.
  let dashboardLayoutPath: string
  let savedDashboardLayout: string | null = null
  // The same for the other dashboards and who sees which
  let dashboardProfilesPath: string
  let savedDashboardProfiles: string | null = null

  beforeAll(async () => {
    process.env.UIX_BASE_PATH = resolve(__dirname, '../../')
    process.env.UIX_STORAGE_PATH = resolve(__dirname, '../', '.homebridge')
    process.env.UIX_CONFIG_PATH = resolve(process.env.UIX_STORAGE_PATH, 'config.json')

    dashboardLayoutPath = resolve(process.env.UIX_STORAGE_PATH, '.uix-dashboard.json')
    savedDashboardLayout = await pathExists(dashboardLayoutPath)
      ? await readFile(dashboardLayoutPath, 'utf8')
      : null
    dashboardProfilesPath = resolve(process.env.UIX_STORAGE_PATH, '.uix-dashboard-profiles.json')
    savedDashboardProfiles = await pathExists(dashboardProfilesPath)
      ? await readFile(dashboardProfilesPath, 'utf8')
      : null
    await remove(dashboardProfilesPath)

    // Setup test config
    await copy(resolve(__dirname, '../mocks', 'config.json'), process.env.UIX_CONFIG_PATH)

    // Setup test auth file
    await copy(resolve(__dirname, '../mocks', 'auth.json'), resolve(process.env.UIX_STORAGE_PATH, 'auth.json'))
    await copy(resolve(__dirname, '../mocks', '.uix-secrets'), resolve(process.env.UIX_STORAGE_PATH, '.uix-secrets'))

    httpService = new HttpService()

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [StatusModule],
    }).overrideProvider(HttpService).useValue(httpService).compile()

    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter())

    await app.init()
    await app.getHttpAdapter().getInstance().ready()

    statusGateway = app.get(StatusGateway)
    statusService = app.get(StatusService)
    pluginsService = app.get(PluginsService)
    configService = app.get(ConfigService)
    ipcService = app.get(HomebridgeIpcService)
  })

  beforeEach(async () => {
    if (client) {
      client.emit('disconnect')
    }

    vi.resetAllMocks()

    client = new EventEmitter()
    vi.spyOn(client, 'emit')
    vi.spyOn(client, 'on')
  })

  describe('Dashboard Layout', () => {
    it('should save and return dashboard layout', async () => {
      const layout = [
        { widget: 'cpu', order: 1 },
        { widget: 'memory', order: 2 },
      ]

      const setResult = await statusGateway.setDashboardLayout(client, layout)
      expect(setResult).toEqual({ status: 'ok' })

      const getResult = await statusGateway.getDashboardLayout()
      expect(getResult).toEqual(layout)
    })

    it('only lets an admin change the shared layout', () => {
      const guards = Reflect.getMetadata('__guards__', StatusGateway.prototype.setDashboardLayout) ?? []
      expect(guards).toContain(WsAdminGuard)
    })

    it.each([
      ['a text', 'x'],
      [
        'an object',
        { widget: 'cpu' },
      ],
      [
        'a list with a null',
        [null],
      ],
      ['null', null],
    ])(
      'refuses %s as the layout and keeps the saved one',
      async (_label, layout) => {
        const before = await statusGateway.getDashboardLayout()
        const result = await statusGateway.setDashboardLayout(client, layout)
        expect(result).toBeInstanceOf(WsException)
        expect(await statusGateway.getDashboardLayout()).toEqual(before)
      },
    )

    it('should return layout from cache after being set', async () => {
      // The layout was set in the previous test and cached in memory
      const result = await statusGateway.getDashboardLayout()
      expect(result).toBeDefined()
      expect(Array.isArray(result)).toBe(true)
    })
  })

  describe('Dashboard Init', () => {
    const mockLayout = [
      { widget: 'cpu', order: 1 },
    ] as any

    it('returns just the layout on non-Raspberry-Pi hosts', async () => {
      vi.spyOn(statusService as any, 'resolveDashboardFor').mockResolvedValue({ id: 'default', name: '', layout: mockLayout })
      Object.defineProperty(configService, 'runningOnRaspberryPi', { value: false, configurable: true })

      const result = await statusGateway.getDashboardInit() as any
      expect(result.layout).toEqual(mockLayout)
      expect(result).not.toHaveProperty('rpiThrottled')
    })

    it('attaches rpiThrottled on Raspberry-Pi hosts', async () => {
      const mockRpi = { underVoltage: false, throttled: false }
      vi.spyOn(statusService as any, 'resolveDashboardFor').mockResolvedValue({ id: 'default', name: '', layout: mockLayout })
      vi.spyOn(statusService, 'getRaspberryPiThrottledStatus').mockResolvedValue(mockRpi as any)
      Object.defineProperty(configService, 'runningOnRaspberryPi', { value: true, configurable: true })

      const result = await statusGateway.getDashboardInit() as any
      expect(result.layout).toEqual(mockLayout)
      expect(result.rpiThrottled).toEqual(mockRpi)
    })

    it('swallows Raspberry-Pi IPC failures and still returns the layout', async () => {
      vi.spyOn(statusService as any, 'resolveDashboardFor').mockResolvedValue({ id: 'default', name: '', layout: mockLayout })
      vi.spyOn(statusService, 'getRaspberryPiThrottledStatus').mockRejectedValue(new Error('vcgencmd down'))
      Object.defineProperty(configService, 'runningOnRaspberryPi', { value: true, configurable: true })

      const result = await statusGateway.getDashboardInit() as any
      expect(result.layout).toEqual(mockLayout)
      expect(result).not.toHaveProperty('rpiThrottled')
    })

    it('returns a WsException when layout retrieval itself fails', async () => {
      vi.spyOn(statusService, 'getDashboardInit').mockRejectedValue(new Error('layout down'))

      const result = await statusGateway.getDashboardInit()
      expect((result as any).message).toBe('layout down')
    })
  })

  describe('Dashboards for each user', () => {
    const adminClient = () => ({
      data: {
        user: { username: 'admin', admin: true },
      },
    })
    const userClient = (username: string) => ({
      data: {
        user: { username, admin: false },
      },
    })
    const defaultLayout = [
      { component: 'CpuWidgetComponent', x: 0, y: 0 },
    ]
    const kioskLayout = [
      { component: 'ClockWidgetComponent', x: 0, y: 0 },
    ]

    beforeEach(async () => {
      await remove(dashboardProfilesPath)
      // Drop the cached copy so every test starts from the file
      ;(statusService as any).dashboardProfiles = undefined
      await statusGateway.setDashboardLayout(adminClient(), defaultLayout)
    })

    it('gives every user the default dashboard until one is assigned', async () => {
      const result = await statusGateway.getDashboardInit(userClient('guest')) as any
      expect(result.dashboard).toEqual({ id: 'default', name: '' })
      expect(result.layout).toEqual(defaultLayout)
    })

    it('creates a dashboard, saves its layout and shows it only to the users assigned to it', async () => {
      const kiosk = await statusGateway.createDashboard(adminClient(), { name: 'Kiosk' }) as any
      expect(kiosk).toMatchObject({ name: 'Kiosk', widgets: 0 })

      expect(await statusGateway.setDashboardLayout(adminClient(), { id: kiosk.id, layout: kioskLayout })).toEqual({ status: 'ok' })
      expect(await statusGateway.setDashboardAssignments(adminClient(), {
        assignments: { kiosk: kiosk.id },
      })).toEqual({ status: 'ok' })

      const forKiosk = await statusGateway.getDashboardInit(userClient('kiosk')) as any
      expect(forKiosk.dashboard).toEqual({ id: kiosk.id, name: 'Kiosk' })
      expect(forKiosk.layout).toEqual(kioskLayout)

      // Another user, and the default dashboard itself, are untouched
      expect((await statusGateway.getDashboardInit(userClient('guest')) as any).layout).toEqual(defaultLayout)
      expect(await statusGateway.getDashboardLayout(userClient('kiosk'))).toEqual(kioskLayout)
      expect(await statusGateway.getDashboardLayout()).toEqual(defaultLayout)
    })

    it('keeps the default dashboard in its old format, so an older UI still reads it', async () => {
      const kiosk = await statusGateway.createDashboard(adminClient(), { name: 'Kiosk' }) as any
      await statusGateway.setDashboardLayout(adminClient(), { id: kiosk.id, layout: kioskLayout })
      expect(JSON.parse(await readFile(dashboardLayoutPath, 'utf8'))).toEqual(defaultLayout)
    })

    it('copies the widgets of another dashboard when asked', async () => {
      const copy = await statusGateway.createDashboard(adminClient(), { name: 'Guest', copyFrom: 'default' }) as any
      expect(copy.widgets).toBe(1)
      expect((await statusGateway.getDashboard(adminClient(), { id: copy.id }) as any).layout).toEqual(defaultLayout)
    })

    it('lists every dashboard with the default first', async () => {
      const kiosk = await statusGateway.createDashboard(adminClient(), { name: 'Kiosk' }) as any
      await statusGateway.setDashboardAssignments(adminClient(), {
        assignments: { kiosk: kiosk.id, guest: 'default' },
      })
      const overview = await statusGateway.getDashboards() as any
      expect(overview.dashboards.map((d: any) => d.id)).toEqual(['default', kiosk.id])
      // Giving someone the default dashboard is the same as no assignment
      expect(overview.assignments).toEqual({ kiosk: kiosk.id })
    })

    it('renames a dashboard and refuses a name that is taken or empty', async () => {
      const kiosk = await statusGateway.createDashboard(adminClient(), { name: 'Kiosk' }) as any
      await statusGateway.createDashboard(adminClient(), { name: 'Guest' })

      expect(await statusGateway.renameDashboard(adminClient(), { id: kiosk.id, name: 'Hallway' })).toEqual({ status: 'ok' })
      expect(await statusGateway.renameDashboard(adminClient(), { id: kiosk.id, name: 'guest' })).toBeInstanceOf(WsException)
      expect(await statusGateway.renameDashboard(adminClient(), { id: kiosk.id, name: '   ' })).toBeInstanceOf(WsException)
      expect(await statusGateway.createDashboard(adminClient(), { name: 'Hallway' })).toBeInstanceOf(WsException)
      expect((await statusGateway.getDashboard(adminClient(), { id: kiosk.id }) as any).name).toBe('Hallway')
    })

    it('sends the users of a deleted dashboard back to the default one', async () => {
      const kiosk = await statusGateway.createDashboard(adminClient(), { name: 'Kiosk' }) as any
      await statusGateway.setDashboardAssignments(adminClient(), {
        assignments: { kiosk: kiosk.id },
      })

      expect(await statusGateway.deleteDashboard(adminClient(), { id: kiosk.id })).toEqual({ status: 'ok' })
      expect((await statusGateway.getDashboards() as any).assignments).toEqual({})
      expect((await statusGateway.getDashboardInit(userClient('kiosk')) as any).dashboard.id).toBe('default')
    })

    it('refuses to delete the default dashboard', async () => {
      expect(await statusGateway.deleteDashboard(adminClient(), { id: 'default' })).toBeInstanceOf(WsException)
    })

    it('refuses an assignment to a dashboard that does not exist, and keeps the saved ones', async () => {
      const kiosk = await statusGateway.createDashboard(adminClient(), { name: 'Kiosk' }) as any
      await statusGateway.setDashboardAssignments(adminClient(), {
        assignments: { kiosk: kiosk.id },
      })

      expect(await statusGateway.setDashboardAssignments(adminClient(), {
        assignments: { kiosk: 'nope' },
      })).toBeInstanceOf(WsException)
      expect((await statusGateway.getDashboards() as any).assignments).toEqual({ kiosk: kiosk.id })
    })

    it('refuses to save a layout to a dashboard that does not exist', async () => {
      expect(await statusGateway.setDashboardLayout(adminClient(), { id: 'nope', layout: kioskLayout })).toBeInstanceOf(WsException)
    })

    it('ignores a damaged profiles file and shows the default dashboard', async () => {
      await writeFile(dashboardProfilesPath, '{ not json')
      ;(statusService as any).dashboardProfiles = undefined
      const result = await statusGateway.getDashboardInit(userClient('kiosk')) as any
      expect(result.dashboard.id).toBe('default')
      expect(result.layout).toEqual(defaultLayout)
    })

    it.each([
      'getDashboards',
      'getDashboard',
      'createDashboard',
      'renameDashboard',
      'deleteDashboard',
      'setDashboardAssignments',
    ] as const)('only lets an admin use %s', (method) => {
      const guards = Reflect.getMetadata('__guards__', StatusGateway.prototype[method]) ?? []
      expect(guards).toContain(WsAdminGuard)
    })

    it('does not let a user pick whose dashboard they get', () => {
      const guards = Reflect.getMetadata('__guards__', StatusGateway.prototype.getDashboardInit) ?? []
      expect(guards).not.toContain(WsAdminGuard)
      // The handler takes no payload: the user comes from the verified token only
      expect(StatusGateway.prototype.getDashboardInit.length).toBeLessThanOrEqual(1)
    })
  })

  describe('Version Checks', () => {
    it('should return homebridge version info', async () => {
      const mockPackage = {
        name: 'homebridge',
        installedVersion: '1.7.0',
        latestVersion: '1.8.0',
        updateAvailable: true,
      }
      vi.spyOn(pluginsService, 'getHomebridgePackage').mockResolvedValue(mockPackage as any)

      const result = await statusGateway.homebridgeVersionCheck()
      expect(result).toEqual(mockPackage)
    })

    it('should return WsException when homebridge version check fails', async () => {
      vi.spyOn(pluginsService, 'getHomebridgePackage').mockRejectedValue(new Error('npm error'))

      const result = await statusGateway.homebridgeVersionCheck()
      expect((result as any).message).toBe('npm error')
    })

    it('should return homebridge UI version info', async () => {
      const mockPackage = { name: 'homebridge-config-ui-x', installedVersion: '5.0.0' }
      vi.spyOn(pluginsService, 'getHomebridgeUiPackage').mockResolvedValue(mockPackage as any)

      const result = await statusGateway.homebridgeUiVersionCheck()
      expect(result).toEqual(mockPackage)
    })

    it('should return WsException when UI version check fails', async () => {
      vi.spyOn(pluginsService, 'getHomebridgeUiPackage').mockRejectedValue(new Error('ui error'))

      const result = await statusGateway.homebridgeUiVersionCheck()
      expect((result as any).message).toBe('ui error')
    })

    it('should return npm version info', async () => {
      const mockPackage = { name: 'npm', installedVersion: '9.0.0' }
      vi.spyOn(pluginsService, 'getNpmPackage').mockResolvedValue(mockPackage as any)

      const result = await statusGateway.npmVersionCheck()
      expect(result).toEqual(mockPackage)
    })

    it('should return WsException when npm version check fails', async () => {
      vi.spyOn(pluginsService, 'getNpmPackage').mockRejectedValue(new Error('npm error'))

      const result = await statusGateway.npmVersionCheck()
      expect((result as any).message).toBe('npm error')
    })

    it('should return nodejs version info', async () => {
      const nodeData = [
        { version: 'v24.11.0', lts: 'Krypton' },
        { version: 'v22.21.1', lts: 'Jod' },
        { version: 'v20.19.5', lts: 'Iron' },
      ]

      const response: AxiosResponse<any> = {
        data: nodeData,
        headers: {},
        config: { url: 'https://nodejs.org/dist/index.json' } as InternalAxiosRequestConfig,
        status: 200,
        statusText: 'OK',
      }

      vi.spyOn(httpService, 'get').mockReturnValue(of(response) as any)

      const result = await statusGateway.nodeVersionCheck()
      expect(result).toHaveProperty('currentVersion')
      expect(result).toHaveProperty('latestVersion')
      expect(result).toHaveProperty('updateAvailable')
      expect((result as any).currentVersion).toBe(process.version)
    })

    it('should return WsException when nodejs version check fails', async () => {
      vi.spyOn(statusService, 'getNodeVersionInfo').mockRejectedValue(new Error('node error'))

      const result = await statusGateway.nodeVersionCheck()
      expect((result as any).message).toBe('node error')
    })

    it('should clear nodejs version cache and return success', () => {
      const result = statusGateway.clearNodeJsVersionCache()
      expect(result).toEqual({ success: true })
    })
  })

  describe('Docker Version Check', () => {
    it('should return docker version info', async () => {
      const mockDetails = { currentVersion: '2024-01-01', latestVersion: '2024-02-01', updateAvailable: true }
      vi.spyOn(statusService, 'getDockerDetails').mockResolvedValue(mockDetails as any)

      const result = await statusGateway.dockerVersionCheck()
      expect(result).toEqual(mockDetails)
    })

    it('should return WsException when docker version check fails', async () => {
      vi.spyOn(statusService, 'getDockerDetails').mockRejectedValue(new Error('docker error'))

      const result = await statusGateway.dockerVersionCheck()
      expect((result as any).message).toBe('docker error')
    })
  })

  describe('Server Network Info', () => {
    it('uses the default interface when the request has no data', async () => {
      const usage = { net: {}, point: 0 }
      const spy = vi.spyOn(statusService, 'getCurrentNetworkUsage').mockResolvedValue(usage as any)

      const result = await statusGateway.getServerNetworkInfo(client)

      expect(spy).toHaveBeenCalledWith([])
      expect(result).toBe(usage)
    })
  })

  describe('Out of Date Plugins', () => {
    it('should return out of date plugins list', async () => {
      const mockPlugins = [
        { name: 'homebridge-test', installedVersion: '1.0.0', latestVersion: '2.0.0' },
      ]
      vi.spyOn(pluginsService, 'getOutOfDatePlugins').mockResolvedValue(mockPlugins as any)

      const result = await statusGateway.getOutOfDatePlugins()
      expect(result).toEqual(mockPlugins)
    })

    it('should return WsException when out of date plugins check fails', async () => {
      vi.spyOn(pluginsService, 'getOutOfDatePlugins').mockRejectedValue(new Error('plugins error'))

      const result = await statusGateway.getOutOfDatePlugins()
      expect((result as any).message).toBe('plugins error')
    })
  })

  describe('Version Overview', () => {
    const mockServerInfo = {
      serviceUser: 'tester',
      homebridgeRunningInDocker: false,
      nodeVersion: 'v22.0.0',
    } as any
    const mockNode = { currentVersion: 'v22.0.0', latestVersion: 'v22.0.0', updateAvailable: false } as any
    const mockHomebridge = {
      name: 'homebridge',
      installedVersion: '2.0.0',
      latestVersion: '2.0.0',
      updateAvailable: false,
    } as any
    const mockHomebridgeUi = { name: 'homebridge-config-ui-x', installedVersion: '5.0.0' } as any
    const mockOutOfDatePlugins = [
      { name: 'homebridge-test', installedVersion: '1.0.0', latestVersion: '2.0.0' },
    ] as any
    const mockHbV2ReadyPlugins = [
      {
        name: 'homebridge-config-ui-x',
        engines: { homebridge: '^1.6.0 || ^2.0.0' },
      },
      {
        name: 'homebridge-foo',
        engines: { homebridge: '^2.0.0' },
      },
      {
        name: 'homebridge-bar',
        engines: { homebridge: '>=2.0.0-beta.0' },
      },
    ] as any

    const mockAllForHappyPath = () => {
      vi.spyOn(statusService, 'getHomebridgeServerInfo').mockResolvedValue(mockServerInfo)
      vi.spyOn(statusService, 'getNodeVersionInfo').mockResolvedValue(mockNode)
      vi.spyOn(pluginsService, 'getHomebridgePackage').mockResolvedValue(mockHomebridge)
      vi.spyOn(pluginsService, 'getHomebridgeUiPackage').mockResolvedValue(mockHomebridgeUi)
      vi.spyOn(pluginsService, 'getOutOfDatePlugins').mockResolvedValue(mockOutOfDatePlugins)
      vi.spyOn(pluginsService, 'getInstalledPlugins').mockResolvedValue(mockHbV2ReadyPlugins)
    }

    it('should return all version fields on happy path', async () => {
      mockAllForHappyPath()

      const result = await statusGateway.getVersionOverview(admin) as any
      expect(result.serverInfo).toEqual(mockServerInfo)
      expect(result.node).toEqual(mockNode)
      expect(result.homebridge).toEqual(mockHomebridge)
      expect(result.homebridgeUi).toEqual(mockHomebridgeUi)
      expect(result.outOfDatePlugins).toEqual(mockOutOfDatePlugins)
      expect(result.docker).toBeNull()
      expect(result.hbV2Ready).toBe(true)
    })

    it('should leave the host details out of the server info for a non-admin', async () => {
      mockAllForHappyPath()
      vi.spyOn(statusService, 'getHomebridgeServerInfo').mockResolvedValue({
        ...mockServerInfo,
        serviceUser: 'homebridge',
        homebridgeStoragePath: '/var/lib/homebridge',
        network: { ip4: '192.0.2.1' },
        os: { platform: 'linux', hostname: 'pi', serial: 'abc' },
      } as any)

      const overview = await statusGateway.getVersionOverview(guest) as any
      const info = await statusGateway.getHomebridgeServerInfo(guest) as any

      expect(overview.node).toEqual(mockNode)
      for (const serverInfo of [overview.serverInfo, info]) {
        expect(serverInfo).not.toHaveProperty('serviceUser')
        expect(serverInfo).not.toHaveProperty('homebridgeStoragePath')
        expect(serverInfo.network).toEqual({})
        expect(serverInfo.os.platform).toBe('linux')
        expect(serverInfo.os).not.toHaveProperty('hostname')
        expect(serverInfo.os).not.toHaveProperty('serial')
      }
    })

    it('should return docker details when running in docker', async () => {
      const mockDocker = {
        currentVersion: '2024-01-01',
        latestVersion: '2024-02-01',
        updateAvailable: true,
        latestReleaseBody: '',
      }
      vi.spyOn(statusService, 'getHomebridgeServerInfo').mockResolvedValue({ ...mockServerInfo, homebridgeRunningInDocker: true })
      vi.spyOn(statusService, 'getNodeVersionInfo').mockResolvedValue(mockNode)
      vi.spyOn(pluginsService, 'getHomebridgePackage').mockResolvedValue(mockHomebridge)
      vi.spyOn(pluginsService, 'getHomebridgeUiPackage').mockResolvedValue(mockHomebridgeUi)
      vi.spyOn(pluginsService, 'getOutOfDatePlugins').mockResolvedValue(mockOutOfDatePlugins)
      vi.spyOn(pluginsService, 'getInstalledPlugins').mockResolvedValue(mockHbV2ReadyPlugins)
      vi.spyOn(statusService, 'getDockerDetails').mockResolvedValue(mockDocker as any)

      const result = await statusGateway.getVersionOverview(admin) as any
      expect(result.docker).toEqual(mockDocker)
    })

    it('should return the apt package details only for a package that can update itself', async () => {
      const details = {
        currentVersion: '2.0.30',
        latestVersion: '2.0.31',
        latestReleaseBody: '',
        updateAvailable: true,
        channel: 'stable' as const,
        channelVersions: { stable: '2.0.31' },
        canSetChannel: true,
        canStartJobs: true,
      }
      const aptPackageService = app.get(AptPackageService)
      configService.canUpdateAptPackage = false
      const getDetails = vi.spyOn(aptPackageService, 'getDetails').mockResolvedValue(details)
      mockAllForHappyPath()

      expect((await statusGateway.getVersionOverview(admin) as any).aptPackage).toBeNull()
      expect(getDetails).not.toHaveBeenCalled()

      configService.canUpdateAptPackage = true
      expect((await statusGateway.getVersionOverview(admin) as any).aptPackage).toEqual(details)

      // A failed check must not take the rest of the widget with it
      getDetails.mockRejectedValue(new Error('no dpkg'))
      const result = await statusGateway.getVersionOverview(admin) as any
      expect(result.aptPackage).toBeNull()
      expect(result.homebridge).toEqual(mockHomebridge)
      configService.canUpdateAptPackage = false
    })

    it('should null individual fields when their source rejects', async () => {
      vi.spyOn(statusService, 'getHomebridgeServerInfo').mockResolvedValue(mockServerInfo)
      vi.spyOn(statusService, 'getNodeVersionInfo').mockRejectedValue(new Error('node down'))
      vi.spyOn(pluginsService, 'getHomebridgePackage').mockResolvedValue(mockHomebridge)
      vi.spyOn(pluginsService, 'getHomebridgeUiPackage').mockRejectedValue(new Error('ui down'))
      vi.spyOn(pluginsService, 'getOutOfDatePlugins').mockRejectedValue(new Error('outdated down'))
      vi.spyOn(pluginsService, 'getInstalledPlugins').mockResolvedValue(mockHbV2ReadyPlugins)

      const result = await statusGateway.getVersionOverview(admin) as any
      expect(result.node).toBeNull()
      expect(result.homebridgeUi).toBeNull()
      expect(result.outOfDatePlugins).toEqual([])
      // Survivors still present
      expect(result.serverInfo).toEqual(mockServerInfo)
      expect(result.homebridge).toEqual(mockHomebridge)
      expect(result.hbV2Ready).toBe(true)
    })

    it('should return hbV2Ready=false when any non-ui plugin lacks a v2 engine constraint', async () => {
      vi.spyOn(statusService, 'getHomebridgeServerInfo').mockResolvedValue(mockServerInfo)
      vi.spyOn(statusService, 'getNodeVersionInfo').mockResolvedValue(mockNode)
      vi.spyOn(pluginsService, 'getHomebridgePackage').mockResolvedValue(mockHomebridge)
      vi.spyOn(pluginsService, 'getHomebridgeUiPackage').mockResolvedValue(mockHomebridgeUi)
      vi.spyOn(pluginsService, 'getOutOfDatePlugins').mockResolvedValue([])
      vi.spyOn(pluginsService, 'getInstalledPlugins').mockResolvedValue([
        {
          name: 'homebridge-foo',
          engines: { homebridge: '^2.0.0' },
        },
        {
          name: 'homebridge-bar',
          engines: { homebridge: '^1.6.0' },
        },
      ] as any)

      const result = await statusGateway.getVersionOverview(admin) as any
      expect(result.hbV2Ready).toBe(false)
    })

    it('should ignore homebridge-config-ui-x in hbV2Ready computation', async () => {
      vi.spyOn(statusService, 'getHomebridgeServerInfo').mockResolvedValue(mockServerInfo)
      vi.spyOn(statusService, 'getNodeVersionInfo').mockResolvedValue(mockNode)
      vi.spyOn(pluginsService, 'getHomebridgePackage').mockResolvedValue(mockHomebridge)
      vi.spyOn(pluginsService, 'getHomebridgeUiPackage').mockResolvedValue(mockHomebridgeUi)
      vi.spyOn(pluginsService, 'getOutOfDatePlugins').mockResolvedValue([])
      vi.spyOn(pluginsService, 'getInstalledPlugins').mockResolvedValue([
        // UI plugin without a v2 range — must NOT block hbV2Ready
        {
          name: 'homebridge-config-ui-x',
          engines: { homebridge: '^1.6.0' },
        },
        {
          name: 'homebridge-foo',
          engines: { homebridge: '^2.0.0' },
        },
      ] as any)

      const result = await statusGateway.getVersionOverview(admin) as any
      expect(result.hbV2Ready).toBe(true)
    })

    it('should return WsException when the aggregator itself throws', async () => {
      vi.spyOn(statusService, 'getVersionOverview').mockRejectedValue(new Error('overview error'))

      const result = await statusGateway.getVersionOverview(admin)
      expect((result as any).message).toBe('overview error')
    })
  })

  describe('Server Info', () => {
    it('should return homebridge server info', async () => {
      const result = await statusGateway.getHomebridgeServerInfo(admin)
      expect(result).toHaveProperty('serviceUser')
      expect(result).toHaveProperty('homebridgeStoragePath')
      expect(result).toHaveProperty('nodeVersion')
      expect(result).toHaveProperty('os')
      expect(result).toHaveProperty('time')
      expect(typeof (result as any).time.uptime).toBe('number')
      expect(result).toHaveProperty('network')
    }, 30000)

    it('should return WsException when server info fails', async () => {
      vi.spyOn(statusService, 'getHomebridgeServerInfo').mockRejectedValue(new Error('server error'))

      const result = await statusGateway.getHomebridgeServerInfo(admin)
      expect((result as any).message).toBe('server error')
    })

    it('should return CPU info', async () => {
      const result = await statusGateway.getServerCpuInfo()
      expect(result).toHaveProperty('cpuTemperature')
      expect(result).toHaveProperty('cpuLoadHistory')
    }, 30000)

    it('should return memory info', async () => {
      const result = await statusGateway.getServerMemoryInfo()
      expect(result).toHaveProperty('mem')
      expect(result).toHaveProperty('memoryUsageHistory')
    }, 30000)

    it('should return empty CPU info when metrics monitoring is disabled', async () => {
      configService.ui.disableServerMetricsMonitoring = true
      try {
        const result = await statusGateway.getServerCpuInfo()
        expect((result as any).cpuLoadHistory).toEqual([])
        expect((result as any).cpuTemperature).toEqual({ main: -1, cores: [], max: -1 })
      } finally {
        delete configService.ui.disableServerMetricsMonitoring
      }
    })

    it('should return empty memory info when metrics monitoring is disabled', async () => {
      configService.ui.disableServerMetricsMonitoring = true
      try {
        const result = await statusGateway.getServerMemoryInfo()
        expect((result as any).mem).toBeNull()
        expect((result as any).memoryUsageHistory).toEqual([])
      } finally {
        delete configService.ui.disableServerMetricsMonitoring
      }
    })

    it('should return network info with default interface', async () => {
      const result = await statusGateway.getServerNetworkInfo(client, { netInterfaces: [] })
      expect(result).toHaveProperty('net')
      expect(result).toHaveProperty('point')
    }, NETWORK_TEST_TIMEOUT)

    it('should return uptime info', async () => {
      const result = await statusGateway.getServerUptimeInfo()
      expect(result).toHaveProperty('time')
      expect(typeof (result as any).time.uptime).toBe('number')
      expect(result).toHaveProperty('processUptime')
      expect(typeof (result as any).processUptime).toBe('number')
    })
  })

  describe('Homebridge Status', () => {
    it('should return homebridge pairing pin', async () => {
      const result = await statusGateway.getHomebridgePairingPin(admin)
      expect(result).toHaveProperty('pin')
      expect(result).toHaveProperty('paired')
      expect(result).toHaveProperty('matter')
      expect((result as any).pin).toBe(configService.homebridgeConfig.bridge.pin)
    })

    it('should return WsException when pairing pin fails', async () => {
      vi.spyOn(statusService, 'getHomebridgePairingPin').mockRejectedValue(new Error('pin error'))

      const result = await statusGateway.getHomebridgePairingPin(admin)
      expect((result as any).message).toBe('pin error')
    })

    it('should return homebridge status', async () => {
      const result = await statusGateway.getHomebridgeStatus(admin)
      expect(result).toHaveProperty('status')
      expect(result).toHaveProperty('consolePort')
      expect(result).toHaveProperty('name')
      expect(result).toHaveProperty('port')
      expect(result).toHaveProperty('pin')
      expect(result).toHaveProperty('packageVersion')
    })

    it('should return WsException when homebridge status fails', async () => {
      vi.spyOn(statusService, 'getHomebridgeStatus').mockRejectedValue(new Error('status error'))

      const result = await statusGateway.getHomebridgeStatus(admin)
      expect((result as any).message).toBe('status error')
    })
  })

  describe('Monitor Server Status', () => {
    it('should start watching stats and emit initial status', async () => {
      client.data = admin.data
      await statusGateway.serverStatus(client)

      // watchStats is async internally - wait for it to emit
      await new Promise(res => setTimeout(res, 100))

      expect(client.emit).toHaveBeenCalledWith('homebridge-status', expect.objectContaining({
        status: expect.any(String),
        pin: expect.any(String),
      }))
    })

    it('should leave the other disconnect handlers of the socket in place when the watch ends', async () => {
      const otherDisconnect = vi.fn()
      client.on('disconnect', otherDisconnect)
      client.data = admin.data
      await statusService.watchStats(client)

      client.emit('end')

      expect(client.listeners('disconnect')).toEqual([otherDisconnect])
      expect(client.listenerCount('end')).toBe(0)
    })

    it('should emit updated status when homebridge status changes', async () => {
      await statusGateway.serverStatus(client)
      await new Promise(res => setTimeout(res, 100))

      // Clear initial emit calls
      vi.mocked(client.emit).mockClear()

      // Simulate status change
      ipcService.emit('serverStatusUpdate', { status: 'up' })

      await new Promise(res => setTimeout(res, 100))

      expect(client.emit).toHaveBeenCalledWith('homebridge-status', expect.objectContaining({
        status: 'up',
      }))
    })

    it('should only include the pairing fields for an admin', async () => {
      ipcService.emit('serverStatusUpdate', {
        status: 'ok',
        setupUri: 'X-HM://TEST',
        paired: false,
        matter: {
          enabled: true,
          pin: '1234-567-8901',
          setupUri: 'MT:TEST',
          deviceCount: 2,
        },
      })

      const forAdmin: any[] = [await statusGateway.getHomebridgePairingPin(admin), await statusGateway.getHomebridgeStatus(admin)]
      const forGuest: any[] = [await statusGateway.getHomebridgePairingPin(guest), await statusGateway.getHomebridgeStatus(guest)]

      client.data = guest.data
      await statusGateway.serverStatus(client)
      await new Promise(res => setTimeout(res, 100))
      ipcService.emit('serverStatusUpdate', { status: 'ok' })
      await new Promise(res => setTimeout(res, 100))
      const pushed = vi.mocked(client.emit).mock.calls.filter(([event]) => event === 'homebridge-status').map(([, data]) => data)
      expect(pushed).toHaveLength(2)

      for (const data of forAdmin) {
        expect(data).toMatchObject({
          pin: configService.homebridgeConfig.bridge.pin,
          setupUri: 'X-HM://TEST',
          matter: { pin: '1234-567-8901', setupUri: 'MT:TEST' },
        })
      }
      for (const data of [
        ...forGuest,
        ...pushed,
      ]) {
        expect(data).not.toHaveProperty('pin')
        expect(data).not.toHaveProperty('setupUri')
        expect(data.matter).toEqual({ enabled: true, deviceCount: 2 })
      }
      client.emit('end')
    })

    it('should clean up on client disconnect', async () => {
      await statusGateway.serverStatus(client)
      await new Promise(res => setTimeout(res, 100))

      // Disconnect
      client.emit('disconnect')

      // Clear emit calls
      vi.mocked(client.emit).mockClear()

      // Emit another status change - should NOT reach client
      ipcService.emit('serverStatusUpdate', { status: 'down' })

      await new Promise(res => setTimeout(res, 100))

      // The 'homebridge-status' event should not have been emitted after disconnect
      const homebridgeStatusCalls = vi.mocked(client.emit).mock.calls.filter(
        call => call[0] === 'homebridge-status',
      )
      expect(homebridgeStatusCalls).toHaveLength(0)
    })
  })

  describe('Raspberry Pi Throttled Status', () => {
    it('should return WsException when not on Raspberry Pi', async () => {
      // Earlier tests in this file set runningOnRaspberryPi=true via
      // Object.defineProperty without cleanup, so explicitly assert the
      // non-Pi state here rather than relying on the default value.
      Object.defineProperty(configService, 'runningOnRaspberryPi', { value: false, configurable: true })

      const result = await statusGateway.getRaspberryPiThrottledStatus()
      // Not running on a Raspberry Pi in test, so should return WsException
      expect((result as any).message).toBeDefined()
    })
  })

  describe('Docker Version Checking', () => {
    const mockReleases = [
      {
        tag_name: '2025-12-15',
        published_at: '2025-12-15T00:00:00Z',
        prerelease: false,
        body: 'Stable release notes',
      },
      {
        tag_name: '2025-12-01',
        published_at: '2025-12-01T00:00:00Z',
        prerelease: false,
        body: 'Older stable',
      },
      {
        tag_name: 'beta-2025-12-20',
        published_at: '2025-12-20T00:00:00Z',
        prerelease: true,
        body: 'Beta notes',
      },
      {
        tag_name: 'test-2025-12-18',
        published_at: '2025-12-18T00:00:00Z',
        prerelease: true,
        body: 'Test notes',
      },
    ]

    it('getRecentReleases should parse and tag releases correctly', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => mockReleases,
      } as Response)

      const { releases, rawReleases } = await statusService.getRecentReleases()

      expect(rawReleases).toHaveLength(4)
      expect(releases).toHaveLength(4)

      // Check stable tagging
      const stable = releases.find(r => r.version === '2025-12-15')!
      expect(stable.isLatestStable).toBe(true)
      expect(stable.isTest).toBe(false)

      // Check beta tagging
      const beta = releases.find(r => r.version === 'beta-2025-12-20')!
      expect(beta.testTag).toBe('beta')
      expect(beta.isTest).toBe(true)

      // Check test tagging
      const test = releases.find(r => r.version === 'test-2025-12-18')!
      expect(test.testTag).toBe('test')
      expect(test.isTest).toBe(true)

      vi.mocked(globalThis.fetch).mockRestore()
    })

    it('getRecentReleases should return empty on non-200 response', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
      } as Response)

      const { releases, rawReleases } = await statusService.getRecentReleases()

      expect(releases).toEqual([])
      expect(rawReleases).toEqual([])

      vi.mocked(globalThis.fetch).mockRestore()
    })

    it('getRecentReleases should return empty on invalid response data', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => 'not an array',
      } as Response)

      const { releases, rawReleases } = await statusService.getRecentReleases()

      expect(releases).toEqual([])
      expect(rawReleases).toEqual([])

      vi.mocked(globalThis.fetch).mockRestore()
    })

    it('getRecentReleases should return empty on fetch error', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network error'))

      const { releases, rawReleases } = await statusService.getRecentReleases()

      expect(releases).toEqual([])
      expect(rawReleases).toEqual([])

      vi.mocked(globalThis.fetch).mockRestore()
    })

    describe('each kind of image', () => {
      const original = process.env.DOCKER_HOMEBRIDGE_VERSION
      const release = (tag_name: string) => ({
        tag_name,
        published_at: `${tag_name.slice(-10)}T00:00:00Z`,
        prerelease: false,
        body: `Notes of ${tag_name}`,
      })

      beforeEach(() => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
          ok: true,
          json: async () => [
            '2026-12-22',
            '2026-12-10',
            'alpha-2026-12-20',
            'alpha-2026-12-24',
            'beta-2026-12-27',
            'legacy-2026-12-02',
            'legacy-2026-12-15',
            'synology-2026-12-19',
          ].map(release),
        } as Response)
      })

      afterEach(() => {
        vi.mocked(globalThis.fetch).mockRestore()
        if (original === undefined) {
          delete process.env.DOCKER_HOMEBRIDGE_VERSION
        } else {
          process.env.DOCKER_HOMEBRIDGE_VERSION = original
        }
      })

      it.each([
        ['2026-12-10', '2026-12-22'],
        ['alpha-2026-12-20', 'alpha-2026-12-24'],
        ['beta-2026-12-23', 'beta-2026-12-27'],
        ['legacy-2026-12-02', 'legacy-2026-12-15'],
        ['synology-2026-12-03', 'synology-2026-12-19'],
      ])('offers %s an update to its own kind only', async (current, latest) => {
        process.env.DOCKER_HOMEBRIDGE_VERSION = current

        expect(await statusService.getDockerDetails()).toEqual({
          currentVersion: current,
          latestVersion: latest,
          latestReleaseBody: `Notes of ${latest}`,
          updateAvailable: true,
        })
      })

      it.each([
        ['the newest of its kind', 'legacy-2026-12-15', 'legacy-2026-12-15'],
        ['of a kind with no releases in the list', 'other-2026-01-01', null],
      ])('offers no update to an image that is %s', async (_label, current, latest) => {
        process.env.DOCKER_HOMEBRIDGE_VERSION = current

        expect(await statusService.getDockerDetails()).toMatchObject({
          latestVersion: latest,
          updateAvailable: false,
        })
      })
    })

    it('getDockerDetails should return no update when no DOCKER_HOMEBRIDGE_VERSION set', async () => {
      delete process.env.DOCKER_HOMEBRIDGE_VERSION

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => mockReleases,
      } as Response)

      const result = await statusService.getDockerDetails()

      expect(result.currentVersion).toBeUndefined()
      expect(result.latestVersion).toBe('2025-12-15') // latest stable
      expect(result.updateAvailable).toBe(false)

      vi.mocked(globalThis.fetch).mockRestore()
    })

    it('getDockerDetails should detect stable update available', async () => {
      process.env.DOCKER_HOMEBRIDGE_VERSION = '2025-12-01'

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => mockReleases,
      } as Response)

      const result = await statusService.getDockerDetails()

      expect(result.currentVersion).toBe('2025-12-01')
      expect(result.latestVersion).toBe('2025-12-15')
      expect(result.updateAvailable).toBe(true)
      expect(result.latestReleaseBody).toBe('Stable release notes')

      delete process.env.DOCKER_HOMEBRIDGE_VERSION
      vi.mocked(globalThis.fetch).mockRestore()
    })

    it('getDockerDetails should detect no update when on latest stable', async () => {
      process.env.DOCKER_HOMEBRIDGE_VERSION = '2025-12-15'

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => mockReleases,
      } as Response)

      const result = await statusService.getDockerDetails()

      expect(result.currentVersion).toBe('2025-12-15')
      expect(result.updateAvailable).toBe(false)

      delete process.env.DOCKER_HOMEBRIDGE_VERSION
      vi.mocked(globalThis.fetch).mockRestore()
    })

    it('getDockerDetails should use beta channel when on beta', async () => {
      process.env.DOCKER_HOMEBRIDGE_VERSION = 'beta-2025-12-10'

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => mockReleases,
      } as Response)

      const result = await statusService.getDockerDetails()

      expect(result.currentVersion).toBe('beta-2025-12-10')
      expect(result.latestVersion).toBe('beta-2025-12-20')
      expect(result.updateAvailable).toBe(true)

      delete process.env.DOCKER_HOMEBRIDGE_VERSION
      vi.mocked(globalThis.fetch).mockRestore()
    })

    it('getDockerDetails should handle fetch error gracefully', async () => {
      process.env.DOCKER_HOMEBRIDGE_VERSION = '2025-12-01'

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network error'))

      const result = await statusService.getDockerDetails()

      expect(result.currentVersion).toBe('2025-12-01')
      expect(result.latestVersion).toBeNull()
      expect(result.updateAvailable).toBe(false)

      delete process.env.DOCKER_HOMEBRIDGE_VERSION
      vi.mocked(globalThis.fetch).mockRestore()
    })
  })

  afterAll(async () => {
    // Restore whatever layout the developer had before this run — or remove
    // the file entirely if there was none, so the UI falls back to defaults.
    if (savedDashboardLayout === null) {
      await remove(dashboardLayoutPath)
    } else {
      await writeFile(dashboardLayoutPath, savedDashboardLayout)
    }
    if (savedDashboardProfiles === null) {
      await remove(dashboardProfilesPath)
    } else {
      await writeFile(dashboardProfilesPath, savedDashboardProfiles)
    }

    await app.close()
  })
})
