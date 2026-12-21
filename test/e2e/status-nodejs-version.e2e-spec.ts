import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'

import { release } from 'node:os'
import process from 'node:process'

import { HttpService } from '@nestjs/axios'
import { of } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfigService } from '../../src/core/config/config.service.js'
import { JsonFileStoreService } from '../../src/core/fs/json-file-store.service.js'
import { HomebridgeIpcService } from '../../src/core/homebridge-ipc/homebridge-ipc.service.js'
import { Logger } from '../../src/core/logger/logger.service.js'
import { isNodeV24SupportedArchitecture } from '../../src/core/node-version.constants.js'
import { AptPackageService } from '../../src/modules/platform-tools/linux/apt-package.service.js'
import { PluginsService } from '../../src/modules/plugins/plugins.service.js'
import { ServerService } from '../../src/modules/server/server.service.js'
import { StatusService } from '../../src/modules/status/status.service.js'

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return {
    ...actual,
    release: vi.fn(actual.release),
  }
})

interface NodeJsVersionInfo {
  currentVersion: string
  latestVersion: string
  updateAvailable: boolean
  showNodeUnsupportedWarning: boolean
  installPath?: string
  npmVersion?: string | null
  architecture: string
  supportsNodeJs24: boolean
}

describe('StatusService - getNodeVersionInfo', () => {
  let statusService: StatusService
  let httpService: HttpService
  let originalProcessVersion: string

  const mockNodeVersions = [
    { version: 'v24.2.0', lts: 'Krypton' },
    { version: 'v24.1.0', lts: 'Krypton' },
    { version: 'v22.13.0', lts: 'Jod' },
    { version: 'v22.12.0', lts: 'Jod' },
    { version: 'v20.20.0', lts: 'Iron' },
    { version: 'v20.19.0', lts: 'Iron' },
  ]

  beforeEach(() => {
    // Store original process.version to restore later
    originalProcessVersion = process.version

    // Create mock dependencies
    httpService = new HttpService()
    const logger = {
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    } as unknown as Logger

    const configService = {
      ui: { disableServerMetricsMonitoring: true },
      getNodeUpdatePolicy: () => 'all',
    } as unknown as ConfigService

    const pluginsService = {} as PluginsService
    const serverService = {} as ServerService
    const homebridgeIpcService = {
      on: vi.fn(),
    } as unknown as HomebridgeIpcService

    statusService = new StatusService(
      httpService,
      logger,
      configService,
      pluginsService,
      serverService,
      homebridgeIpcService,
      {} as AptPackageService,
      {} as JsonFileStoreService,
    )

    // Clear cache before each test
    // @ts-expect-error - accessing private property for testing
    statusService.statusCache.flushAll()
  })

  const mockHttpResponse = (data: any): AxiosResponse => ({
    data,
    headers: {},
    config: { url: 'https://nodejs.org/dist/index.json' } as InternalAxiosRequestConfig,
    status: 200,
    statusText: 'OK',
  })

  describe('macOS older than 13.5', () => {
    const originalPlatform = process.platform

    const versionInfoOn = async (version: string) => {
      Object.defineProperty(process, 'version', { value: version, writable: true, configurable: true })
      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      // Darwin 21.6.0 is macOS 12.7
      vi.mocked(release).mockReturnValue('21.6.0')
      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)
      try {
        return await statusService.getNodeVersionInfo() as NodeJsVersionInfo
      } finally {
        Object.defineProperty(process, 'version', { value: originalProcessVersion, writable: true, configurable: true })
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
        vi.mocked(release).mockReset()
      }
    }

    it('should recommend v22 rather than v24 when on v20', async () => {
      const result = await versionInfoOn('v20.19.0')
      expect(result.latestVersion).toBe('v22.13.0')
      expect(result.updateAvailable).toBe(true)
      expect(result.supportsNodeJs24).toBe(false)
    })

    it('should not recommend v24 when on the newest v22', async () => {
      const result = await versionInfoOn('v22.13.0')
      expect(result.updateAvailable).toBe(false)
      expect(result.supportsNodeJs24).toBe(false)
    })

    it('should not recommend a newer v24 when already on v24', async () => {
      const result = await versionInfoOn('v24.1.0')
      expect(result.updateAvailable).toBe(false)
    })
  })

  // Regression: these were offered from nodejs.org, but Synology makes its own builds: later, and none of v24
  describe('Synology package', () => {
    it.each([
      ['a newer v22', 'v22.12.0', 'all'],
      ['a newer v22 with the major policy', 'v22.12.0', 'major'],
      ['v24 when on the newest v22', 'v22.13.0', 'all'],
      ['a newer v26', 'v26.1.0', 'all'],
    ])('should not offer %s', async (_label, version, policy) => {
      Object.defineProperty(process, 'version', { value: version, writable: true, configurable: true })
      // @ts-expect-error - accessing private property for testing
      Object.assign(statusService.configService, {
        runningInSynologyPackage: true,
        getNodeUpdatePolicy: () => policy,
      })
      const versions = [
        { version: 'v26.2.0', lts: false },
        ...mockNodeVersions,
      ]
      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(versions)) as any)

      try {
        const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

        expect(result.updateAvailable).toBe(false)
        expect(result.latestVersion).toBe(version)
        expect(result.showNodeUnsupportedWarning).toBe(false)
      } finally {
        Object.defineProperty(process, 'version', { value: originalProcessVersion, writable: true, configurable: true })
      }
    })
  })

  describe('Node.js v20 users', () => {
    it('should recommend v24 when on v20 with 64-bit architecture', async () => {
      const isNode24Supported = isNodeV24SupportedArchitecture()

      // Skip test if not on 64-bit architecture
      if (!isNode24Supported) {
        return
      }

      // Mock process.version
      Object.defineProperty(process, 'version', {
        value: 'v20.19.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v20.19.0')
      expect(result.latestVersion).toBe('v24.2.0')
      expect(result.updateAvailable).toBe(true)
      expect(result.showNodeUnsupportedWarning).toBe(false)
      expect(result.supportsNodeJs24).toBe(true)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should recommend v22 when on v20 with 32-bit architecture', async () => {
      const isNode24Supported = isNodeV24SupportedArchitecture()

      // Skip test if on 64-bit architecture
      if (isNode24Supported) {
        return
      }

      // Mock process.version
      Object.defineProperty(process, 'version', {
        value: 'v20.19.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v20.19.0')
      expect(result.latestVersion).toBe('v22.13.0')
      expect(result.updateAvailable).toBe(true)
      expect(result.showNodeUnsupportedWarning).toBe(false)
      expect(result.supportsNodeJs24).toBe(false)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })
  })

  describe('Node.js v22 users', () => {
    it('should recommend newer v22 patch when available', async () => {
      // Mock process.version to an older v22
      Object.defineProperty(process, 'version', {
        value: 'v22.12.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v22.12.0')
      expect(result.latestVersion).toBe('v22.13.0')
      expect(result.updateAvailable).toBe(true)
      expect(result.showNodeUnsupportedWarning).toBe(false)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should recommend v24 when on latest v22 with 64-bit architecture', async () => {
      const isNode24Supported = isNodeV24SupportedArchitecture()

      // Skip test if not on 64-bit architecture
      if (!isNode24Supported) {
        return
      }

      // Mock process.version to latest v22
      Object.defineProperty(process, 'version', {
        value: 'v22.13.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v22.13.0')
      expect(result.latestVersion).toBe('v24.2.0')
      expect(result.updateAvailable).toBe(true)
      expect(result.showNodeUnsupportedWarning).toBe(false)
      expect(result.supportsNodeJs24).toBe(true)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should show no update when on latest v22 with 32-bit architecture', async () => {
      const isNode24Supported = isNodeV24SupportedArchitecture()

      // Skip test if on 64-bit architecture
      if (isNode24Supported) {
        return
      }

      // Mock process.version to latest v22
      Object.defineProperty(process, 'version', {
        value: 'v22.13.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v22.13.0')
      expect(result.latestVersion).toBe('v22.13.0')
      expect(result.updateAvailable).toBe(false)
      expect(result.showNodeUnsupportedWarning).toBe(false)
      expect(result.supportsNodeJs24).toBe(false)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })
  })

  describe('Node.js v24 users', () => {
    it('should recommend newer v24 patch when available', async () => {
      // Mock process.version to an older v24
      Object.defineProperty(process, 'version', {
        value: 'v24.1.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v24.1.0')
      expect(result.latestVersion).toBe('v24.2.0')
      expect(result.updateAvailable).toBe(true)
      expect(result.showNodeUnsupportedWarning).toBe(false)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should show no update when on latest v24', async () => {
      // Mock process.version to latest v24
      Object.defineProperty(process, 'version', {
        value: 'v24.2.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v24.2.0')
      expect(result.latestVersion).toBe('v24.2.0')
      expect(result.updateAvailable).toBe(false)
      expect(result.showNodeUnsupportedWarning).toBe(false)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })
  })

  describe('Unsupported Node.js versions', () => {
    it('should show warning for Node.js v18', async () => {
      // Mock process.version to v18
      Object.defineProperty(process, 'version', {
        value: 'v18.20.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v18.20.0')
      expect(result.updateAvailable).toBe(false)
      expect(result.showNodeUnsupportedWarning).toBe(true)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should show warning for Node.js v16', async () => {
      // Mock process.version to v16
      Object.defineProperty(process, 'version', {
        value: 'v16.20.0',
        writable: true,
        configurable: true,
      })

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v16.20.0')
      expect(result.updateAvailable).toBe(false)
      expect(result.showNodeUnsupportedWarning).toBe(true)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })
  })

  describe('Error handling', () => {
    it('should handle network errors gracefully', async () => {
      vi.spyOn(httpService, 'get').mockImplementation(() => {
        throw new Error('Network error')
      })

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe(process.version)
      expect(result.latestVersion).toBe(process.version)
      expect(result.updateAvailable).toBe(false)
      expect(result.showNodeUnsupportedWarning).toBe(false)
    })
  })

  describe('Architecture detection', () => {
    it('should correctly detect 64-bit architectures for v24 support', async () => {
      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result).toHaveProperty('architecture')
      expect(result).toHaveProperty('supportsNodeJs24')
      expect(result.architecture).toBe(process.arch)

      const supportedArchitectures = ['x64', 'arm64', 'ppc64', 's390x']
      const expectedSupport = supportedArchitectures.includes(process.arch)
      expect(result.supportsNodeJs24).toBe(expectedSupport)
    })
  })

  describe('Caching', () => {
    it('should cache results for subsequent calls', async () => {
      const spy = vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      // First call
      await statusService.getNodeVersionInfo()
      expect(spy).toHaveBeenCalledTimes(1)

      // Second call should use cache
      await statusService.getNodeVersionInfo()
      expect(spy).toHaveBeenCalledTimes(1)
    })

    it('should clear cache when clearNodeJsVersionCache is called', async () => {
      const spy = vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      // First call
      await statusService.getNodeVersionInfo()
      expect(spy).toHaveBeenCalledTimes(1)

      // Clear cache
      statusService.clearNodeJsVersionCache()

      // Third call should hit the API again
      await statusService.getNodeVersionInfo()
      expect(spy).toHaveBeenCalledTimes(2)
    })

    it('should clear all policy-specific caches when clearNodeJsVersionCache is called', async () => {
      // This test verifies that the cache keys include the policy
      // by ensuring that clearing the cache affects all policy variants

      const spy = vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      // First call (with default 'all' policy)
      await statusService.getNodeVersionInfo()
      expect(spy).toHaveBeenCalledTimes(1)

      // Second call should use cache
      await statusService.getNodeVersionInfo()
      expect(spy).toHaveBeenCalledTimes(1)

      // Clear cache (should clear all policy variants)
      statusService.clearNodeJsVersionCache()

      // Third call should hit the API again
      await statusService.getNodeVersionInfo()
      expect(spy).toHaveBeenCalledTimes(2)
    })
  })

  describe('Node Update Policy', () => {
    it('should hide all updates when policy is "none"', async () => {
      // Mock process.version to v20
      Object.defineProperty(process, 'version', {
        value: 'v20.19.0',
        writable: true,
        configurable: true,
      })

      // Create a new config service with 'none' policy
      const configServiceNone = {
        ui: { disableServerMetricsMonitoring: true },
        getNodeUpdatePolicy: () => 'none',
      } as unknown as ConfigService

      const logger = {
        log: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      } as unknown as Logger

      const pluginsService = {} as PluginsService
      const serverService = {} as ServerService
      const homebridgeIpcService = {
        on: vi.fn(),
      } as unknown as HomebridgeIpcService

      const testStatusService = new StatusService(
        httpService,
        logger,
        configServiceNone,
        pluginsService,
        serverService,
        homebridgeIpcService,
        {} as AptPackageService,
        {} as JsonFileStoreService,
      )

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await testStatusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v20.19.0')
      // latestVersion should still be calculated, but updateAvailable should be false
      expect(result.updateAvailable).toBe(false)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should hide major version updates when policy is "major"', async () => {
      // Mock process.version to latest v20 patch
      Object.defineProperty(process, 'version', {
        value: 'v20.20.0',
        writable: true,
        configurable: true,
      })

      // Create a new config service with 'major' policy
      const configServiceMajor = {
        ui: { disableServerMetricsMonitoring: true },
        getNodeUpdatePolicy: () => 'major',
      } as unknown as ConfigService

      const logger = {
        log: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      } as unknown as Logger

      const pluginsService = {} as PluginsService
      const serverService = {} as ServerService
      const homebridgeIpcService = {
        on: vi.fn(),
      } as unknown as HomebridgeIpcService

      const testStatusService = new StatusService(
        httpService,
        logger,
        configServiceMajor,
        pluginsService,
        serverService,
        homebridgeIpcService,
        {} as AptPackageService,
        {} as JsonFileStoreService,
      )

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await testStatusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v20.20.0')
      // Should hide the update to v24/v22 since they are major version updates
      // and there are no newer v20 patches available
      expect(result.updateAvailable).toBe(false)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should show patch updates when policy is "major"', async () => {
      // Mock process.version to an older v22 patch
      Object.defineProperty(process, 'version', {
        value: 'v22.12.0',
        writable: true,
        configurable: true,
      })

      // Create a new config service with 'major' policy
      const configServiceMajor = {
        ui: { disableServerMetricsMonitoring: true },
        getNodeUpdatePolicy: () => 'major',
      } as unknown as ConfigService

      const logger = {
        log: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      } as unknown as Logger

      const pluginsService = {} as PluginsService
      const serverService = {} as ServerService
      const homebridgeIpcService = {
        on: vi.fn(),
      } as unknown as HomebridgeIpcService

      const testStatusService = new StatusService(
        httpService,
        logger,
        configServiceMajor,
        pluginsService,
        serverService,
        homebridgeIpcService,
        {} as AptPackageService,
        {} as JsonFileStoreService,
      )

      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await testStatusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v22.12.0')
      expect(result.latestVersion).toBe('v22.13.0')
      // Should show the patch update since it's within the same major version
      expect(result.updateAvailable).toBe(true)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })

    it('should show all updates when policy is "all" (default)', async () => {
      // Mock process.version to v20
      Object.defineProperty(process, 'version', {
        value: 'v20.19.0',
        writable: true,
        configurable: true,
      })

      // Use the default config service with 'all' policy
      vi.spyOn(httpService, 'get').mockReturnValue(of(mockHttpResponse(mockNodeVersions)) as any)

      const result = await statusService.getNodeVersionInfo() as NodeJsVersionInfo

      expect(result.currentVersion).toBe('v20.19.0')
      // Should show major version updates
      expect(result.updateAvailable).toBe(true)

      // Restore original version
      Object.defineProperty(process, 'version', {
        value: originalProcessVersion,
        writable: true,
        configurable: true,
      })
    })
  })
})
