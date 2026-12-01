import type { TestingModule } from '@nestjs/testing'

import { resolve } from 'node:path'
import process from 'node:process'

import { Test } from '@nestjs/testing'
import { copy } from 'fs-extra'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { PluginsModule } from '../../src/modules/plugins/plugins.module.js'
import { PluginsService } from '../../src/modules/plugins/plugins.service.js'

/**
 * Updating the UI to a new version arms a delayed restart: the UI sends itself
 * SIGTERM so the service manager starts it again on the new code.
 *
 * It must be SIGTERM, not `process.exit`. Under hb-service the UI runs inside
 * the hb-service process, and only its SIGTERM handler stops Homebridge and its
 * child bridges first. A plain exit left them running: on the apt package
 * (KillMode=process) systemd started a second Homebridge next to the old one,
 * and every child bridge of the new one failed with EADDRINUSE.
 *
 * The fuse must also not outlive the module that lit it. As a bare `setTimeout`
 * it did: an e2e test hitting `POST /plugins/update/homebridge-config-ui-x`
 * finished, and five seconds later the timer killed the whole vitest worker
 * with "process.exit unexpectedly called with 0" - long after the test that
 * caused it had passed. It only bit when the worker happened to still be
 * running at that point, so it stayed dormant until an unrelated test file
 * shifted the timing, then failed on every platform at once.
 */
describe('PluginsService UI self-restart timer', () => {
  let app: TestingModule
  let pluginsService: PluginsService
  let exitSpy: ReturnType<typeof vi.spyOn>
  let killSpy: ReturnType<typeof vi.spyOn>

  beforeAll(async () => {
    process.env.UIX_BASE_PATH = resolve(__dirname, '../../')
    process.env.UIX_STORAGE_PATH = resolve(__dirname, '../', '.homebridge')
    process.env.UIX_CONFIG_PATH = resolve(process.env.UIX_STORAGE_PATH, 'config.json')

    await copy(resolve(__dirname, '../mocks', 'config.json'), process.env.UIX_CONFIG_PATH)

    app = await Test.createTestingModule({
      imports: [PluginsModule],
    }).compile()
    pluginsService = app.get(PluginsService)
  })

  beforeEach(() => {
    vi.useFakeTimers()
    // Never let a real exit or SIGTERM to the test runner through, even if the
    // guard under test regresses.
    exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true)
  })

  afterEach(() => {
    pluginsService.onModuleDestroy()
    vi.useRealTimers()
    exitSpy.mockRestore()
    killSpy.mockRestore()
  })

  afterAll(async () => {
    await app.close()
  })

  it('sends itself SIGTERM once the delay elapses, so hb-service stops homebridge first', async () => {
    pluginsService.scheduleUiRestart()

    await vi.advanceTimersByTimeAsync(4999)
    expect(killSpy).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(killSpy).toHaveBeenCalledExactlyOnceWith(process.pid, 'SIGTERM')
    // A plain exit skips hb-service's SIGTERM handler and orphans homebridge
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('waits for a running package operation before sending SIGTERM', async () => {
    let finishNpm!: () => void
    const npm = new Promise<void>((resolve) => {
      finishNpm = resolve
    })
    const operation = (pluginsService as any).queuePackageOperation(() => npm)

    pluginsService.scheduleUiRestart()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(killSpy).not.toHaveBeenCalled()

    finishNpm()
    await operation
    await vi.advanceTimersByTimeAsync(0)
    expect(killSpy).toHaveBeenCalledExactlyOnceWith(process.pid, 'SIGTERM')
  })

  it('does not restart if the module is destroyed before the delay elapses', async () => {
    pluginsService.scheduleUiRestart()

    pluginsService.onModuleDestroy()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(killSpy).not.toHaveBeenCalled()
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('does not restart if the module is destroyed while waiting for npm', async () => {
    let finishNpm!: () => void
    const operation = (pluginsService as any).queuePackageOperation(() => new Promise<void>((resolve) => {
      finishNpm = resolve
    }))

    pluginsService.scheduleUiRestart()
    await vi.advanceTimersByTimeAsync(5000)
    pluginsService.onModuleDestroy()

    finishNpm()
    await operation
    await vi.advanceTimersByTimeAsync(0)
    expect(killSpy).not.toHaveBeenCalled()
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('does not hold the process open on its own', () => {
    pluginsService.scheduleUiRestart()

    const timer = (pluginsService as any).uiRestartTimer

    expect(timer.hasRef()).toBe(false)
  })
})
