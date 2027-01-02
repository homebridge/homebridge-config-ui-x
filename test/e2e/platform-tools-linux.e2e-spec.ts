import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { TestingModule } from '@nestjs/testing'
import type { Mock } from 'vitest'

import { resolve } from 'node:path'
import process from 'node:process'

import { ValidationPipe } from '@nestjs/common'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { copy } from 'fs-extra'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthModule } from '../../src/core/auth/auth.module.js'
import { ConfigService } from '../../src/core/config/config.service.js'
import { AptPackageService } from '../../src/modules/platform-tools/linux/apt-package.service.js'
import { LinuxModule } from '../../src/modules/platform-tools/linux/linux.module.js'
import { LinuxService } from '../../src/modules/platform-tools/linux/linux.service.js'
import { SystemUpdatesService } from '../../src/modules/platform-tools/linux/system-updates.service.js'

// Several tests below restore the real LinuxService implementation and call it
// with the default `sudo -n shutdown -r now` / `-h now` commands. On a
// CI runner with passwordless sudo those commands actually execute, halting the
// runner mid-suite (exit 143, "runner has received a shutdown signal"). Stub the
// process-spawning primitives so the command-building + return-shape logic still
// runs and is asserted, but nothing is ever shelled out.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    spawn: vi.fn(() => ({
      on: vi.fn(),
    })),
  }
})

describe('PlatformToolsLinux (e2e)', () => {
  let app: NestFastifyApplication

  let authFilePath: string
  let secretsFilePath: string
  let authorization: string
  let restartHostFn: Mock
  let shutdownHostFn: Mock
  let linuxService: LinuxService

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

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [LinuxModule, AuthModule],
    }).compile()

    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter())

    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      skipMissingProperties: true,
    }))

    await app.init()
    await app.getHttpAdapter().getInstance().ready()

    linuxService = app.get(LinuxService)
  })

  beforeEach(async () => {
    // Setup mock functions
    restartHostFn = vi.fn()
    shutdownHostFn = vi.fn()
    linuxService.restartHost = restartHostFn as any
    linuxService.shutdownHost = shutdownHostFn as any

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

  it('GET /platform-tools/linux/restart-host', async () => {
    const res = await app.inject({
      method: 'PUT',
      path: '/platform-tools/linux/restart-host',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(restartHostFn).toHaveBeenCalled()
  })

  it('GET /platform-tools/linux/shutdown-host', async () => {
    const res = await app.inject({
      method: 'PUT',
      path: '/platform-tools/linux/shutdown-host',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(shutdownHostFn).toHaveBeenCalled()
  })

  it('PUT /platform-tools/linux/update-apt-package', async () => {
    const startUpdate = vi.spyOn(app.get(AptPackageService), 'startUpdate').mockResolvedValue({ ok: true, previousStartedAt: null })
    const res = await app.inject({
      method: 'PUT',
      path: '/platform-tools/linux/update-apt-package',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, previousStartedAt: null })
    expect(startUpdate).toHaveBeenCalled()
  })

  it('GET /platform-tools/linux/update-apt-package', async () => {
    vi.spyOn(app.get(AptPackageService), 'getUpdateResult').mockResolvedValue({ state: 'success' } as any)
    const res = await app.inject({
      method: 'GET',
      path: '/platform-tools/linux/update-apt-package',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: 'success' })
  })

  it('GET /platform-tools/linux/apt-package', async () => {
    vi.spyOn(app.get(AptPackageService), 'getDetails').mockResolvedValue({ channel: 'beta' } as any)
    const path = '/platform-tools/linux/apt-package'
    const res = await app.inject({
      method: 'GET',
      path,
      headers: { authorization },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ channel: 'beta' })
    expect((await app.inject({ method: 'GET', path })).statusCode).toBe(401)
  })

  it.each([
    ['GET', 'system-updates', 'getUpdates'],
    ['PUT', 'check-system-updates', 'startCheck'],
  ] as const)('%s /platform-tools/linux/%s', async (method, name, call) => {
    vi.spyOn(app.get(SystemUpdatesService), call).mockResolvedValue({ updates: [] } as any)
    const path = `/platform-tools/linux/${name}`
    const res = await app.inject({
      method,
      path,
      headers: { authorization },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ updates: [] })
    expect((await app.inject({ method, path })).statusCode).toBe(401)
  })

  describe('PUT /platform-tools/linux/apt-package-channel', () => {
    const setChannelRequest = (payload: Record<string, unknown>, headers: Record<string, string> = { authorization }) => app.inject({
      method: 'PUT',
      path: '/platform-tools/linux/apt-package-channel',
      headers,
      payload,
    })

    it.each(['stable', 'beta', 'alpha'])('sets %s', async (channel) => {
      const setChannel = vi.spyOn(app.get(AptPackageService), 'setChannel').mockResolvedValue({ channel } as any)
      const res = await setChannelRequest({ channel })

      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ channel })
      expect(setChannel).toHaveBeenLastCalledWith(channel)
    })

    // The word ends up in the name of a job that runs as root
    it.each([
      [
        { channel: 'legacy' },
      ],
      [
        { channel: 'stable.service --force' },
      ],
      [
        { channel: '../beta' },
      ],
      [
        {
          channel: ['beta'],
        },
      ],
      [
        { channel: null },
      ],
      [{}],
    ])('refuses %j', async (payload) => {
      const setChannel = vi.spyOn(app.get(AptPackageService), 'setChannel').mockClear()
      const res = await setChannelRequest(payload)

      expect(res.statusCode).toBe(400)
      expect(setChannel).not.toHaveBeenCalled()
    })

    it('needs a login', async () => {
      expect((await setChannelRequest({ channel: 'beta' }, {})).statusCode).toBe(401)
    })
  })

  it.each(['GET', 'PUT'] as const)('%s /platform-tools/linux/update-apt-package needs a login', async (method) => {
    const res = await app.inject({ method, path: '/platform-tools/linux/update-apt-package' })

    expect(res.statusCode).toBe(401)
  })

  it('restartHost returns correct shape with default command', () => {
    // Restore the real implementation
    linuxService.restartHost = LinuxService.prototype.restartHost.bind(linuxService)

    const result = linuxService.restartHost()

    expect(result).toEqual({
      ok: true,
      command: ['sudo -n shutdown -r now'],
    })
  })

  it('shutdownHost returns correct shape with default command', () => {
    // Restore the real implementation
    linuxService.shutdownHost = LinuxService.prototype.shutdownHost.bind(linuxService)

    const result = linuxService.shutdownHost()

    expect(result).toEqual({
      ok: true,
      command: ['sudo -n shutdown -h now'],
    })
  })

  it('restartHost uses custom command from config', () => {
    linuxService.restartHost = LinuxService.prototype.restartHost.bind(linuxService)

    const configService = app.get(ConfigService)
    configService.ui.linux = { restart: 'custom-restart-cmd' }

    const result = linuxService.restartHost()

    expect(result).toEqual({
      ok: true,
      command: ['custom-restart-cmd'],
    })

    // Cleanup
    delete configService.ui.linux
  })

  it('shutdownHost uses custom command from config', () => {
    linuxService.shutdownHost = LinuxService.prototype.shutdownHost.bind(linuxService)

    const configService = app.get(ConfigService)
    configService.ui.linux = { shutdown: 'custom-shutdown-cmd' }

    const result = linuxService.shutdownHost()

    expect(result).toEqual({
      ok: true,
      command: ['custom-shutdown-cmd'],
    })

    // Cleanup
    delete configService.ui.linux
  })

  afterAll(async () => {
    await app.close()
  })
})
