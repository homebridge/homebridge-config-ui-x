import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { TestingModule } from '@nestjs/testing'

import type { UserDto } from '../../src/modules/users/users.dto.js'

import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'

import { ValidationPipe } from '@nestjs/common'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { copy, readJson, remove, writeFile, writeJson } from 'fs-extra'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AuthService } from '../../src/core/auth/auth.service.js'
import { ConfigService } from '../../src/core/config/config.service.js'
import { SetupWizardModule } from '../../src/modules/setup-wizard/setup-wizard.module.js'

describe('SetupWizard (e2e)', () => {
  let app: NestFastifyApplication

  let configService: ConfigService

  let authFilePath: string
  let secretsFilePath: string

  beforeAll(async () => {
    process.env.UIX_BASE_PATH = resolve(__dirname, '../../')
    process.env.UIX_STORAGE_PATH = resolve(__dirname, '../', '.homebridge')
    process.env.UIX_CONFIG_PATH = resolve(process.env.UIX_STORAGE_PATH, 'config.json')

    authFilePath = resolve(process.env.UIX_STORAGE_PATH, 'auth.json')
    secretsFilePath = resolve(process.env.UIX_STORAGE_PATH, '.uix-secrets')

    // Setup test config
    await copy(resolve(__dirname, '../mocks', 'config.json'), process.env.UIX_CONFIG_PATH)

    // Remove any existing auth / secret files
    await remove(authFilePath)
    await remove(secretsFilePath)

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [SetupWizardModule],
    }).compile()

    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter())

    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      skipMissingProperties: true,
    }))

    await app.init()
    await app.getHttpAdapter().getInstance().ready()

    configService = app.get(ConfigService)
  })

  beforeEach(async () => {
    // Remove auth file
    await remove(authFilePath)
    configService.setupWizardComplete = false
  })

  it('POST /create-first-user', async () => {
    const payload: UserDto = {
      name: 'Tester',
      username: 'test',
      password: 'test-password',
      admin: true,
    }

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload,
    })

    expect(res.statusCode).toBe(201)

    expect(res.json()).toEqual({
      id: 1,
      name: 'Tester',
      username: 'test',
      admin: true,
      otpActive: false,
      otpLegacySecret: false,
      sessionNeverExpires: false,
    })

    // check the user was saved to the auth.json file
    expect(await readJson(authFilePath)).toHaveLength(1)
  })

  it('POST /create-first-user (always create first user as admin)', async () => {
    const payload: UserDto = {
      name: 'Tester',
      username: 'test',
      password: 'test-password',
      admin: false,
    }

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload,
    })

    expect(res.statusCode).toBe(201)

    expect(res.json()).toEqual({
      id: 1,
      name: 'Tester',
      username: 'test',
      admin: true,
      otpActive: false,
      otpLegacySecret: false,
      sessionNeverExpires: false,
    })

    // check the user was saved to the auth.json file
    expect(await readJson(authFilePath)).toHaveLength(1)
  })

  it('POST /create-first-user (rejects if password is missing)', async () => {
    const payload: UserDto = {
      name: 'Tester',
      username: 'test',
      admin: false,
    }

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload,
    })

    expect(res.statusCode).toBe(400)
  })

  it('POST /create-first-user (flags first run setup wizard as complete when called)', async () => {
    const payload: UserDto = {
      name: 'Tester',
      username: 'test',
      password: 'test-password',
      admin: true,
    }

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload,
    })

    expect(res.statusCode).toBe(201)
    expect(configService.setupWizardComplete).toBe(true)
  })

  it('POST /create-first-user (rejects a password that is too short)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload: {
        name: 'Tester',
        username: 'test',
        password: '1234567',
        admin: true,
      },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().message).toBe('The password must have at least 8 characters.')
    expect(configService.setupWizardComplete).toBe(false)
  })

  it('POST /create-first-user (rejects if setup wizard complete)', async () => {
    configService.setupWizardComplete = true

    const payload: UserDto = {
      name: 'Tester',
      username: 'test',
      password: 'test-password',
      admin: false,
    }

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload,
    })

    expect(res.statusCode).toBe(403)
  })

  it('GET /get-setup-wizard-token', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/setup-wizard/get-setup-wizard-token',
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveProperty('access_token')
    expect(res.json()).toHaveProperty('expires_in')
    expect(res.json().expires_in).toBe(300)
  })

  it('GET /get-setup-wizard-token (rejects a host name from the internet)', async () => {
    // Before the first user exists, this token is an admin token with no login: a web page elsewhere must not
    // get it through the browser of someone on the network (DNS rebinding)
    const res = await app.inject({
      method: 'GET',
      path: '/setup-wizard/get-setup-wizard-token',
      headers: { host: 'evil.example.net:8581' },
    })

    expect(res.statusCode).toBe(403)
    expect(res.json()).not.toHaveProperty('access_token')
  })

  it('POST /create-first-user (rejects a host name from the internet)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      headers: { host: 'evil.example.net:8581' },
      payload: {
        name: 'Tester',
        username: 'test',
        password: 'test-password',
        admin: true,
      },
    })

    expect(res.statusCode).toBe(403)
    expect(configService.setupWizardComplete).toBe(false)
  })

  it('GET /get-setup-wizard-token (rejects if setup wizard complete)', async () => {
    configService.setupWizardComplete = true

    const res = await app.inject({
      method: 'GET',
      path: '/setup-wizard/get-setup-wizard-token',
    })

    expect(res.statusCode).toBe(403)
  })

  it('POST /create-first-user (rejects empty body)', async () => {
    configService.setupWizardComplete = false

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload: {},
    })

    expect(res.statusCode).toBe(400)
  })

  it('POST /create-first-user (rejects when username is missing)', async () => {
    configService.setupWizardComplete = false

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload: { name: 'Admin', password: 'pw' },
    })

    expect(res.statusCode).toBe(400)
  })

  it('POST /create-first-user (rejects when name is missing)', async () => {
    configService.setupWizardComplete = false

    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload: { username: 'admin', password: 'pw' },
    })

    expect(res.statusCode).toBe(400)
  })

  it('GET /get-setup-wizard-token (no body)', async () => {
    configService.setupWizardComplete = false

    const res = await app.inject({
      method: 'GET',
      path: '/setup-wizard/get-setup-wizard-token',
    })

    // Token endpoint is GET so it accepts no body. Confirms the wizard
    // token can be issued even from an unauthenticated client during
    // setup — pairs with the 403 case above for the post-complete state.
    expect(res.statusCode).toBe(200)
  })

  describe('when auth.json is there but can not be used', () => {
    it.each([
      ['is not json', '{ half written'],
      ['is not a list', '{"username":"admin"}'],
    ])('keeps the wizard closed when the file %s', async (_label, body) => {
      configService.setupWizardComplete = true
      await writeFile(authFilePath, body)

      await app.get(AuthService).checkAuthFile()

      expect(configService.setupWizardComplete).toBe(true)
      const res = await app.inject({ method: 'GET', path: '/setup-wizard/get-setup-wizard-token' })
      expect(res.statusCode).toBe(403)
    })

    it('opens the wizard when the file is missing', async () => {
      configService.setupWizardComplete = true
      await app.get(AuthService).checkAuthFile()
      expect(configService.setupWizardComplete).toBe(false)
    })

    it('keeps the existing users when the first admin is made for a file with no admin', async () => {
      await writeJson(authFilePath, [
        {
          id: 1,
          username: 'guest',
          name: 'Guest',
          admin: false,
          hashedPassword: 'x',
          salt: 'y',
        },
      ])
      await app.get(AuthService).checkAuthFile()
      expect(configService.setupWizardComplete).toBe(false)

      const res = await app.inject({
        method: 'POST',
        path: '/setup-wizard/create-first-user',
        payload: { name: 'Tester', username: 'test', password: 'test-password' },
      })

      expect(res.statusCode).toBe(201)
      const users = await readJson(authFilePath)
      expect(users.map((u: UserDto) => u.username)).toEqual(['guest', 'test'])
    })
  })

  it.skipIf(process.platform === 'win32')('creates auth.json readable by its owner only', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/setup-wizard/create-first-user',
      payload: { name: 'Tester', username: 'test', password: 'test-password' },
    })

    expect(res.statusCode).toBe(201)
    expect((await stat(authFilePath)).mode & 0o777).toBe(0o600)
  })

  afterAll(async () => {
    await app.close()
  })
})
