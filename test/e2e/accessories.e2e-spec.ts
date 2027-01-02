import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { TestingModule } from '@nestjs/testing'
import type { MockInstance } from 'vitest'

import type { HomebridgeConfig } from '../../src/core/config/config.interfaces.js'

import { Buffer } from 'node:buffer'
import os from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'

import { ValidationPipe } from '@nestjs/common'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { WsException } from '@nestjs/websockets'
import { copy, pathExists, remove, writeJson } from 'fs-extra'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthModule } from '../../src/core/auth/auth.module.js'
import { ConfigService } from '../../src/core/config/config.service.js'
import { HomebridgeIpcService } from '../../src/core/homebridge-ipc/homebridge-ipc.service.js'
import { AccessoriesGateway } from '../../src/modules/accessories/accessories.gateway.js'
import { AccessoriesModule } from '../../src/modules/accessories/accessories.module.js'
import { AccessoriesService } from '../../src/modules/accessories/accessories.service.js'

describe('AccessoriesController (e2e)', () => {
  let app: NestFastifyApplication

  let configService: ConfigService
  let accessoriesService: AccessoriesService

  let authFilePath: string
  let secretsFilePath: string
  let authorization: string

  const refreshCharacteristics = vi.fn()
  const getCharacteristic = vi.fn()
  const setValue = vi.fn()

  const booleanCharacteristic = {
    setValue,
    type: 'On',
    value: true,
    format: 'bool',
    canWrite: true,
  }

  const intCharacteristic = {
    setValue,
    type: 'Active',
    value: 1,
    format: 'uint8',
    maxValue: 1,
    minValue: 0,
    canWrite: true,
  }

  const floatCharacteristic = {
    setValue,
    type: 'TargetTemperature',
    value: 1,
    format: 'float',
    maxValue: 100,
    minValue: 18,
    canWrite: true,
  }

  const mockedServices = [
    {
      refreshCharacteristics,
      getCharacteristic,
      serviceCharacteristics: [
        booleanCharacteristic,
        intCharacteristic,
        floatCharacteristic,
      ],
      uniqueId: 'c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
    },
  ]

  let hapClientMock: MockInstance
  let idleLoad: MockInstance<typeof os.loadavg>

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

    // Clear any accessory layout left behind by a previous run. The layout is
    // written by the save test later in this file, so without this the
    // "user not in layout" test sees the saved layout and fails on every run
    // after the first. CI never caught it because CI always starts clean.
    await remove(resolve(process.env.UIX_STORAGE_PATH, 'accessories', 'uiAccessoriesLayout.json'))

    // Enable insecure mode for this test suite.
    configService = new ConfigService()
    configService.homebridgeInsecureMode = true

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AccessoriesModule, AuthModule],
    }).overrideProvider(ConfigService).useValue(configService).compile()

    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter())

    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      skipMissingProperties: true,
    }))

    await app.init()
    await app.getHttpAdapter().getInstance().ready()

    accessoriesService = app.get(AccessoriesService)
  })

  beforeEach(async () => {
    vi.resetAllMocks()

    // The camera busy check reads the real load average, which is high on a shared CI runner. Every test
    // starts on an idle machine; one that tests the busy path sets its own load
    idleLoad = vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0])

    // Enable insecure mode
    configService.homebridgeInsecureMode = true

    // Setup mocks
    hapClientMock = vi.spyOn(accessoriesService.hapClient, 'getAllServices')
      .mockResolvedValue(mockedServices as any)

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

  it('GET /accessories (insecure mode enabled)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/accessories',
      headers: {
        authorization,
      },
    })

    expect(hapClientMock).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveLength(1)
  })

  it('GET /accessories (insecure mode disabled)', async () => {
    configService.homebridgeInsecureMode = false

    const res = await app.inject({
      method: 'GET',
      path: '/accessories',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(400)
  })

  it('GET /accessories/layout', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/accessories/layout',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
  })

  it('GET /accessories/:uniqueId (valid unique id)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(refreshCharacteristics).toHaveBeenCalledTimes(1)
  })

  // hap-client 5.4.1 builds each service's uniqueId differently, so a script that saved an id from an
  // older version must still reach the service through its legacyUniqueId (#3125)
  const LEGACY_ID = 'a1'.repeat(32)
  const withLegacy = (...legacyIds: string[]) => legacyIds.map((legacyUniqueId, i) => ({
    ...mockedServices[0],
    uniqueId: `${'b2'.repeat(31)}${i}${i}`,
    legacyUniqueId,
  }))

  it('GET /accessories/:uniqueId accepts an id saved before hap-client 5.4.1 (#3125)', async () => {
    hapClientMock.mockResolvedValue(withLegacy(LEGACY_ID) as any)
    const res = await app.inject({
      method: 'GET',
      path: `/accessories/${LEGACY_ID}`,
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().uniqueId).toBe(`${'b2'.repeat(31)}00`)
  })

  it('PUT /accessories/:uniqueId accepts an id saved before hap-client 5.4.1 (#3125)', async () => {
    hapClientMock.mockResolvedValue(withLegacy(LEGACY_ID) as any)
    getCharacteristic.mockReturnValueOnce(booleanCharacteristic)
    const res = await app.inject({
      method: 'PUT',
      path: `/accessories/${LEGACY_ID}`,
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'On',
        value: 'true',
      },
    })

    expect(res.statusCode).toBe(200)
    expect(setValue).toHaveBeenCalledWith(true)
  })

  it('GET /accessories/:uniqueId refuses an old id that two services shared (#3125)', async () => {
    hapClientMock.mockResolvedValue(withLegacy(LEGACY_ID, LEGACY_ID) as any)
    const res = await app.inject({
      method: 'GET',
      path: `/accessories/${LEGACY_ID}`,
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(400)
  })

  it('GET /accessories/:uniqueId (invalid unique id)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/accessories/xxxx',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(400)
  })

  // Since hap-client 5.4.0 a refresh throws when a characteristic answers with
  // a HAP error status, such as a device that is switched off. It has applied
  // every value that did answer by then, so the accessory is still worth
  // returning - an error here would hide the whole accessory over one part
  function notResponding() {
    return Object.assign(new Error('Characteristic 1.10 returned HAP status -70402'), { name: 'HapCharacteristicError' })
  }

  it('GET /accessories/:uniqueId still returns an accessory with a part that does not respond', async () => {
    refreshCharacteristics.mockRejectedValueOnce(notResponding())

    const res = await app.inject({
      method: 'GET',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().uniqueId).toBe('c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c')
  })

  it('GET /accessories/:uniqueId still reports a refresh that failed outright', async () => {
    refreshCharacteristics.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))

    const res = await app.inject({
      method: 'GET',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(400)
  })

  it('PUT /accessories/:uniqueId reports success when only the read-back finds a part not responding', async () => {
    getCharacteristic.mockReturnValueOnce(booleanCharacteristic)
    refreshCharacteristics.mockRejectedValueOnce(notResponding())

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'On',
        value: 'true',
      },
    })

    // The change was made, so a 400 would make the caller retry it
    expect(setValue).toHaveBeenCalledWith(true)
    expect(res.statusCode).toBe(200)
  })

  it('logs a part that does not respond at debug when the accessories page refreshes', async () => {
    const logger = (accessoriesService as any).logger
    const debug = vi.spyOn(logger, 'debug').mockImplementation(() => {})
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {})

    ;(accessoriesService as any).refreshCharacteristics([
      {
        uniqueId: 'off',
        refreshCharacteristics: vi.fn().mockRejectedValue(notResponding()),
      },
      {
        uniqueId: 'gone',
        refreshCharacteristics: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')),
      },
    ])
    await vi.waitFor(() => expect(error).toHaveBeenCalled())

    // A device that is off is normal and this runs on every page load; a
    // request that failed outright is still an error
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('off'))
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith(expect.stringContaining('gone'))
  })

  it('PUT /accessories/:uniqueId (boolean - valid)', async () => {
    getCharacteristic.mockReturnValueOnce(booleanCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'On',
        value: 'true',
      },
    })

    expect(getCharacteristic).toHaveBeenCalled()
    expect(setValue).toHaveBeenCalledWith(true)
    expect(res.statusCode).toBe(200)
  })

  it('PUT /accessories/:uniqueId (boolean - invalid)', async () => {
    getCharacteristic.mockReturnValueOnce(booleanCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'On',
        value: 'not a boolean',
      },
    })

    expect(getCharacteristic).toHaveBeenCalled()
    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
  })

  it('PUT /accessories/:uniqueId (int - valid)', async () => {
    getCharacteristic.mockReturnValueOnce(intCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'Active',
        value: 1,
      },
    })

    expect(getCharacteristic).toHaveBeenCalled()
    expect(setValue).toHaveBeenCalledWith(1)
    expect(res.statusCode).toBe(200)
  })

  it('PUT /accessories/:uniqueId (int - out of range)', async () => {
    getCharacteristic.mockReturnValueOnce(intCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'Active',
        value: 22,
      },
    })

    expect(getCharacteristic).toHaveBeenCalled()
    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
  })

  it('PUT /accessories/:uniqueId (int - not a number)', async () => {
    // Regression: NaN passed both range checks (every comparison against NaN
    // is false), so a non-numeric value was sent on to Homebridge.
    getCharacteristic.mockReturnValueOnce(intCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'Active',
        value: 'not-a-number',
      },
    })

    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
  })

  it('PUT /accessories/:uniqueId (float - not a number)', async () => {
    getCharacteristic.mockReturnValueOnce(floatCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'TargetTemperature',
        value: 'not-a-number',
      },
    })

    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
  })

  it('PUT /accessories/:uniqueId (float - valid)', async () => {
    getCharacteristic.mockReturnValueOnce(floatCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'TargetTemperature',
        value: '22.5',
      },
    })

    expect(getCharacteristic).toHaveBeenCalled()
    expect(setValue).toHaveBeenCalledWith(22.5)
    expect(res.statusCode).toBe(200)
  })

  it('PUT /accessories/:uniqueId (float - out of range)', async () => {
    getCharacteristic.mockReturnValueOnce(floatCharacteristic)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'TargetTemperature',
        value: '12.6',
      },
    })

    expect(getCharacteristic).toHaveBeenCalled()
    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
  })

  it('PUT /accessories/:uniqueId (invalid characteristic type)', async () => {
    getCharacteristic.mockReturnValueOnce(null)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'NotReal',
        value: '12.6',
      },
    })

    expect(getCharacteristic).toHaveBeenCalledWith('NotReal')
    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
  })

  it('PUT /accessories/:uniqueId (missing characteristic type)', async () => {
    getCharacteristic.mockReturnValueOnce(null)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        value: '12.6',
      },
    })

    expect(getCharacteristic).not.toHaveBeenCalled()
    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('characteristicType should not be null or undefined')
  })

  it('PUT /accessories/:uniqueId (missing value)', async () => {
    getCharacteristic.mockReturnValueOnce(null)

    const res = await app.inject({
      method: 'PUT',
      path: '/accessories/c8964091efa500870e34996208e670cf7dc362d244e0410220752459a5e78d1c',
      headers: {
        authorization,
      },
      payload: {
        characteristicType: 'TargetTemperature',
      },
    })

    expect(getCharacteristic).not.toHaveBeenCalled()
    expect(setValue).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('value should not be null or undefined')
  })

  it('GET /accessories/layout (returns default room when user not in layout)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/accessories/layout',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    const layout = res.json()
    expect(Array.isArray(layout)).toBe(true)
    expect(layout).toHaveLength(1)
    expect(layout[0].name).toBe('Default Room')
    expect(layout[0].isDefault).toBe(true)
  })

  it('service.saveAccessoryLayout should save and return layout', async () => {
    const layout = {
      rooms: [
        {
          name: 'Living Room',
          services: ['abc'],
        },
      ],
    }

    const result = await accessoriesService.saveAccessoryLayout('admin', layout as any)
    expect(result).toEqual(layout)

    // Now getAccessoryLayout should return the saved layout
    const loaded = await accessoriesService.getAccessoryLayout('admin')
    expect(loaded).toEqual(layout)
  })

  describe('a single matter accessory', () => {
    const lamp = {
      uuid: 'abc',
      displayName: 'Lamp',
      deviceType: 'OnOffLight',
      clusters: {},
      bridge: { name: 'Main', username: '0E:00:00:00:00:01' },
    }

    function answerWith(withCorrelationId: boolean) {
      const ipc = app.get(HomebridgeIpcService)
      return vi.spyOn(ipc, 'sendMessage').mockImplementation((type: string, data: any) => {
        if (type === 'getMatterAccessoryInfo') {
          // What homebridge sends back (v2.5.1 adds the correlation id)
          setImmediate(() => ipc.emit('matterEvent', {
            type: 'accessoryInfoData',
            ...(withCorrelationId
              ? { correlationId: data.correlationId }
              : {}),
            data: { ...lamp, uuid: data.uuid },
          }))
        }
      })
    }

    it('is found from the accessoryInfoData reply', async () => {
      const spy = answerWith(true)
      try {
        const result = await accessoriesService.getAccessory('matter:abc')
        expect(result.serviceName).toBe('Lamp')
        expect(spy.mock.calls.filter(([type]) => type === 'getMatterAccessoryInfo')).toHaveLength(1)
      } finally {
        spy.mockRestore()
      }
    }, 5000)

    it('is found from the reply of an older homebridge that sends no correlation id', async () => {
      const spy = answerWith(false)
      try {
        const result = await accessoriesService.getAccessory('matter:abc')
        expect(result.serviceName).toBe('Lamp')
      } finally {
        spy.mockRestore()
      }
    }, 5000)

    it('matches the list when its bridge is in instanceBlacklist', async () => {
      const spy = answerWith(true)
      const savedControl = configService.ui.accessoryControl
      configService.ui.accessoryControl = {
        ...savedControl,
        instanceBlacklist: ['0e:00:00:00:00:01'],
      }
      try {
        await expect(accessoriesService.getAccessory('matter:abc')).rejects.toThrow('not found')
      } finally {
        configService.ui.accessoryControl = savedControl
        spy.mockRestore()
      }
    }, 5000)

    it('needs accessory control to be enabled', async () => {
      const spy = answerWith(true)
      configService.homebridgeInsecureMode = false
      try {
        await expect(accessoriesService.getAccessory('matter:abc')).rejects.toThrow('insecure mode')
        expect(spy.mock.calls.filter(([type]) => type === 'getMatterAccessoryInfo')).toHaveLength(0)
      } finally {
        configService.homebridgeInsecureMode = true
        spy.mockRestore()
      }
    }, 5000)
  })

  describe('the name of a matter part', () => {
    /** The names shown for the parts of one accessory, from what homebridge sends for it */
    async function shownNames(accessoryName: string | undefined, ...partNames: (string | undefined)[]) {
      const ipc = app.get(HomebridgeIpcService)
      const spy = vi.spyOn(ipc, 'sendMessage').mockImplementation((type: string, data: any) => {
        if (type === 'getMatterAccessoryInfo') {
          setImmediate(() => ipc.emit('matterEvent', {
            type: 'accessoryInfoData',
            correlationId: data.correlationId,
            data: {
              uuid: data.uuid,
              displayName: accessoryName,
              deviceType: 'BridgedNode',
              clusters: {},
              bridge: { name: 'Main', username: '0E:00:00:00:00:01' },
              parts: partNames.map((displayName, index) => ({
                id: `part-${index}`,
                displayName,
                deviceType: 'OnOffLight',
                clusters: {},
              })),
            },
          }))
        }
      })
      try {
        const names: string[] = []
        for (const index of partNames.keys()) {
          names.push((await accessoriesService.getAccessory(`matter:abc:part-${index}`)).serviceName)
        }
        return names
      } finally {
        spy.mockRestore()
      }
    }

    it.each([
      // The part already says the name of the accessory (#3260)
      ['Bathroom', 'Bathroom', 'Bathroom'],
      ['Bathroom', 'Bathroom Fan', 'Bathroom Fan'],
      ['bathroom', ' Bathroom: Fan ', 'Bathroom: Fan'],
      // It does not, or only as the start of a longer word
      ['Bathroom', 'Fan', 'Bathroom - Fan'],
      ['TV', 'TVOC', 'TV - TVOC'],
      // One of the two has no name
      ['Bathroom', undefined, 'Bathroom - part-0'],
      [undefined, 'Fan', 'Fan'],
    ])('shows accessory %j with part %j as %j', async (accessoryName, partName, shown) => {
      expect(await shownNames(accessoryName, partName)).toEqual([shown])
    }, 5000)

    it('keeps the long name when the short one is what another part is shown as', async () => {
      expect(await shownNames('Bathroom', 'Bathroom - Fan', 'Fan')).toEqual(['Bathroom - Bathroom - Fan', 'Bathroom - Fan'])
    }, 5000)
  })

  describe('a matter control', () => {
    it('on one part of a composed device changes that part, not the main accessory', async () => {
      // Regression: the accessory was found by uuid, which the parts share, so the main tile was changed
      const ipc = app.get(HomebridgeIpcService)
      const spy = vi.spyOn(ipc, 'sendMessage').mockImplementation((type: string, data: any) => {
        if (type === 'matterAccessoryControl') {
          setImmediate(() => ipc.emit('matterEvent', {
            type: 'accessoryControlResponse',
            correlationId: data.correlationId,
            data: { success: true },
          }))
        }
      })
      const bridge = { name: 'Main', username: '0E:00:00:00:00:01' }
      const main = {
        uniqueId: 'matter:strip',
        uuid: 'strip',
        clusters: {
          onOff: { onOff: false },
        },
        bridge,
      }
      const part = {
        uniqueId: 'matter:strip:outlet-2',
        uuid: 'strip',
        partId: 'outlet-2',
        clusters: {
          onOff: { onOff: false },
        },
        bridge,
      }
      const saved = (accessoriesService as any).matterAccessories
      ;(accessoriesService as any).matterAccessories = [main, part]
      const client = {
        emit: vi.fn(),
      } as any
      try {
        await (accessoriesService as any).handleMatterControl(client, {
          uniqueId: 'matter:strip:outlet-2',
          cluster: 'onOff',
          attributes: { onOff: true },
        })

        expect(part.clusters.onOff.onOff).toBe(true)
        expect(main.clusters.onOff.onOff).toBe(false)
        expect(spy).toHaveBeenCalledWith('matterAccessoryControl', expect.objectContaining({ uuid: 'strip', partId: 'outlet-2' }))
      } finally {
        ;(accessoriesService as any).matterAccessories = saved
        spy.mockRestore()
      }
    })

    it('is sent once, not again when the reply is slow', async () => {
      // Regression: the control went through the retrying wait, so a reply later than 10 seconds sent the
      // same command a second time
      const ipc = app.get(HomebridgeIpcService)
      const spy = vi.spyOn(ipc, 'sendMessage').mockImplementation(() => undefined)
      const client = {
        emit: vi.fn(),
      } as any
      const saved = (accessoriesService as any).matterAccessories
      ;(accessoriesService as any).matterAccessories = [
        {
          uniqueId: 'matter:abc',
          uuid: 'abc',
          clusters: {},
          bridge: { name: 'Main', username: '0E:00:00:00:00:01' },
        },
      ]
      vi.useFakeTimers()
      try {
        const done = (accessoriesService as any).handleMatterControl(client, {
          uniqueId: 'matter:abc',
          cluster: 'onOff',
          attributes: { onOff: true },
        })
        await vi.advanceTimersByTimeAsync(25000)
        await done

        expect(spy.mock.calls.filter(([type]) => type === 'matterAccessoryControl')).toHaveLength(1)
        expect(client.emit).toHaveBeenCalledWith('accessory-control-failure', 'The Homebridge service did not respond')
      } finally {
        vi.useRealTimers()
        ;(accessoriesService as any).matterAccessories = saved
        spy.mockRestore()
      }
    })

    it('is only sent for an accessory in the list', async () => {
      const ipc = app.get(HomebridgeIpcService)
      const spy = vi.spyOn(ipc, 'sendMessage').mockImplementation(() => undefined)
      const client = {
        emit: vi.fn(),
      } as any
      const saved = (accessoriesService as any).matterAccessories
      ;(accessoriesService as any).matterAccessories = []
      try {
        await (accessoriesService as any).handleMatterControl(client, {
          uniqueId: 'matter:unknown',
          cluster: 'onOff',
          attributes: { onOff: true },
        })

        expect(spy.mock.calls.filter(([type]) => type === 'matterAccessoryControl')).toHaveLength(0)
        expect(client.emit).toHaveBeenCalledWith('accessory-control-failure', 'Accessory not found')
      } finally {
        ;(accessoriesService as any).matterAccessories = saved
        spy.mockRestore()
      }
    })

    it('is not sent when the accessory\'s bridge is in instanceBlacklist', async () => {
      const ipc = app.get(HomebridgeIpcService)
      const spy = vi.spyOn(ipc, 'sendMessage').mockImplementation(() => undefined)
      const client = {
        emit: vi.fn(),
      } as any
      const saved = (accessoriesService as any).matterAccessories
      const savedControl = configService.ui.accessoryControl
      ;(accessoriesService as any).matterAccessories = [
        {
          uniqueId: 'matter:abc',
          uuid: 'abc',
          clusters: {},
          bridge: { name: 'Child', username: '0E:AA:AA:AA:AA:AA' },
        },
      ]
      configService.ui.accessoryControl = {
        ...savedControl,
        instanceBlacklist: ['0e:aa:aa:aa:aa:aa'],
      }
      try {
        await (accessoriesService as any).handleMatterControl(client, {
          uniqueId: 'matter:abc',
          cluster: 'onOff',
          attributes: { onOff: true },
        })

        expect(spy.mock.calls.filter(([type]) => type === 'matterAccessoryControl')).toHaveLength(0)
        expect(client.emit).toHaveBeenCalledWith('accessory-control-failure', 'Accessory not found')
      } finally {
        configService.ui.accessoryControl = savedControl
        ;(accessoriesService as any).matterAccessories = saved
        spy.mockRestore()
      }
    })
  })

  it('the layout socket handlers act for the verified user, not the user named in the message', async () => {
    const gateway = app.get(AccessoriesGateway)
    const adminLayout = [
      { name: 'Admin Room', services: [] },
    ]
    await accessoriesService.saveAccessoryLayout('admin', adminLayout as any)

    // A non-admin's socket, as WsGuard leaves it after checking the token
    const guestClient = {
      data: {
        user: { username: 'guest', admin: false },
      },
    }

    await gateway.saveAccessoryLayout(guestClient, {
      user: 'admin',
      layout: [
        { name: 'Hijacked', services: [] },
      ],
    })
    expect(await accessoriesService.getAccessoryLayout('admin')).toEqual(adminLayout)
    expect(await accessoriesService.getAccessoryLayout('guest')).toEqual([
      { name: 'Hijacked', services: [] },
    ])

    expect(await gateway.getAccessoryLayout(guestClient)).toEqual([
      { name: 'Hijacked', services: [] },
    ])

    // No verified user: nothing is read or written
    expect(await gateway.getAccessoryLayout({})).toBeInstanceOf(WsException)
  })

  it('service.connect survives a malformed accessory-control payload', async () => {
    // Regression: the accessory-control handler is an async socket listener.
    // socket.io does not await listeners and there is no global
    // unhandledRejection handler, so `msg.refresh` throwing on an undefined
    // payload rejected unhandled - which exits the Node process. Vitest fails
    // this test on any unhandled rejection, so it genuinely catches that.
    const { EventEmitter } = await import('node:events')
    const client = new EventEmitter() as any
    client.emit = vi.fn(client.emit.bind(client))

    const monitor = new EventEmitter() as any
    monitor.finish = vi.fn()
    vi.spyOn(accessoriesService.hapClient, 'monitorCharacteristics').mockResolvedValue(monitor)
    vi.spyOn(accessoriesService.hapClient, 'refreshInstances').mockImplementation(() => undefined)
    // the full connect path calls refreshCharacteristics on each service,
    // which the shared fixture does not carry
    hapClientMock.mockResolvedValue((mockedServices as any[]).map(s => ({
      ...s,
      refreshCharacteristics: vi.fn().mockResolvedValue(undefined),
    })) as any)

    await accessoriesService.connect(client)

    // a malformed payload must be ignored, not crash the process
    client.emit('accessory-control')
    client.emit('accessory-control', 'not-an-object')
    await new Promise(res => setTimeout(res, 50))

    // and the session still works afterwards: a real refresh still runs
    hapClientMock.mockClear()
    client.emit('accessory-control', { refresh: true })
    await new Promise(res => setTimeout(res, 50))
    expect(hapClientMock).toHaveBeenCalled()

    client.emit('disconnect')
  })

  it('service.connect ignores an accessory-control message for a HAP service that names no characteristic', async () => {
    const { EventEmitter } = await import('node:events')
    const client = new EventEmitter() as any
    client.emit = vi.fn(client.emit.bind(client))

    const monitor = new EventEmitter() as any
    monitor.finish = vi.fn()
    vi.spyOn(accessoriesService.hapClient, 'monitorCharacteristics').mockResolvedValue(monitor)
    vi.spyOn(accessoriesService.hapClient, 'refreshInstances').mockImplementation(() => undefined)
    const setCharacteristic = vi.fn().mockResolvedValue(undefined)
    hapClientMock.mockResolvedValue((mockedServices as any[]).map(s => ({
      ...s,
      // A plain function, not a mock: the service calls it again 1.5 seconds after the change below, and by then
      // the next test has reset every mock
      refreshCharacteristics: async () => undefined,
      setCharacteristic,
    })) as any)
    const uniqueId = (mockedServices as any[])[0].uniqueId
    expect(uniqueId).toBeTruthy()

    await accessoriesService.connect(client)

    // No characteristic and no value: there is nothing to set
    client.emit('accessory-control', {
      set: { uniqueId },
    })
    await new Promise(res => setTimeout(res, 50))
    expect(setCharacteristic).not.toHaveBeenCalled()

    // A complete message still goes through
    client.emit('accessory-control', {
      set: { uniqueId, iid: 10, value: true },
    })
    await new Promise(res => setTimeout(res, 50))
    expect(setCharacteristic).toHaveBeenCalledWith(10, true)

    client.emit('disconnect')
  })

  it('service.connect shares one characteristic monitor across clients', async () => {
    // Regression: each client used to call hapClient.monitorCharacteristics(),
    // and every call finishes the previous monitor - so opening the
    // accessories page in a second tab silently froze live updates in the
    // first. One shared monitor, per-client listeners.
    const { EventEmitter } = await import('node:events')
    ;(accessoriesService as any).hapMonitorPromise = null

    const monitor = new EventEmitter() as any
    monitor.finish = vi.fn()
    const monitorSpy = vi.spyOn(accessoriesService.hapClient, 'monitorCharacteristics').mockResolvedValue(monitor)
    vi.spyOn(accessoriesService.hapClient, 'refreshInstances').mockImplementation(() => undefined)
    hapClientMock.mockResolvedValue((mockedServices as any[]).map(s => ({
      ...s,
      refreshCharacteristics: vi.fn().mockResolvedValue(undefined),
    })) as any)

    const clientA = new EventEmitter() as any
    const clientB = new EventEmitter() as any
    await accessoriesService.connect(clientA)
    await accessoriesService.connect(clientB)

    // one monitor for both clients
    expect(monitorSpy).toHaveBeenCalledTimes(1)

    // both clients receive live updates
    const emitsA = vi.fn()
    const emitsB = vi.fn()
    clientA.on('accessories-data', emitsA)
    clientB.on('accessories-data', emitsB)
    monitor.emit('service-update', { uniqueId: 'x' })
    expect(emitsA).toHaveBeenCalledTimes(1)
    expect(emitsB).toHaveBeenCalledTimes(1)

    // one client leaving must not silence the other, and must not finish the monitor
    clientA.emit('disconnect')
    monitor.emit('service-update', { uniqueId: 'y' })
    expect(emitsA).toHaveBeenCalledTimes(1)
    expect(emitsB).toHaveBeenCalledTimes(2)
    expect(monitor.finish).not.toHaveBeenCalled()

    clientB.emit('disconnect')
    ;(accessoriesService as any).hapMonitorPromise = null
  })

  it('service.connect asks for one reload when several bridges are discovered together', async () => {
    // Regression (#3232): every discovered bridge asked for its own reload of every bridge
    const { EventEmitter } = await import('node:events')
    ;(accessoriesService as any).hapMonitorPromise = null

    const monitor = new EventEmitter() as any
    monitor.finish = vi.fn()
    vi.spyOn(accessoriesService.hapClient, 'monitorCharacteristics').mockResolvedValue(monitor)
    vi.spyOn(accessoriesService.hapClient, 'refreshInstances').mockImplementation(() => undefined)
    hapClientMock.mockResolvedValue((mockedServices as any[]).map(s => ({
      ...s,
      refreshCharacteristics: vi.fn().mockResolvedValue(undefined),
    })) as any)

    const client = new EventEmitter() as any
    await accessoriesService.connect(client)
    const reloads = vi.fn()
    client.on('accessories-reload-required', reloads)

    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout'],
    })
    try {
      const discover = () => accessoriesService.hapClient.emit('instance-discovered', {} as any)
      for (let i = 0; i < 3; i++) {
        discover()
        vi.advanceTimersByTime(1500)
      }
      expect(reloads).not.toHaveBeenCalled()
      vi.advanceTimersByTime(500)
      expect(reloads).toHaveBeenCalledTimes(1)

      // a bridge found later still gets its own reload
      discover()
      vi.advanceTimersByTime(2000)
      expect(reloads).toHaveBeenCalledTimes(2)

      // and nothing is sent to a client that has left
      discover()
      client.emit('disconnect')
      vi.advanceTimersByTime(5000)
      expect(reloads).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      client.emit('disconnect')
      ;(accessoriesService as any).hapMonitorPromise = null
    }
  })

  it('service.connect cleans up a socket that disconnects during the first load', async () => {
    // Regression: the clean-up handler was only added after the first load, so a page reload while it was
    // still running missed the one-time 'disconnect'. The socket stayed in activeClients (getting every
    // Matter broadcast) and its listeners stayed on the shared monitor and hap client for good.
    const { EventEmitter } = await import('node:events')
    ;(accessoriesService as any).hapMonitorPromise = null

    const monitor = new EventEmitter() as any
    monitor.finish = vi.fn()
    vi.spyOn(accessoriesService.hapClient, 'monitorCharacteristics').mockResolvedValue(monitor)
    vi.spyOn(accessoriesService.hapClient, 'refreshInstances').mockImplementation(() => undefined)
    let finishLoad!: (value: any) => void
    hapClientMock.mockReturnValueOnce(new Promise((resolve) => {
      finishLoad = resolve
    }) as any)
    hapClientMock.mockResolvedValue((mockedServices as any[]).map(s => ({
      ...s,
      refreshCharacteristics: vi.fn().mockResolvedValue(undefined),
    })) as any)

    const discoveredBefore = accessoriesService.hapClient.listenerCount('instance-discovered')
    const client = new EventEmitter() as any
    const connecting = accessoriesService.connect(client)
    await vi.waitFor(() => expect(hapClientMock).toHaveBeenCalled())

    client.emit('disconnect')
    finishLoad((mockedServices as any[]).map(s => ({
      ...s,
      refreshCharacteristics: vi.fn().mockResolvedValue(undefined),
    })))
    await connecting

    expect((accessoriesService as any).activeClients.has(client)).toBe(false)
    expect((accessoriesService as any).clientSessions.has(client)).toBe(false)
    expect(monitor.listenerCount('service-update')).toBe(0)
    expect(accessoriesService.hapClient.listenerCount('instance-discovered')).toBe(discoveredBefore)
    expect(client.listenerCount('accessory-control')).toBe(0)
    ;(accessoriesService as any).hapMonitorPromise = null
  })

  it('service.resetInstancePool should not throw when insecure mode disabled', () => {
    configService.homebridgeInsecureMode = false
    // Should be a no-op when insecure mode is disabled
    expect(() => accessoriesService.resetInstancePool()).not.toThrow()
    configService.homebridgeInsecureMode = true
  })

  /**
   * Even in insecure mode a bridge checks the `Authorization` header against
   * ITS OWN pincode, so a child bridge with a `pin` in its `_bridge` block
   * answered 470 and was dropped during discovery - its accessories never
   * appeared on the Accessories page (#2936).
   */
  describe('per-child-bridge pins (#2936)', () => {
    const originalConfig: Pick<HomebridgeConfig, 'accessories' | 'platforms'> & { username?: string } = { platforms: undefined, accessories: undefined, username: undefined }

    beforeEach(() => {
      originalConfig.platforms = configService.homebridgeConfig.platforms
      originalConfig.accessories = configService.homebridgeConfig.accessories
      originalConfig.username = configService.homebridgeConfig.bridge.username
    })

    afterEach(() => {
      configService.homebridgeConfig.platforms = originalConfig.platforms
      configService.homebridgeConfig.accessories = originalConfig.accessories
      configService.homebridgeConfig.bridge.username = originalConfig.username!
    })

    it('collects the pin of every child bridge that sets one', () => {
      configService.homebridgeConfig.platforms = [
        {
          platform: 'WithPin',
          _bridge: { username: '0E:AA:BB:CC:DD:EE', pin: '999-88-777' },
        },
        {
          platform: 'NoPin',
          _bridge: { username: '0E:11:22:33:44:55' },
        },
        { platform: 'NoBridge' },
      ] as any
      configService.homebridgeConfig.accessories = [
        {
          accessory: 'AccWithPin',
          name: 'A',
          _bridge: { username: '0E:99:88:77:66:55', pin: '111-22-333' },
        },
      ] as any

      const pins = (accessoriesService as any).getChildBridgePins()

      // only the two that set their own - everything else falls back to the main pin
      expect(pins).toEqual({
        '0E:AA:BB:CC:DD:EE': '999-88-777',
        '0E:99:88:77:66:55': '111-22-333',
      })
    })

    // Another Homebridge on the network refuses our pin by design. Naming which
    // bridges are ours is what lets hap-client keep those refusals out of the
    // warnings (#2979, #3001).
    it('names the main bridge and every child bridge as our own', () => {
      configService.homebridgeConfig.bridge.username = '0E:00:11:22:33:44'
      configService.homebridgeConfig.platforms = [
        {
          platform: 'WithPin',
          _bridge: { username: '0E:AA:BB:CC:DD:EE', pin: '999-88-777' },
        },
        {
          platform: 'NoPin',
          _bridge: { username: '0E:11:22:33:44:55' },
        },
        { platform: 'NoBridge' },
      ] as any
      configService.homebridgeConfig.accessories = [
        {
          accessory: 'Acc',
          name: 'A',
          _bridge: { username: '0E:99:88:77:66:55' },
        },
      ] as any

      const own = (accessoriesService as any).getOwnBridgeUsernames()

      // the main bridge, then every child bridge whether or not it sets a pin
      expect(own).toEqual([
        '0E:00:11:22:33:44',
        '0E:AA:BB:CC:DD:EE',
        '0E:11:22:33:44:55',
        '0E:99:88:77:66:55',
      ])
    })

    it('returns an empty map when nothing sets its own pin', () => {
      configService.homebridgeConfig.platforms = [
        {
          platform: 'NoPin',
          _bridge: { username: '0E:11:22:33:44:55' },
        },
      ] as any
      configService.homebridgeConfig.accessories = undefined

      expect((accessoriesService as any).getChildBridgePins()).toEqual({})
    })

    it('does not throw when the config has no platforms or accessories', () => {
      configService.homebridgeConfig.platforms = undefined
      configService.homebridgeConfig.accessories = undefined

      expect(() => (accessoriesService as any).getChildBridgePins()).not.toThrow()
    })
  })

  /**
   * Core loses its Matter monitoring switch when the Homebridge process
   * restarts, so the service must clear its one-shot on status 'down' and
   * re-arm it on 'ok' while viewers are connected (#3993). Without that,
   * external (Matter controller) changes silently stop reaching the
   * accessories page until the UI process restarts.
   */
  describe('matter monitoring re-arm after homebridge restart (#3993)', () => {
    let ipcService: HomebridgeIpcService
    let svc: any

    beforeEach(() => {
      ipcService = app.get(HomebridgeIpcService)
      svc = accessoriesService as any
      svc.activeClients.clear()
    })

    afterEach(() => {
      svc.activeClients.clear()
      svc.matterMonitoringActive = false
      svc.matterMonitoringStartPromise = null
      svc.matterUpdateListener = null
    })

    it('on "down", forgets the one-shot and detaches the matter update listener', () => {
      const listener = vi.fn()
      ipcService.on('matterEvent', listener)
      svc.matterUpdateListener = listener
      svc.matterMonitoringActive = true
      svc.matterMonitoringStartPromise = Promise.resolve()

      ipcService.emit('serverStatusUpdate', { status: 'down' })

      expect(svc.matterMonitoringActive).toBe(false)
      expect(svc.matterMonitoringStartPromise).toBeNull()
      expect(svc.matterUpdateListener).toBeNull()
      expect(ipcService.listeners('matterEvent')).not.toContain(listener)
    })

    it('on "ok" with viewers connected, re-arms monitoring and tells them to re-fetch', async () => {
      const client = {
        emit: vi.fn(),
      }
      svc.activeClients.add(client)
      const ensureSpy = vi.spyOn(svc, 'ensureMatterMonitoringStarted').mockImplementation(async () => {
        svc.matterMonitoringActive = true
      })

      ipcService.emit('serverStatusUpdate', { status: 'down' })
      ipcService.emit('serverStatusUpdate', { status: 'ok' })

      expect(ensureSpy).toHaveBeenCalledTimes(1)
      // the reload event lands after the ensure promise resolves
      await new Promise(setImmediate)
      expect(client.emit).toHaveBeenCalledWith('matter-accessories-reload-required')
    })

    it('on "ok" with nobody connected, leaves re-arming to the next client connect', () => {
      const ensureSpy = vi.spyOn(svc, 'ensureMatterMonitoringStarted').mockResolvedValue(undefined)

      ipcService.emit('serverStatusUpdate', { status: 'down' })
      ipcService.emit('serverStatusUpdate', { status: 'ok' })

      expect(ensureSpy).not.toHaveBeenCalled()
    })

    it('does not emit the re-fetch event when the start returned early (matter off)', async () => {
      const client = {
        emit: vi.fn(),
      }
      svc.activeClients.add(client)
      // resolves without flipping matterMonitoringActive - the "matter not
      // supported / not enabled" early-return shape
      vi.spyOn(svc, 'ensureMatterMonitoringStarted').mockResolvedValue(undefined)

      ipcService.emit('serverStatusUpdate', { status: 'down' })
      ipcService.emit('serverStatusUpdate', { status: 'ok' })

      await new Promise(setImmediate)
      expect(client.emit).not.toHaveBeenCalled()
    })
  })

  describe('accessory metadata', () => {
    const adminClient = {
      data: {
        user: { username: 'admin', admin: true },
      },
    }
    const guestClient = {
      data: {
        user: { username: 'guest', admin: false },
      },
    }
    const empty = { labels: {}, floors: [] }
    const sample = {
      labels: {
        uid1: ['Kitchen'],
      },
      floors: [
        {
          name: 'Ground',
          rooms: ['Kitchen'],
        },
      ],
    }

    beforeEach(async () => {
      await remove(configService.accessoryMetadataPath)
      await remove(configService.legacyAccessoryViewsPath)
    })

    afterEach(() => {
      idleLoad.mockRestore()
    })

    afterAll(async () => {
      await remove(configService.accessoryMetadataPath)
      await remove(configService.legacyAccessoryViewsPath)
    })

    it('get-metadata returns an empty default when nothing is saved', async () => {
      const gateway = app.get(AccessoriesGateway)
      expect(await gateway.getAccessoryMetadata(adminClient)).toEqual(empty)
    })

    it('save-metadata saves for the verified user and reads back, dropping unknown properties', async () => {
      const gateway = app.get(AccessoriesGateway)
      expect(await gateway.saveAccessoryMetadata(adminClient, {
        ...sample,
        views: [
          { id: 'v' },
        ],
      })).toEqual(sample)
      expect(await gateway.getAccessoryMetadata(adminClient)).toEqual(sample)
    })

    it('is isolated per user: another user cannot read or overwrite it', async () => {
      const gateway = app.get(AccessoriesGateway)
      await gateway.saveAccessoryMetadata(adminClient, sample)
      expect(await gateway.getAccessoryMetadata(guestClient)).toEqual(empty)

      // A client-supplied user/owner is ignored: the save lands on the verified user
      const guestData = {
        labels: {
          g1: ['Mine'],
        },
        floors: [],
      }
      await gateway.saveAccessoryMetadata(guestClient, { ...guestData, user: 'admin', owner: 'admin' })
      expect(await gateway.getAccessoryMetadata(adminClient)).toEqual(sample)
      expect(await gateway.getAccessoryMetadata(guestClient)).toEqual(guestData)
    })

    it('save-metadata rejects invalid payloads without writing', async () => {
      const gateway = app.get(AccessoriesGateway)
      const invalid: any[] = [
        {
          ...empty,
          labels: ['x'],
        },
        { ...empty, labels: 'x' },
        { labels: {} },
        { floors: [] },
        {
          ...empty,
          floors: [
            { name: 'x', rooms: 'kitchen' },
          ],
        },
        {
          ...empty,
          floors: [
            {
              name: 'x'.repeat(101),
              rooms: [],
            },
          ],
        },
        {
          ...empty,
          labels: {
            uid1: Array.from({ length: 51 }).fill('a'),
          },
        },
        {
          ...empty,
          labels: {
            uid1: [
              'x'.repeat(51),
            ],
          },
        },
        {
          ...empty,
          labels: {
            uid1: [1],
          },
        },
        {
          ...empty,
          floors: Array.from({ length: 51 }, () => ({ name: 'f', rooms: [] })),
        },
        undefined,
      ]
      for (const payload of invalid) {
        expect(await gateway.saveAccessoryMetadata(adminClient, payload)).toBeInstanceOf(WsException)
      }
      expect(await gateway.getAccessoryMetadata(adminClient)).toEqual(empty)
      expect(await gateway.saveAccessoryMetadata({}, empty)).toBeInstanceOf(WsException)
      expect(await gateway.getAccessoryMetadata({})).toBeInstanceOf(WsException)
    })

    it('GET /accessories/metadata returns the authenticated user\'s metadata', async () => {
      const gateway = app.get(AccessoriesGateway)
      await gateway.saveAccessoryMetadata(adminClient, sample)

      const res = await app.inject({
        method: 'GET',
        path: '/accessories/metadata',
        headers: { authorization },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual(sample)

      const anon = await app.inject({ method: 'GET', path: '/accessories/metadata' })
      expect(anon.statusCode).toBe(401)
    })

    it('reads labels and floors from a legacy accessory-views.json until the user saves', async () => {
      const gateway = app.get(AccessoriesGateway)
      await writeJson(configService.legacyAccessoryViewsPath, {
        admin: {
          views: [
            { id: 'v1', name: 'Night', state: {} },
          ],
          ...sample,
        },
        guest: {
          views: [],
          labels: {
            g1: ['Guest'],
          },
          floors: [],
        },
      })

      expect(await gateway.getAccessoryMetadata(adminClient)).toEqual(sample)
      expect(await pathExists(configService.accessoryMetadataPath)).toBe(false)

      // Once the user has an entry in the new file, the legacy one is no longer consulted for them
      await gateway.saveAccessoryMetadata(adminClient, empty)
      expect(await gateway.getAccessoryMetadata(adminClient)).toEqual(empty)
      expect(await gateway.getAccessoryMetadata(guestClient)).toEqual({
        labels: {
          g1: ['Guest'],
        },
        floors: [],
      })
    })
  })

  describe('GET /accessories/:uniqueId/snapshot', () => {
    const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xD9])

    // The busy check reads the real load average, which is high on a shared CI runner
    let idleLoad: MockInstance<typeof os.loadavg>

    beforeEach(() => {
      idleLoad = vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0])
    })

    afterEach(() => {
      idleLoad.mockRestore()
    })

    function camera(uniqueId: string, getResource: ReturnType<typeof vi.fn>) {
      return {
        type: 'CameraRTPStreamManagement',
        serviceName: 'Camera',
        uniqueId,
        serviceCharacteristics: [],
        getResource,
      }
    }

    it('returns a JPEG snapshot from the camera', async () => {
      const getResource = vi.fn().mockResolvedValue(jpeg)
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-success', getResource),
      ] as any)

      const res = await app.inject({
        method: 'GET',
        path: '/accessories/camera-success/snapshot',
        headers: { authorization },
      })

      expect(res.statusCode).toBe(200)
      expect(res.headers['content-type']).toBe('image/jpeg')
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.rawPayload).toEqual(jpeg)
      expect(getResource).toHaveBeenCalledWith({ 'resource-type': 'image', 'image-width': 640, 'image-height': 360 })
    })

    it('shares one camera call between two parallel requests', async () => {
      const getResource = vi.fn(() => new Promise<Buffer>(resolve => setTimeout(resolve, 20, jpeg)))
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-coalesce', getResource),
      ] as any)

      const [a, b] = await Promise.all([
        app.inject({
          method: 'GET',
          path: '/accessories/camera-coalesce/snapshot',
          headers: { authorization },
        }),
        app.inject({
          method: 'GET',
          path: '/accessories/camera-coalesce/snapshot',
          headers: { authorization },
        }),
      ])

      expect(a.statusCode).toBe(200)
      expect(b.statusCode).toBe(200)
      expect(getResource).toHaveBeenCalledTimes(1)
    })

    it('reuses a snapshot for 10 seconds', async () => {
      const getResource = vi.fn().mockResolvedValue(jpeg)
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-cache', getResource),
      ] as any)

      for (let i = 0; i < 2; i++) {
        const res = await app.inject({
          method: 'GET',
          path: '/accessories/camera-cache/snapshot',
          headers: { authorization },
        })
        expect(res.statusCode).toBe(200)
      }

      expect(getResource).toHaveBeenCalledTimes(1)
    })

    it('returns 404 for an unknown id', async () => {
      hapClientMock.mockResolvedValue([...mockedServices] as any)

      const res = await app.inject({
        method: 'GET',
        path: '/accessories/no-such-camera/snapshot',
        headers: { authorization },
      })

      expect(res.statusCode).toBe(404)
    })

    it('returns 404 for a service that is not a camera', async () => {
      const res = await app.inject({
        method: 'GET',
        path: `/accessories/${mockedServices[0].uniqueId}/snapshot`,
        headers: { authorization },
      })

      expect(res.statusCode).toBe(404)
    })

    it('returns 204 with X-Snapshot-Reason: no-image when the camera has no image, without a warning', async () => {
      const logger = (accessoriesService as any).logger
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      const getResource = vi.fn().mockResolvedValue(undefined)
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-none', getResource),
      ] as any)

      const res = await app.inject({
        method: 'GET',
        path: '/accessories/camera-none/snapshot',
        headers: { authorization },
      })
      expect(res.statusCode).toBe(204)
      expect(res.headers['x-snapshot-reason']).toBe('no-image')
      expect(res.body).toBe('')
      expect(warn.mock.calls.map(c => String(c[0])).filter(line => line.includes('(snapshot)'))).toEqual([])
      warn.mockRestore()
    })

    it('returns 502 when the camera fails, and does not cache the failure', async () => {
      const getResource = vi.fn().mockRejectedValue(new Error('offline'))
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-fail', getResource),
      ] as any)

      for (let i = 0; i < 2; i++) {
        const res = await app.inject({
          method: 'GET',
          path: '/accessories/camera-fail/snapshot',
          headers: { authorization },
        })
        expect(res.statusCode).toBe(502)
        expect(res.headers['x-snapshot-reason']).toBe('hap-error')
      }

      expect(getResource).toHaveBeenCalledTimes(2)
    })

    it('warns once about a failed snapshot in five minutes, and logs repeats at debug', async () => {
      const logger = (accessoriesService as any).logger
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      const debug = vi.spyOn(logger, 'debug').mockImplementation(() => {})
      const getResource = vi.fn().mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED 10.0.0.9:51826'), { code: 'ECONNREFUSED' }))
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-warn', getResource),
      ] as any)

      for (let i = 0; i < 3; i++) {
        const res = await app.inject({
          method: 'GET',
          path: '/accessories/camera-warn/snapshot',
          headers: { authorization },
        })
        expect(res.statusCode).toBe(502)
        expect(res.headers['x-snapshot-reason']).toBe('unreachable')
      }

      const failureLines = (spy: typeof warn) => spy.mock.calls.map(c => String(c[0])).filter(line => line.includes('(snapshot) failed'))
      expect(failureLines(warn)).toEqual([
        expect.stringMatching(/^\[camera\] Camera \(snapshot\) failed after \d+ ms \(bridge unreachable\): connect ECONNREFUSED/),
      ])
      expect(failureLines(debug)).toHaveLength(2)
      warn.mockRestore()
      debug.mockRestore()
    })

    it('asks for at most two snapshots at once, across cameras, and queues the rest', async () => {
      const load = vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0])
      let inFlight = 0
      let peak = 0
      const resolvers: Array<() => void> = []
      const getResource = vi.fn(() => new Promise((resolve) => {
        inFlight++
        peak = Math.max(peak, inFlight)
        resolvers.push(() => {
          inFlight--
          resolve(jpeg)
        })
      }))
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-cap-1', getResource),
        camera('camera-cap-2', getResource),
        camera('camera-cap-3', getResource),
      ] as any)

      const requests = ['1', '2', '3'].map(n => app.inject({
        method: 'GET',
        path: `/accessories/camera-cap-${n}/snapshot`,
        headers: { authorization },
      }))
      await vi.waitFor(() => expect(resolvers).toHaveLength(2))
      expect(peak).toBe(2)
      resolvers.shift()!()
      await vi.waitFor(() => expect(resolvers).toHaveLength(2))
      expect(peak).toBe(2)
      resolvers.splice(0).forEach(release => release())
      const responses = await Promise.all(requests)
      expect(responses.map(r => r.statusCode)).toEqual([200, 200, 200])
      load.mockRestore()
    })

    it('returns 503 with Retry-After: 60 and does not ask the camera while the machine is busy', async () => {
      const load = vi.spyOn(os, 'loadavg').mockReturnValue([999, 0, 0])
      const getResource = vi.fn().mockResolvedValue(jpeg)
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-busy', getResource),
      ] as any)
      const res = await app.inject({
        method: 'GET',
        path: '/accessories/camera-busy/snapshot',
        headers: { authorization },
      })
      expect(res.statusCode).toBe(503)
      expect(res.headers['retry-after']).toBe('60')
      expect(res.headers['x-snapshot-reason']).toBe('busy')
      expect(getResource).not.toHaveBeenCalled()
      load.mockRestore()
    })

    it('returns 403 when camera snapshots are turned off in Settings', async () => {
      const getResource = vi.fn().mockResolvedValue(jpeg)
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-off', getResource),
      ] as any)
      const original = configService.ui.accessoryCameras
      configService.ui.accessoryCameras = false

      try {
        const res = await app.inject({
          method: 'GET',
          path: '/accessories/camera-off/snapshot',
          headers: { authorization },
        })

        expect(res.statusCode).toBe(403)
        expect(getResource).not.toHaveBeenCalled()
      } finally {
        configService.ui.accessoryCameras = original
      }
    })

    it('serves snapshots when the option is absent, as it is by default', async () => {
      const getResource = vi.fn().mockResolvedValue(jpeg)
      hapClientMock.mockResolvedValue([
        ...mockedServices,
        camera('camera-default', getResource),
      ] as any)
      const original = configService.ui.accessoryCameras
      delete configService.ui.accessoryCameras

      try {
        const res = await app.inject({
          method: 'GET',
          path: '/accessories/camera-default/snapshot',
          headers: { authorization },
        })

        expect(res.statusCode).toBe(200)
      } finally {
        configService.ui.accessoryCameras = original
      }
    })

    it('returns 401 without a token', async () => {
      const res = await app.inject({ method: 'GET', path: '/accessories/camera-success/snapshot' })

      expect(res.statusCode).toBe(401)
    })
  })

  describe('camera lookup cache', () => {
    const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xD9])
    const cache = () => accessoriesService as unknown as { cameraCache: unknown, snapshotCache: Map<string, unknown> }

    function camera(uniqueId: string, getResource = vi.fn().mockResolvedValue(jpeg)) {
      return {
        type: 'CameraRTPStreamManagement',
        serviceName: uniqueId,
        uniqueId,
        serviceCharacteristics: [],
        getResource,
      }
    }

    beforeEach(() => {
      cache().cameraCache = null
      cache().snapshotCache.clear()
    })

    it('loads Homebridge once for snapshots of cameras it already knows, and not for a cached snapshot', async () => {
      hapClientMock.mockResolvedValue([
        camera('lookup-a'),
        camera('lookup-b'),
      ] as any)

      const get = (id: string) => app.inject({
        method: 'GET',
        path: `/accessories/${id}/snapshot`,
        headers: { authorization },
      })
      expect((await get('lookup-a')).statusCode).toBe(200)
      expect((await get('lookup-b')).statusCode).toBe(200)
      expect((await get('lookup-a')).statusCode).toBe(200)

      expect(hapClientMock).toHaveBeenCalledTimes(1)
    })

    it('shares one load between requests that arrive together', async () => {
      hapClientMock.mockResolvedValue([
        camera('together-a'),
        camera('together-b'),
      ] as any)

      const responses = await Promise.all(['together-a', 'together-b'].map(id => app.inject({
        method: 'GET',
        path: `/accessories/${id}/snapshot`,
        headers: { authorization },
      })))

      expect(responses.map(r => r.statusCode)).toEqual([200, 200])
      expect(hapClientMock).toHaveBeenCalledTimes(1)
    })

    it('answers 502 unreachable when Homebridge cannot be reached, and does not cache that failure', async () => {
      hapClientMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:8581'))
      hapClientMock.mockResolvedValueOnce([])

      const down = await app.inject({
        method: 'GET',
        path: '/accessories/down-cam/snapshot',
        headers: { authorization },
      })
      expect(down.statusCode).toBe(502)
      expect(down.headers['x-snapshot-reason']).toBe('unreachable')

      const empty = await app.inject({
        method: 'GET',
        path: '/accessories/down-cam/snapshot',
        headers: { authorization },
      })
      expect(empty.statusCode).toBe(502)
      expect(empty.headers['x-snapshot-reason']).toBe('unreachable')

      hapClientMock.mockResolvedValue([
        camera('down-cam'),
      ] as any)
      const back = await app.inject({
        method: 'GET',
        path: '/accessories/down-cam/snapshot',
        headers: { authorization },
      })
      expect(back.statusCode).toBe(200)
    })

    it('answers 404 only when a load succeeds without that camera', async () => {
      hapClientMock.mockResolvedValue([
        camera('other-cam'),
      ] as any)

      const res = await app.inject({
        method: 'GET',
        path: '/accessories/missing-cam/snapshot',
        headers: { authorization },
      })

      expect(res.statusCode).toBe(404)
    })
  })

  describe('getCameraStreamTarget', () => {
    const streamCamera = {
      type: 'CameraRTPStreamManagement',
      serviceName: 'Stream Cam',
      uniqueId: 'stream-cam',
      aid: 7,
      instance: { ipAddress: '10.0.0.9', port: 51826 },
      serviceCharacteristics: [
        { type: 'SetupEndpoints', iid: 11 },
        { type: 'SelectedRTPStreamConfiguration', iid: 12 },
      ],
    }

    beforeEach(() => {
      const cache = accessoriesService as unknown as { cameraCache: unknown }
      cache.cameraCache = null
      hapClientMock.mockResolvedValue([streamCamera] as any)
    })

    it('uses the PIN hap-client keeps for the camera bridge', async () => {
      const hap = accessoriesService.hapClient as unknown as { pinFor?: unknown }
      const saved = hap.pinFor
      const pinFor = vi.fn(() => '031-45-154')
      hap.pinFor = pinFor
      try {
        const target = await accessoriesService.getCameraStreamTarget('stream-cam')

        expect(pinFor).toHaveBeenCalledWith(streamCamera.instance)
        expect(target).toMatchObject({
          host: '10.0.0.9',
          port: 51826,
          pin: '031-45-154',
          name: 'Stream Cam',
        })
        expect(target.camera).toMatchObject({ aid: 7, setup: 11, selected: 12 })
      } finally {
        hap.pinFor = saved
      }
    })

    it('throws a clear error when hap-client does not expose bridge PINs', async () => {
      const hap = accessoriesService.hapClient as unknown as { pinFor?: unknown }
      const saved = hap.pinFor
      hap.pinFor = undefined
      try {
        await expect(accessoriesService.getCameraStreamTarget('stream-cam'))
          .rejects
          .toThrow('This version of hap-client does not expose bridge PINs; update the Homebridge UI')
      } finally {
        hap.pinFor = saved
      }
    })

    describe('an iOS 27 camera', () => {
      const tierStream = (aid: number, uniqueId: string, iid = 40) => ({
        type: 'CameraMultiTierRTPStreamManagement',
        serviceName: 'Driveway',
        uniqueId,
        aid,
        iid,
        instance: { username: 'AA:BB', ipAddress: '10.0.0.9', port: 51826 },
        serviceCharacteristics: [
          { type: 'SetupEndpoints', iid: iid + 1 },
          { type: 'RTPStreamingControl', iid: iid + 2 },
          { type: 'SupportedVideoStreamTiers', iid: iid + 3 },
          { type: 'SupportedAudioStreamTiers', iid: iid + 4 },
          { type: 'StreamingEnabled', iid: iid + 5 },
        ],
      })
      const withPin = async <T>(work: () => Promise<T>): Promise<T> => {
        const hap = accessoriesService.hapClient as unknown as { pinFor?: unknown }
        const saved = hap.pinFor
        hap.pinFor = () => '031-45-154'
        try {
          return await work()
        } finally {
          hap.pinFor = saved
        }
      }

      it('shows its first multi-tier stream service as the camera stream, with a snapshot helper and its stream ids', async () => {
        const camera = tierStream(24, 'tier-cam')
        const second = tierStream(24, 'tier-cam-2', 60)
        hapClientMock.mockResolvedValue([second, camera] as any)
        const resource = vi.spyOn(accessoriesService.hapClient, 'getResource').mockResolvedValue(Buffer.from([0xFF, 0xD8]))

        const target = await withPin(() => accessoriesService.getCameraStreamTarget('tier-cam'))

        expect(target.camera).toEqual({
          aid: 24,
          form: 'tiers',
          setup: 41,
          control: 42,
          videoTiers: 43,
          audioTiers: 44,
          active: 45,
        })
        expect(camera.type).toBe('CameraRTPStreamManagement')
        // A second video sensor's service stays as it is, for the UI to hide
        expect(second.type).toBe('CameraMultiTierRTPStreamManagement')
        await (camera as any).getResource({ 'resource-type': 'image' })
        expect(resource).toHaveBeenCalledWith(camera, { 'resource-type': 'image' })
        resource.mockRestore()
      })

      it('leaves a multi-tier service alone on a camera that has a classic stream', async () => {
        const camera = {
          ...tierStream(7, 'classic-tiers'),
          instance: streamCamera.instance,
        }
        hapClientMock.mockResolvedValue([streamCamera, camera] as any)

        const target = await withPin(() => accessoriesService.getCameraStreamTarget('stream-cam'))

        expect(target.camera).toMatchObject({ aid: 7, setup: 11, selected: 12 })
        expect(camera.type).toBe('CameraMultiTierRTPStreamManagement')
      })
    })
  })

  afterAll(async () => {
    await app.close()
  })
})
