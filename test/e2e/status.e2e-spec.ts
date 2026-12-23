import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { TestingModule } from '@nestjs/testing'
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'

import { resolve } from 'node:path'
import process from 'node:process'

import { HttpService } from '@nestjs/axios'
import { ValidationPipe } from '@nestjs/common'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { copy } from 'fs-extra'
import { of } from 'rxjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthModule } from '../../src/core/auth/auth.module.js'
import { AuthService } from '../../src/core/auth/auth.service.js'
import { HomebridgeIpcService } from '../../src/core/homebridge-ipc/homebridge-ipc.service.js'
import { ChildBridgesService } from '../../src/modules/child-bridges/child-bridges.service.js'
import { PluginsService } from '../../src/modules/plugins/plugins.service.js'
import { StatusModule } from '../../src/modules/status/status.module.js'
import { StatusService } from '../../src/modules/status/status.service.js'

// Near the top of the file (after imports)
const NETWORK_TEST_TIMEOUT
  = process.platform === 'win32' && process.arch === 'arm64'
    ? 60_000
    : 30_000

describe('StatusController (e2e)', () => {
  let app: NestFastifyApplication
  let httpService: HttpService
  let ipcService: HomebridgeIpcService

  let authFilePath: string
  let secretsFilePath: string
  let authorization: string

  beforeAll(async () => {
    process.env.UIX_BASE_PATH = resolve(__dirname, '../../')
    process.env.UIX_STORAGE_PATH = resolve(__dirname, '../', '.homebridge')
    process.env.UIX_CONFIG_PATH = resolve(process.env.UIX_STORAGE_PATH, 'config.json')

    authFilePath = resolve(process.env.UIX_STORAGE_PATH, 'auth.json')
    secretsFilePath = resolve(process.env.UIX_STORAGE_PATH, '.uix-secrets')

    // Setup test config
    await copy(resolve(__dirname, '../mocks', 'config.json'), process.env.UIX_CONFIG_PATH)

    // Setup test auth file
    await copy(resolve(__dirname, '../mocks', 'auth.json'), authFilePath)
    await copy(resolve(__dirname, '../mocks', '.uix-secrets'), secretsFilePath)

    // create httpService instance
    httpService = new HttpService()

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [StatusModule, AuthModule],
    }).overrideProvider(HttpService).useValue(httpService).compile()

    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter())

    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      skipMissingProperties: true,
    }))

    await app.init()
    await app.getHttpAdapter().getInstance().ready()

    ipcService = app.get(HomebridgeIpcService)
  })

  beforeEach(async () => {
    vi.resetAllMocks()

    // Get auth token before each test
    authorization = `bearer ${(await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'admin',
      },
    })).json().access_token}`
  })

  it('GET /status/cpu', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/status/cpu',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveProperty('cpuLoadHistory')
    expect(res.json()).toHaveProperty('cpuTemperature')
    expect(res.json()).toHaveProperty('currentLoad')
  }, NETWORK_TEST_TIMEOUT)

  it('GET /status/ram', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/status/ram',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveProperty('mem')
    expect(res.json()).toHaveProperty('memoryUsageHistory')
  }, NETWORK_TEST_TIMEOUT)

  it('GET /status/network', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/status/network',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveProperty('net')
    expect(res.json()).toHaveProperty('point')
  }, NETWORK_TEST_TIMEOUT)

  it('GET /status/uptime', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/status/uptime',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveProperty('time')
    // time() is async from systeminformation 6: without the await this was an empty object
    expect(typeof res.json().time.uptime).toBe('number')
    expect(res.json()).toHaveProperty('processUptime')
  })

  it('GET /status/homebridge (homebridge down)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/status/homebridge',
      headers: {
        authorization,
      },
    })

    // Default status is down
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'down' })
  })

  it('GET /status/homebridge (homebridge up)', async () => {
    // Set homebridge status to up
    ipcService.emit('serverStatusUpdate', { status: 'up' })

    const res = await app.inject({
      method: 'GET',
      path: '/status/homebridge',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'up' })
  })

  it('GET /status/server-information', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/status/server-information',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveProperty('serviceUser')
    expect(res.json().homebridgeConfigJsonPath).toBe(process.env.UIX_CONFIG_PATH)
    expect(res.json().homebridgeStoragePath).toBe(process.env.UIX_STORAGE_PATH)
  }, 30000)

  it('GET /status/nodejs - basic properties', async () => {
    const data = [
      {
        version: 'v24.11.0',
        lts: 'Krypton',
      },
      {
        version: 'v22.21.1',
        lts: 'Jod',
      },
      {
        version: 'v20.19.5',
        lts: 'Iron',
      },
    ]

    const response: AxiosResponse<any> = {
      data,
      headers: {},
      config: { url: 'https://nodejs.org/dist/index.json' } as InternalAxiosRequestConfig,
      status: 200,
      statusText: 'OK',
    }

    vi.spyOn(httpService, 'get').mockImplementationOnce(() => of(response) as any)

    const res = await app.inject({
      method: 'GET',
      path: '/status/nodejs',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().currentVersion).toEqual(process.version)
    expect(res.json()).toHaveProperty('architecture')
    expect(res.json()).toHaveProperty('supportsNodeJs24')
    expect(res.json().architecture).toBe(process.arch)

    // Test architecture detection logic
    const supportedArchitectures = ['x64', 'arm64', 'ppc64', 's390x']
    const expectedSupport = supportedArchitectures.includes(process.arch)
    expect(res.json().supportsNodeJs24).toBe(expectedSupport)
  })

  it('GET /status/homebridge/child-bridges', async () => {
    const childBridgesService = app.get(ChildBridgesService)
    vi.spyOn(childBridgesService, 'getChildBridges').mockResolvedValue([])

    const res = await app.inject({
      method: 'GET',
      path: '/status/homebridge/child-bridges',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(Array.isArray(res.json())).toBe(true)
  })

  it('GET /status/server-information leaves out the host details for a non-admin', async () => {
    await app.get(AuthService).addUser({
      name: 'Guest',
      username: 'info-guest',
      password: 'info-guest',
      admin: false,
    } as any)
    const guestToken = (await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'info-guest', password: 'info-guest' },
    })).json().access_token

    const info = (await app.inject({
      method: 'GET',
      path: '/status/server-information',
      headers: { authorization: `bearer ${guestToken}` },
    })).json()

    for (const key of [
      'serviceUser',
      'homebridgeConfigJsonPath',
      'homebridgeStoragePath',
      'homebridgeCustomPluginPath',
      'homebridgePluginPath',
    ]) {
      expect(info).not.toHaveProperty(key)
    }
    expect(info.network).toEqual({})
    expect(info.nodeVersion).toBe(process.version)
    expect(Object.keys(info.os).sort()).toEqual([
      'arch',
      'codename',
      'distro',
      'platform',
      'release',
    ])
  }, 30000)

  it('GET /status/homebridge/child-bridges only includes the pairing fields for an admin', async () => {
    const bridge = { username: '0E:AA:BB:CC:DD:EE', name: 'Test Bridge', status: 'ok' }
    const pairing = {
      pin: '123-45-678',
      setupUri: 'X-HM://TEST',
      matterPin: '1234-567-8901',
      matterSetupUri: 'MT:TEST',
    }
    vi.spyOn(app.get(ChildBridgesService), 'getChildBridges').mockResolvedValue([
      {
        ...bridge,
        ...pairing,
      },
    ] as any)
    await app.get(AuthService).addUser({
      name: 'Guest',
      username: 'status-guest',
      password: 'status-guest',
      admin: false,
    } as any)
    const guestToken = (await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'status-guest', password: 'status-guest' },
    })).json().access_token

    const get = async (auth: string) => (await app.inject({
      method: 'GET',
      path: '/status/homebridge/child-bridges',
      headers: { authorization: auth },
    })).json()

    expect(await get(authorization)).toEqual([
      {
        ...bridge,
        ...pairing,
      },
    ])
    expect(await get(`bearer ${guestToken}`)).toEqual([bridge])
  })

  it('GET /status/homebridge-version', async () => {
    const pluginsService = app.get(PluginsService)
    vi.spyOn(pluginsService, 'getHomebridgePackage').mockResolvedValue({
      name: 'homebridge',
      installedVersion: '1.7.0',
      latestVersion: '1.8.0',
      updateAvailable: true,
    } as any)

    const res = await app.inject({
      method: 'GET',
      path: '/status/homebridge-version',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().name).toBe('homebridge')
    expect(res.json().installedVersion).toBe('1.7.0')
  })

  it('GET /status/rpi/throttled (not on Raspberry Pi)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/status/rpi/throttled',
      headers: {
        authorization,
      },
    })

    // Should return 400 since we're not on a Raspberry Pi
    expect(res.statusCode).toBe(400)
  })

  it('GET /status/nodejs - handles network error gracefully', async () => {
    // Clear the node version cache so the mock is actually hit
    const statusService = app.get(StatusService)
    statusService.clearNodeJsVersionCache()

    vi.spyOn(httpService, 'get').mockImplementationOnce(() => {
      throw new Error('Network error')
    })

    const res = await app.inject({
      method: 'GET',
      path: '/status/nodejs',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().currentVersion).toBe(process.version)
    expect(res.json().updateAvailable).toBe(false)
  })

  afterAll(async () => {
    await app.close()
  })
})
