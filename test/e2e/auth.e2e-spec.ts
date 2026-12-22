import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { TestingModule } from '@nestjs/testing'

import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { chmod, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'

import { HttpException, ValidationPipe } from '@nestjs/common'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { WsException } from '@nestjs/websockets'
import { copy, pathExists, readJson, remove, writeJson } from 'fs-extra'
import jwt from 'jsonwebtoken'
import { generate, generateSecret } from 'otplib'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthModule } from '../../src/core/auth/auth.module.js'
import { AuthService } from '../../src/core/auth/auth.service.js'
import { WsAdminGuard } from '../../src/core/auth/guards/ws-admin-guard.js'
import { WsLogGuard } from '../../src/core/auth/guards/ws-log.guard.js'
import { WsGuard } from '../../src/core/auth/guards/ws.guard.js'
import { ConfigService } from '../../src/core/config/config.service.js'
import { Logger } from '../../src/core/logger/logger.service.js'
import { PluginsSettingsUiTicketService } from '../../src/modules/custom-plugins/plugins-settings-ui/plugins-settings-ui-ticket.service.js'
import { PluginsService } from '../../src/modules/plugins/plugins.service.js'
import { testConfigPath, testStoragePath } from '../env.js'

import '../../src/global-defaults.js'

const RE_JWT = /^[\w-]+\.[\w-]+\.[\w-]+$/

describe('AuthController (e2e)', () => {
  let app: NestFastifyApplication

  let authService: AuthService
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
      imports: [AuthModule],
    }).compile()

    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter())

    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      skipMissingProperties: true,
    }))

    await app.init()
    await app.getHttpAdapter().getInstance().ready()

    authService = app.get(AuthService)
    configService = app.get(ConfigService)
  })

  beforeEach(async () => {
    // Setup test auth file
    await copy(resolve(__dirname, '../mocks', 'auth.json'), authFilePath)
    configService.setupWizardComplete = true
  })

  afterEach(async () => {
    // Restore auth mode after each test
    const thisConfigService: ConfigService = app.get(ConfigService)
    thisConfigService.ui.auth = 'form'
  })

  it('should .uix-secrets on launch', async () => {
    expect(await pathExists(secretsFilePath)).toBe(true)
  })

  it('should flag first run setup wizard as not complete if authfile not created', async () => {
    // Remove test auth file
    await remove(authFilePath)
    await authService.checkAuthFile()
    expect(configService.setupWizardComplete).toBe(false)
  })

  it('should flag first run setup wizard as complete if authfile is created', async () => {
    // Test authfile created in beforeEach hook
    await authService.checkAuthFile()
    expect(configService.setupWizardComplete).toBe(true)
  })

  it('setupFirstUser only creates one admin under concurrent onboarding requests', async () => {
    // Simulate first run: no auth file, wizard not complete
    await remove(authFilePath)
    await authService.checkAuthFile()
    expect(configService.setupWizardComplete).toBe(false)

    // Two requests arriving together. Without the synchronous reservation both
    // would pass the setupWizardComplete check and each create an administrator.
    const results = await Promise.allSettled([
      authService.setupFirstUser({ username: 'firstadmin', password: 'passwordone', name: 'First' } as any),
      authService.setupFirstUser({ username: 'secondadmin', password: 'passwordtwo', name: 'Second' } as any),
    ])

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1)

    // Exactly one user exists in the auth file
    const users = await authService.getUsers()
    expect(users).toHaveLength(1)

    // Restore state for following tests
    await copy(resolve(__dirname, '../mocks', 'auth.json'), authFilePath)
    configService.setupWizardComplete = true
  })

  it('POST /auth/login (valid login)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'admin',
      },
    })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toHaveProperty('access_token')
    const cookies = Array.isArray(res.headers['set-cookie'])
      ? res.headers['set-cookie']
      : [res.headers['set-cookie']]
    expect(cookies.some(cookie => cookie?.startsWith('hb-refresh='))).toBe(true)
    expect(cookies.some(cookie => cookie?.startsWith('hb-session='))).toBe(false)
  })

  it('POST /auth/login (invalid login)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'not-the-real-password',
      },
    })

    expect(res.statusCode).toBe(403)
    expect(res.json()).not.toHaveProperty('access_token')
  })

  it('upgrades a legacy weak password hash on successful login', async () => {
    // The mock auth file is a legacy record: hashed at 1,000 iterations with
    // no stored iteration count.
    const before = await readJson(authFilePath)
    expect(before[0].passwordIterations).toBeUndefined()

    // A correct login verifies against the legacy count, then re-hashes at the
    // current work factor and persists it.
    await authService.authenticate('admin', 'admin')

    const after = await readJson(authFilePath)
    expect(after[0].passwordIterations).toBe(210000)
    expect(after[0].hashedPassword).not.toBe(before[0].hashedPassword)
    expect(after[0].salt).not.toBe(before[0].salt)

    // The upgraded record still authenticates, and an upgraded record is not
    // re-hashed again.
    await expect(authService.authenticate('admin', 'admin')).resolves.toBeTruthy()
    const again = await readJson(authFilePath)
    expect(again[0].hashedPassword).toBe(after[0].hashedPassword)
  })

  it('rejects a token whose user has been deleted', async () => {
    const created: any = await authService.addUser({
      name: 'Temp',
      username: 'temp-deleted',
      password: 'temp-password',
      admin: false,
    } as any)
    const payload = await authService.authenticate('temp-deleted', 'temp-password')
    expect(await authService.validateUser(payload)).toBeTruthy()

    await authService.deleteUser(created.id)

    // Previously the payload was returned unchecked, so the token kept working
    // until it expired (eight hours by default).
    expect(await authService.validateUser(payload)).toBeNull()
  })

  it('rejects a token whose user has been demoted from admin', async () => {
    const created: any = await authService.addUser({
      name: 'Demote',
      username: 'temp-demote',
      password: 'temp-password',
      admin: true,
    } as any)
    const payload = await authService.authenticate('temp-demote', 'temp-password')
    expect(payload.admin).toBe(true)
    expect(await authService.validateUser(payload)).toBeTruthy()

    await authService.updateUser(created.id, { name: 'Demote', username: 'temp-demote', admin: false } as any)

    expect(await authService.validateUser(payload)).toBeNull()
  })

  it('rejects a token issued before the password was changed', async () => {
    await authService.addUser({
      name: 'Rotate',
      username: 'temp-rotate',
      password: 'old-password',
      admin: false,
    } as any)
    const payload = await authService.authenticate('temp-rotate', 'old-password')
    expect(await authService.validateUser(payload)).toBeTruthy()

    await authService.updateOwnPassword('temp-rotate', 'old-password', 'new-password')

    expect(await authService.validateUser(payload)).toBeNull()
  })

  it('exchanges the session cookie for a token, and logout revokes it', async () => {
    // Log in and keep the HttpOnly cookies the server sets.
    const login = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })
    expect(login.statusCode).toBe(201)
    const header = login.headers['set-cookie']
    const setCookies = (Array.isArray(header)
      ? header
      : [header]) as string[]
    const refreshCookie = setCookies.find(c => c.startsWith('hb-refresh='))!
    expect(refreshCookie).toBeDefined()
    // The token must not be reachable from JavaScript, which is the whole point
    // of moving it out of localStorage.
    expect(refreshCookie).toContain('HttpOnly')
    expect(refreshCookie).toContain('SameSite=Strict')
    const cookieValue = refreshCookie.split(';')[0]

    // A page load exchanges the cookie for a fresh access token.
    const restored = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: cookieValue },
    })
    expect(restored.statusCode).toBe(201)
    expect(restored.json()).toHaveProperty('access_token')

    // Without the cookie there is nothing to restore.
    const anonymous = await app.inject({ method: 'POST', path: '/auth/session' })
    expect(anonymous.statusCode).toBe(401)

    // Logout must clear the cookie, or a reload would silently restore the
    // session the user just ended.
    const loggedOut = await app.inject({
      method: 'POST',
      path: '/auth/logout',
      headers: { authorization: `Bearer ${restored.json().access_token}` },
    })
    expect(loggedOut.statusCode).toBe(201)
    const clearedHeader = loggedOut.headers['set-cookie']
    const cleared = (Array.isArray(clearedHeader)
      ? clearedHeader
      : [clearedHeader]) as string[]
    expect(cleared.some(c => c.startsWith('hb-refresh=') && c.includes('Max-Age=0'))).toBe(true)
    expect(cleared.some(c => c.startsWith('hb-session='))).toBe(false)

    // Clearing the browser cookie is not sufficient if a copy was captured.
    // Logout must revoke the server-side session represented by that cookie.
    const replayed = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: cookieValue },
    })
    expect(replayed.statusCode).toBe(401)
  })

  it('rejects a refresh cookie issued before a password change', async () => {
    const login = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })
    const header = login.headers['set-cookie']
    const setCookies = (Array.isArray(header)
      ? header
      : [header]) as string[]
    const staleCookie = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

    await authService.updateOwnPassword('admin', 'admin', 'changed-password')

    const restored = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: staleCookie },
    })
    expect(restored.statusCode).toBe(401)
    expect(restored.json()).not.toHaveProperty('access_token')
  })

  it('rejects a refresh cookie issued before an admin reset the password', async () => {
    // The same trigger as changing your own password, but through the admin
    // route - the case a user relies on after losing control of an account
    const login = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })
    const header = login.headers['set-cookie']
    const setCookies = (Array.isArray(header)
      ? header
      : [header]) as string[]
    const staleCookie = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

    const adminUser = (await authService.getUsers()).find(x => x.username === 'admin')!
    await authService.updateUser(adminUser.id, {
      username: 'admin',
      name: adminUser.name,
      admin: true,
      password: 'reset-by-an-admin',
    } as any)

    const restored = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: staleCookie },
    })
    expect(restored.statusCode).toBe(401)
    expect(restored.json()).not.toHaveProperty('access_token')
  })

  it('rejects a refresh cookie issued before 2fa was activated', async () => {
    // Turning 2FA on is the advised response to a weak password, so a cookie
    // captured beforehand must not survive it
    const login = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })
    const header = login.headers['set-cookie']
    const setCookies = (Array.isArray(header)
      ? header
      : [header]) as string[]
    const staleCookie = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

    await authService.setupOtp('admin')
    const secret = (await readJson(authFilePath)).find((x: any) => x.username === 'admin').otpSecret
    await authService.activateOtp('admin', await generate({ secret }))

    const restored = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: staleCookie },
    })
    expect(restored.statusCode).toBe(401)
    expect(restored.json()).not.toHaveProperty('access_token')
  })

  it('clears a rejected refresh cookie so the browser stops re-presenting it', async () => {
    // Without this the dead cookie comes back on every page load until its
    // Max-Age runs out, each time costing a 401 round trip
    const login = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })
    const header = login.headers['set-cookie']
    const setCookies = (Array.isArray(header)
      ? header
      : [header]) as string[]
    const staleCookie = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

    await authService.updateOwnPassword('admin', 'admin', 'changed-again')

    const restored = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: staleCookie },
    })
    expect(restored.statusCode).toBe(401)
    const cleared = ([restored.headers['set-cookie']].flat() as string[]).filter(Boolean)
    expect(cleared.some(c => c.startsWith('hb-refresh=') && c.includes('Max-Age=0'))).toBe(true)
  })

  it('sets no cookie at all on a session request that carried none', async () => {
    // The guard on the case above: clearing must react to a presented cookie,
    // not fire on every 401
    const restored = await app.inject({
      method: 'POST',
      path: '/auth/session',
    })
    expect(restored.statusCode).toBe(401)
    expect(restored.headers['set-cookie']).toBeUndefined()
  })

  /**
   * The absolute session lifetime.
   *
   * Every successful restore sets a fresh cookie with a full Max-Age, so one
   * request per window used to renew a session for ever. The cap bounds the
   * whole renewal chain from the original sign-in, not from the last refresh.
   */
  describe('the absolute session lifetime', () => {
    /** A refresh cookie signed the way a login would sign it. */
    function signUserCookie(overrides: Record<string, any> = {}) {
      const secretKey = configService.secrets.secretKey
      const token = jwt.sign({
        username: 'admin',
        name: 'Administrator',
        admin: true,
        instanceId: createHash('sha256').update(secretKey).digest('hex'),
        sessionVersion: 0,
        otpLegacySecret: false,
        ...overrides,
      }, secretKey, { expiresIn: '1m' })
      return `hb-refresh=${token}`
    }

    /** The bearer token from a cookie minted by `signUserCookie`. */
    function signUserToken(overrides: Record<string, any> = {}) {
      return signUserCookie(overrides).split('=').slice(1).join('=').split(';')[0]
    }

    /** The claims inside a minted access token. */
    function decode(accessToken: string): Record<string, any> {
      return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString())
    }

    const DAY = 24 * 60 * 60

    it('refuses to renew a session past its maximum age', async () => {
      const cookie = signUserCookie({ sessionStartedAt: Math.floor(Date.now() / 1000) - (31 * DAY) })

      const restored = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie },
      })

      expect(restored.statusCode).toBe(401)
      expect(restored.json()).not.toHaveProperty('access_token')
    })

    // #2978: the routine refresh lines are debug now, because they follow from
    // the user having a browser open rather than any decision. That trade only
    // holds if a REFUSED refresh is visible - before this, an account deleted,
    // demoted or with revoked credentials was turned away in silence, while the
    // successful refreshes announced themselves on every page load.
    it('warns when it refuses a refresh, and stays quiet when it allows one', async () => {
      // the app's own Logger, not Nest's - LoggerModule is @Global, so it
      // resolves from anywhere with strict off
      const logger = app.get(Logger, { strict: false })
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      const log = vi.spyOn(logger, 'log').mockImplementation(() => {})

      try {
        const stale = await app.inject({
          method: 'POST',
          path: '/auth/session',
          headers: {
            cookie: signUserCookie({ sessionStartedAt: Math.floor(Date.now() / 1000) - (31 * DAY) }),
          },
        })
        expect(stale.statusCode).toBe(401)
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Refused to refresh the session'))

        warn.mockClear()
        log.mockClear()

        const ok = await app.inject({
          method: 'POST',
          path: '/auth/session',
          headers: {
            cookie: signUserCookie({}),
          },
        })
        expect(ok.statusCode).toBe(201)
        // the successful path says nothing at info or above - that is the whole point
        expect(warn).not.toHaveBeenCalled()
        expect(log).not.toHaveBeenCalledWith(expect.stringContaining('refresh token'))
        expect(log).not.toHaveBeenCalledWith(expect.stringContaining('Restoring session'))
      } finally {
        warn.mockRestore()
        log.mockRestore()
      }
    })

    it('carries the start time forward unchanged on a refresh', async () => {
      // The one assertion that keeps the cap honest: if a refresh restamped
      // the start time, every refresh would reset the clock and the cap would
      // never be reached
      const startedAt = Math.floor(Date.now() / 1000) - DAY
      const cookie = signUserCookie({ sessionStartedAt: startedAt })

      const restored = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie },
      })

      expect(restored.statusCode).toBe(201)
      expect(decode(restored.json().access_token).sessionStartedAt).toBe(startedAt)
    })

    it('starts the clock at first refresh for a cookie minted before the cap existed', async () => {
      // Grandfathering: rejecting these outright would sign every user out on
      // upgrade. They gain the field on their next refresh instead
      const cookie = signUserCookie()

      const restored = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie },
      })

      expect(restored.statusCode).toBe(201)
      const claims = decode(restored.json().access_token)
      expect(claims.sessionStartedAt).toBeGreaterThan(Math.floor(Date.now() / 1000) - 60)
    })

    it('stamps the start time at login', async () => {
      const login = await app.inject({
        method: 'POST',
        path: '/auth/login',
        payload: { username: 'admin', password: 'admin' },
      })

      const claims = decode(login.json().access_token)
      expect(claims.sessionStartedAt).toBeGreaterThan(Math.floor(Date.now() / 1000) - 60)
    })

    // #2981: `refreshToken()` is the only reader of `sessionStartedAt`, so a
    // token past the cap is refused a renewal while every guarded route still
    // accepts it. That is what let the browser turn a refused refresh into an
    // account-wide logout the server then honoured. The fix for that is in the
    // interceptor and `refreshSession()`, covered by the ui specs; this pins
    // the server side it reacts to, so the asymmetry cannot be dropped without
    // a test saying so.
    it('accepts an over-age token at /auth/check while refusing to renew it', async () => {
      const overAge = signUserToken({ sessionStartedAt: Math.floor(Date.now() / 1000) - (31 * DAY) })

      const checked = await app.inject({
        method: 'GET',
        path: '/auth/check',
        headers: { authorization: `Bearer ${overAge}` },
      })
      expect(checked.statusCode).toBe(200)

      const refreshed = await app.inject({
        method: 'POST',
        path: '/auth/refresh',
        headers: { authorization: `Bearer ${overAge}` },
      })
      expect(refreshed.statusCode).toBe(401)
      expect(refreshed.json().message).toContain('maximum age')
    })
  })

  // #2981: the revocation is an auth.json write, and it used to run before the
  // Set-Cookie line - so a read-only card or a corrupted file turned logout
  // into a 500 with no Set-Cookie at all, and the user who clicked "log out"
  // was still signed in with nothing telling them otherwise.
  it('still clears the cookies when the revocation write fails', async () => {
    const login = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })
    const header = login.headers['set-cookie']
    const setCookies = (Array.isArray(header)
      ? header
      : [header]) as string[]
    const cookieValue = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

    const revoke = vi.spyOn(authService, 'revokeUserSessions')
      .mockRejectedValueOnce(new Error('EACCES: read-only file system'))
    try {
      const loggedOut = await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `Bearer ${login.json().access_token}` },
      })

      // The browser-side half of logout must survive the disk failure: the
      // response carries the cleared cookie, and does not surface as an error.
      expect(loggedOut.statusCode).toBe(201)
      const clearedHeader = loggedOut.headers['set-cookie']
      const cleared = (Array.isArray(clearedHeader)
        ? clearedHeader
        : [clearedHeader]) as string[]
      expect(cleared.some(c => c.startsWith('hb-refresh=') && c.includes('Max-Age=0'))).toBe(true)

      // Honest about the limit: with the write lost, the server-side session
      // could not be revoked, so a captured copy of the cookie still restores.
      // That is exactly why the error log above tells the user to log out again
      // once the storage is fixed.
      const replayed = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: cookieValue },
      })
      expect(replayed.statusCode).toBe(201)
    } finally {
      revoke.mockRestore()
    }
  })

  // The UI's Log Out button, the inactivity timer and refused refreshes all log
  // out with scope 'local' (#3169): it clears this browser's cookies and touches
  // nothing else, so the user's other devices stay signed in. A logout with no
  // scope (older UIs) or 'everywhere' (Log Out All Devices) is account-wide.
  it('keeps other sessions alive when the logout is scoped to this browser', async () => {
    const login = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })
    const header = login.headers['set-cookie']
    const setCookies = (Array.isArray(header)
      ? header
      : [header]) as string[]
    const cookieValue = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

    const local = await app.inject({
      method: 'POST',
      path: '/auth/logout',
      payload: { scope: 'local' },
      headers: { authorization: `Bearer ${login.json().access_token}` },
    })

    // this browser is signed out...
    expect(local.statusCode).toBe(201)
    const clearedHeader = local.headers['set-cookie']
    const cleared = (Array.isArray(clearedHeader)
      ? clearedHeader
      : [clearedHeader]) as string[]
    expect(cleared.some(c => c.startsWith('hb-refresh=') && c.includes('Max-Age=0'))).toBe(true)

    // ...and the other device's copy of the session still works, because
    // nobody asked for an account-wide revocation
    const otherDevice = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: cookieValue },
    })
    expect(otherDevice.statusCode).toBe(201)

    // a logout with no scope, as older UIs send, is the account-wide one
    const full = await app.inject({
      method: 'POST',
      path: '/auth/logout',
      headers: { authorization: `Bearer ${otherDevice.json().access_token}` },
    })
    expect(full.statusCode).toBe(201)
    const replayed = await app.inject({
      method: 'POST',
      path: '/auth/session',
      headers: { cookie: cookieValue },
    })
    expect(replayed.statusCode).toBe(401)
  })

  // Log Out All Devices (#3169): one device asks, and every other device's
  // session ends with it
  it('ends every device\'s session when the logout is scoped everywhere', async () => {
    async function signIn() {
      const login = await app.inject({
        method: 'POST',
        path: '/auth/login',
        payload: { username: 'admin', password: 'admin' },
      })
      const header = login.headers['set-cookie']
      const setCookies = (Array.isArray(header)
        ? header
        : [header]) as string[]
      return {
        token: login.json().access_token as string,
        cookie: setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0],
      }
    }
    const laptop = await signIn()
    const phone = await signIn()

    const loggedOut = await app.inject({
      method: 'POST',
      path: '/auth/logout',
      payload: { scope: 'everywhere' },
      headers: { authorization: `Bearer ${laptop.token}` },
    })
    expect(loggedOut.statusCode).toBe(201)

    for (const device of [laptop, phone]) {
      const restored = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: device.cookie },
      })
      expect(restored.statusCode).toBe(401)
    }
  })

  it('clears session cookies when logout receives an invalid bearer token', async () => {
    const loggedOut = await app.inject({
      method: 'POST',
      path: '/auth/logout',
      headers: { authorization: 'Bearer invalid-token' },
    })
    const setCookie = loggedOut.headers['set-cookie']
    const cleared = (Array.isArray(setCookie)
      ? setCookie
      : [setCookie]) as string[]

    expect(loggedOut.statusCode).toBe(201)
    expect(cleared.some(cookie => cookie.startsWith('hb-refresh=') && cookie.includes('Max-Age=0'))).toBe(true)
  })

  it('locks out repeated failed logins', async () => {
    // A bogus username keeps this isolated from the admin account other tests
    // use. 11 attempts = the 10-failure threshold plus one that trips the lockout.
    let last: any
    for (let i = 0; i < 11; i++) {
      last = await authService.authenticate('bruteforce', 'wrong-password').catch((e: any) => e)
    }

    // The attempt past the threshold is rejected before any password work with 429.
    expect(last).toBeInstanceOf(HttpException)
    expect(last.getStatus()).toBe(429)
  })

  it('POST /auth/login (missing password)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
      },
    })

    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('password should not be null or undefined')
    expect(res.json()).not.toHaveProperty('access_token')
  })

  it('POST /auth/login (missing username)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        password: 'admin',
      },
    })

    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('username should not be null or undefined')
    expect(res.json()).not.toHaveProperty('access_token')
  })

  it.each([
    [
      'username',
      {
        username: 'a'.repeat(256),
        password: 'admin',
      },
    ],
    [
      'password',
      {
        username: 'admin',
        password: 'a'.repeat(1025),
      },
    ],
    [
      'otp',
      {
        username: 'admin',
        password: 'admin',
        otp: '1'.repeat(17),
      },
    ],
  ])('POST /auth/login (a %s far longer than any real one)', async (field, payload) => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload,
    })

    expect(res.statusCode).toBe(400)
    expect(res.body).toContain(`${field} must be shorter than or equal to`)
    expect(res.json()).not.toHaveProperty('access_token')
  })

  it('POST /auth/login (a password of the longest length allowed is still checked)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'a'.repeat(1024),
      },
    })

    // Wrong, not refused for its length
    expect(res.statusCode).toBe(403)
  })

  it('POST /auth/noauth (auth enabled)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/noauth',
    })

    expect(res.statusCode).toBe(401)
    expect(res.json()).not.toHaveProperty('access_token')
  })

  it('POST /auth/noauth (auth disabled)', async () => {
    // Set auth mode to none
    const thisConfigService: ConfigService = app.get(ConfigService)
    thisConfigService.ui.auth = 'none'

    const res = await app.inject({
      method: 'POST',
      path: '/auth/noauth',
    })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toHaveProperty('access_token')
    const cookies = Array.isArray(res.headers['set-cookie'])
      ? res.headers['set-cookie']
      : [res.headers['set-cookie']]
    expect(cookies.some(cookie => cookie?.startsWith('hb-refresh='))).toBe(true)
    expect(cookies.some(cookie => cookie?.startsWith('hb-session='))).toBe(false)
  })

  it('POST /auth/noauth (auth disabled, no admin user)', async () => {
    // Set auth mode to none
    const thisConfigService: ConfigService = app.get(ConfigService)
    thisConfigService.ui.auth = 'none'

    // A users file with no admin. The setup wizard is open then, and there is nobody to sign in as
    const users: object[] = await readJson(authFilePath)
    await writeJson(authFilePath, users.map(user => ({ ...user, admin: false })))

    const res = await app.inject({
      method: 'POST',
      path: '/auth/noauth',
    })

    expect(res.statusCode).toBe(401)
    expect(res.json()).not.toHaveProperty('access_token')
  })

  describe('POST /auth/noauth and the host name of the request', () => {
    let thisConfigService: ConfigService

    beforeEach(() => {
      thisConfigService = app.get(ConfigService)
      thisConfigService.ui.auth = 'none'
      thisConfigService.ui.proxyHost = 'home.example.com:8443'
    })

    afterEach(() => {
      delete thisConfigService.ui.proxyHost
    })

    const tokenAt = (host: string) => app.inject({
      method: 'POST',
      path: '/auth/noauth',
      headers: { host },
    })

    it.each([
      ['an ip address', '192.168.1.10:8581'],
      ['an ipv6 address', '[fe80::1]:8581'],
      ['a name that only exists on a network', 'homebridge.local:8581'],
      ['a name with no dot', 'raspberrypi:8581'],
      ['the name set as the proxy host', 'home.example.com'],
    ])('gives the token when the ui is opened at %s', async (_label, host) => {
      const res = await tokenAt(host)

      expect(res.statusCode).toBe(201)
      expect(res.json()).toHaveProperty('access_token')
    })

    it('gives no token under a host name from the internet, which is how another web page would ask', async () => {
      // DNS rebinding: a page at a name of the attacker, which now points at this server
      const warn = vi.spyOn(app.get(Logger), 'warn').mockImplementation(() => {})

      const res = await tokenAt('evil.example.net:8581')
      await tokenAt('evil.example.net:8581')

      expect(res.statusCode).toBe(403)
      expect(res.json()).not.toHaveProperty('access_token')
      expect(res.json().message).toContain('evil.example.net:8581')
      // The name on its own as well: the UI puts it in its own text, in the language of the user
      expect(res.json().refusedHost).toBe('evil.example.net:8581')
      expect(res.json().statusCode).toBe(403)
      expect(res.headers['set-cookie']).toBeUndefined()
      // Said once in the log, however often the page asks
      expect(warn.mock.calls.filter(([line]) => String(line).includes('evil.example.net'))).toHaveLength(1)
    })

    it('does not take a name that only ends like the proxy host', async () => {
      expect((await tokenAt('evilhome.example.com')).statusCode).toBe(403)
      expect((await tokenAt('home.example.com.evil.net')).statusCode).toBe(403)
    })
  })

  it('GET /auth/check (valid token)', async () => {
    const accessToken = (await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'admin',
      },
    })).json().access_token

    const res = await app.inject({
      method: 'GET',
      path: '/auth/check',
      headers: {
        authorization: `bearer ${accessToken}`,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().status).toBe('OK')
  })

  it('GET /auth/check (invalid token)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/auth/check',
      headers: {
        authorization: 'bearer xxxxxxxx',
      },
    })

    expect(res.statusCode).toBe(401)
  })

  it('GET /auth/settings', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/auth/settings',
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().env.homebridgeInstanceName).toBe('Homebridge Test')
  })

  it('GET /auth/settings (authenticated - no passphrase leaked)', async () => {
    const accessToken = (await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'admin',
      },
    })).json().access_token

    const res = await app.inject({
      method: 'GET',
      path: '/auth/settings',
      headers: {
        authorization: `bearer ${accessToken}`,
      },
    })

    expect(res.statusCode).toBe(200)
    // SSL settings should not expose passphrase value
    const ssl = res.json().env.ssl ?? {}
    expect(ssl).not.toHaveProperty('passphrase')
  })

  it('GET /auth/settings (unauthenticated - exposes temperatureUnits for plugins)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/auth/settings',
    })

    expect(res.statusCode).toBe(200)
    expect(['c', 'f']).toContain(res.json().env.temperatureUnits)
  })

  it('GET /auth/settings (unauthenticated - hasInstalledPlugins absent)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/auth/settings',
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().env).not.toHaveProperty('hasInstalledPlugins')
  })

  // ⚠️ Pins the asymmetry that the UI has to work around: these keys are only
  // sent to an authorised caller. SettingsService fetches settings once from its
  // own constructor, before the access token exists, so AuthService.loadToken()
  // has to fetch them a second time once it has one. Without that, the whole
  // session runs on the unauthenticated subset and `enableAccessories` reads as
  // undefined — the accessories page then tells users to enable insecure mode
  // when it is already on.
  it('GET /auth/settings (authorised-only keys are withheld when unauthenticated)', async () => {
    const authorisedOnly = ['enableAccessories', 'enableTerminalAccess', 'restrictLogsToAdmins']

    const anonymous = await app.inject({ method: 'GET', path: '/auth/settings' })
    expect(anonymous.statusCode).toBe(200)
    for (const key of authorisedOnly) {
      expect(anonymous.json().env).not.toHaveProperty(key)
    }

    const accessToken = (await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: { username: 'admin', password: 'admin' },
    })).json().access_token

    const authorised = await app.inject({
      method: 'GET',
      path: '/auth/settings',
      headers: { authorization: `bearer ${accessToken}` },
    })
    expect(authorised.statusCode).toBe(200)
    for (const key of authorisedOnly) {
      expect(authorised.json().env).toHaveProperty(key)
    }
  })

  it('GET /auth/settings (admin page settings are only sent to an admin)', async () => {
    await authService.addUser({
      name: 'Settings',
      username: 'settings-guest',
      password: 'settings-guest',
      admin: false,
    } as any)
    const settingsFor = async (username?: string) => {
      const headers = username
        ? { authorization: `bearer ${(await app.inject({
            method: 'POST',
            path: '/auth/login',
            payload: { username, password: username },
          })).json().access_token}` }
        : {}
      return (await app.inject({ method: 'GET', path: '/auth/settings', headers })).json()
    }

    const [admin, guest, anonymous] = [await settingsFor('admin'), await settingsFor('settings-guest'), await settingsFor()]

    for (const key of ['scheduledBackupPath', 'ssl', 'linux']) {
      expect(admin.env).toHaveProperty(key)
      expect(guest.env).not.toHaveProperty(key)
      expect(anonymous.env).not.toHaveProperty(key)
    }
    for (const key of ['host', 'proxyHost']) {
      expect(admin).toHaveProperty(key)
      expect(guest).not.toHaveProperty(key)
      expect(anonymous).not.toHaveProperty(key)
    }
    expect(admin.env.accessoryControl).toHaveProperty('instanceBlacklist')
    expect(guest.env.accessoryControl).not.toHaveProperty('instanceBlacklist')

    // what the pages open to every user need is still there
    for (const key of [
      'enableAccessories',
      'restrictLogsToAdmins',
      'plugins',
      'terminal',
    ]) {
      expect(guest.env).toHaveProperty(key)
    }
  })

  it('GET /auth/settings (authenticated - exposes hasInstalledPlugins)', async () => {
    const accessToken = (await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'admin',
      },
    })).json().access_token

    // /auth/settings only reads the flag from the warm installed-plugins
    // cache and never triggers the scan inline (it must not block the
    // bootstrap/login path). Warm the cache first so the flag is exposed.
    await app.get(PluginsService, { strict: false }).getInstalledPlugins()

    const res = await app.inject({
      method: 'GET',
      path: '/auth/settings',
      headers: {
        authorization: `bearer ${accessToken}`,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(typeof res.json().env.hasInstalledPlugins).toBe('boolean')
  })

  it('POST /auth/refresh (valid token)', async () => {
    const accessToken = (await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'admin',
      },
    })).json().access_token

    const res = await app.inject({
      method: 'POST',
      path: '/auth/refresh',
      headers: {
        authorization: `bearer ${accessToken}`,
      },
    })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toHaveProperty('access_token')
    expect(res.json()).toHaveProperty('token_type', 'Bearer')
    expect(res.json()).toHaveProperty('expires_in')
    // Verify the token is valid (length and structure) - JWT uses base64url which includes - and _ chars
    expect(res.json().access_token).toMatch(RE_JWT)

    const cookies = Array.isArray(res.headers['set-cookie'])
      ? res.headers['set-cookie']
      : [res.headers['set-cookie']]
    expect(cookies.some(cookie => cookie?.startsWith('hb-refresh='))).toBe(true)
    expect(cookies.some(cookie => cookie?.startsWith('hb-session='))).toBe(false)
  })

  it('POST /auth/refresh (invalid token)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/refresh',
      headers: {
        authorization: 'bearer invalid-token',
      },
    })

    expect(res.statusCode).toBe(401)
  })

  it('setup-wizard token is rejected once setup wizard completes', async () => {
    // Mint a wizard token (allowed only while setup is incomplete).
    configService.setupWizardComplete = false
    const wizardToken = (await authService.generateSetupWizardToken()).access_token
    configService.setupWizardComplete = true

    const res = await app.inject({
      method: 'GET',
      path: '/auth/check',
      headers: {
        authorization: `bearer ${wizardToken}`,
      },
    })

    expect(res.statusCode).toBe(401)
  })

  /**
   * Service tokens: a plugin on this machine reads the secret key out of
   * `.uix-secrets` and signs a token for itself rather than logging in as a
   * person. homebridge-updater does exactly this, and stopped working when
   * token revocation started checking the username against the auth file.
   */
  describe('service tokens', () => {
    const signServiceToken = (overrides: Record<string, any> = {}, expiresIn: string | number = '1m') => {
      const secretKey = configService.secrets.secretKey
      return jwt.sign({
        username: '@homebridge-plugins/homebridge-updater',
        name: '@homebridge-plugins/homebridge-updater',
        service: '@homebridge-plugins/homebridge-updater',
        admin: true,
        instanceId: createHash('sha256').update(secretKey).digest('hex'),
        ...overrides,
      }, secretKey, { expiresIn } as any)
    }

    const check = async (token: string) => await app.inject({
      method: 'GET',
      path: '/auth/check',
      headers: { authorization: `bearer ${token}` },
    })

    it('accepts a token that declares itself, with no user record behind it', async () => {
      const res = await check(signServiceToken())
      expect(res.statusCode).toBe(200)
    })

    it('does not exchange a service token for a user session', async () => {
      const token = signServiceToken({ username: 'admin', name: 'Administrator' })
      const res = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: `hb-refresh=${token}` },
      })

      expect(res.statusCode).toBe(401)
      expect(res.json()).not.toHaveProperty('access_token')
    })

    /**
     * A service token's `username` is whatever the minting program typed - no
     * user record is ever looked up for it, by design, because the token stands
     * for a program rather than a person. So nothing on this endpoint may treat
     * that name as an account, or any plugin able to read `.uix-secrets` could
     * name an administrator and act on their behalf.
     */
    it('does not revoke a person\'s sessions when a service token names them', async () => {
      const login = await app.inject({
        method: 'POST',
        path: '/auth/login',
        payload: { username: 'admin', password: 'admin' },
      })
      const header = login.headers['set-cookie']
      const setCookies = (Array.isArray(header)
        ? header
        : [header]) as string[]
      const cookieValue = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

      const loggedOut = await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `Bearer ${signServiceToken({ username: 'admin', name: 'Administrator' })}` },
      })
      expect(loggedOut.statusCode).toBe(201)

      // The administrator was never asked to log out, so their session stands.
      // Without the guard this cookie is dead, and every browser they use is
      // signed out by a plugin they never interacted with.
      const restored = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: cookieValue },
      })
      expect(restored.statusCode).toBe(201)
      expect(restored.json()).toHaveProperty('access_token')
    })

    /**
     * Logout deliberately reads expired tokens as well, so that a plugin ui
     * ticket still gets cleaned up after the token behind it has run out. An
     * expired token cannot reach session revocation, so the only thing it can
     * act on is tickets - and it must not be able to act on someone else's.
     *
     * The observable is the response's cookies: every ticket that logout
     * revokes adds an `hb-plugin-ui=` cookie cleared for that plugin's path.
     */
    it('does not clear a person\'s plugin ui tickets when an expired service token names them', async () => {
      const tickets = app.get(PluginsSettingsUiTicketService)
      tickets.issueAssetSession('homebridge-mock-plugin', 'admin', 'http://localhost')

      const loggedOut = await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `Bearer ${signServiceToken({ username: 'admin' }, -10)}` },
      })
      expect(loggedOut.statusCode).toBe(201)

      const header = loggedOut.headers['set-cookie']
      const cleared = (Array.isArray(header)
        ? header
        : [header]) as string[]
      expect(cleared.some(c => c.startsWith('hb-plugin-ui='))).toBe(false)
    })

    it('still clears them for a person whose own token has expired', async () => {
      // The guard above must not cost the fallback the job it exists to do.
      const secretKey = configService.secrets.secretKey
      const expiredUserToken = jwt.sign({
        username: 'admin',
        name: 'Administrator',
        admin: true,
        instanceId: createHash('sha256').update(secretKey).digest('hex'),
      }, secretKey, { expiresIn: -10 } as any)

      const tickets = app.get(PluginsSettingsUiTicketService)
      tickets.issueAssetSession('homebridge-mock-plugin', 'admin', 'http://localhost')

      const loggedOut = await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `Bearer ${expiredUserToken}` },
      })

      const header = loggedOut.headers['set-cookie']
      const cleared = (Array.isArray(header)
        ? header
        : [header]) as string[]
      expect(cleared.some(c => c.startsWith('hb-plugin-ui='))).toBe(true)
    })

    it('still lets a person log themselves out', async () => {
      // The guard above must not cost a real user their own logout.
      const login = await app.inject({
        method: 'POST',
        path: '/auth/login',
        payload: { username: 'admin', password: 'admin' },
      })
      const header = login.headers['set-cookie']
      const setCookies = (Array.isArray(header)
        ? header
        : [header]) as string[]
      const cookieValue = setCookies.find(c => c.startsWith('hb-refresh='))!.split(';')[0]

      await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `Bearer ${login.json().access_token}` },
      })

      const replayed = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: cookieValue },
      })
      expect(replayed.statusCode).toBe(401)
    })

    it('rejects one whose service claim names nobody', async () => {
      expect((await check(signServiceToken({ service: '' }))).statusCode).toBe(401)
      expect((await check(signServiceToken({ service: '   ' }))).statusCode).toBe(401)
      expect((await check(signServiceToken({ service: 42 }))).statusCode).toBe(401)
    })

    it('rejects one that stays valid for longer than the maximum', async () => {
      expect((await check(signServiceToken({}, '5m'))).statusCode).toBe(200)
      expect((await check(signServiceToken({}, '6m'))).statusCode).toBe(401)
      expect((await check(signServiceToken({}, '8h'))).statusCode).toBe(401)
    })

    it('rejects one with no expiry to bound', async () => {
      const secretKey = configService.secrets.secretKey
      const token = jwt.sign({
        service: 'no-expiry',
        admin: true,
        instanceId: createHash('sha256').update(secretKey).digest('hex'),
      }, secretKey)

      expect((await check(token)).statusCode).toBe(401)
    })

    it('rejects one minted for a different instance', async () => {
      expect((await check(signServiceToken({ instanceId: 'someone-elses-instance' }))).statusCode).toBe(401)
    })

    /**
     * The point of the whole design: a deleted user's token must not become
     * valid again just because their username no longer resolves. Only a
     * token that says it is a service gets the exemption.
     */
    it('still rejects an unknown user that has not declared itself a service', async () => {
      const secretKey = configService.secrets.secretKey
      const token = jwt.sign({
        username: 'deleted-admin',
        name: 'deleted-admin',
        admin: true,
        instanceId: createHash('sha256').update(secretKey).digest('hex'),
      }, secretKey, { expiresIn: '1m' })

      expect((await check(token)).statusCode).toBe(401)
    })
  })

  it('WsGuard rejects + disconnects when the handshake token is missing', async () => {
    const disconnect = vi.fn()
    const context: any = {
      switchToWs: () => ({
        getClient: () => ({
          handshake: { query: {} },
          disconnect,
        }),
      }),
    }
    const guard = app.get(WsGuard)
    await expect(guard.canActivate(context)).rejects.toThrow(WsException)
    expect(disconnect).toHaveBeenCalled()
  })

  it('WsGuard rejects + disconnects when the handshake token is malformed', async () => {
    const disconnect = vi.fn()
    const context: any = {
      switchToWs: () => ({
        getClient: () => ({
          handshake: {
            query: { token: 'not.a.valid.jwt' },
          },
          disconnect,
        }),
      }),
    }
    const guard = app.get(WsGuard)
    await expect(guard.canActivate(context)).rejects.toThrow(WsException)
    expect(disconnect).toHaveBeenCalled()
  })

  it('WsGuard rejects + disconnects an expired token', async () => {
    const jwt = await import('jsonwebtoken')
    const expiredToken = jwt.sign(
      {
        username: 'admin',
        name: 'admin',
        admin: true,
        instanceId: configService.instanceId,
        iat: Math.floor(Date.now() / 1000) - 3600,
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      configService.secrets.secretKey,
    )
    const disconnect = vi.fn()
    const context: any = {
      switchToWs: () => ({
        getClient: () => ({
          handshake: {
            query: { token: expiredToken },
          },
          disconnect,
        }),
      }),
    }
    const guard = app.get(WsGuard)
    await expect(guard.canActivate(context)).rejects.toThrow(WsException)
    expect(disconnect).toHaveBeenCalled()
  })

  it('WsAdminGuard rejects a non-admin user even with a valid token', async () => {
    // The user has to exist in the auth file: a token naming a user who is not
    // there is now rejected outright rather than returning false.
    await authService.addUser({
      name: 'Someone',
      username: 'someone',
      password: 'someone-pw',
      admin: false,
    } as any)

    const jwt = await import('jsonwebtoken')
    const { sessionVersion } = (await readJson(authFilePath)).find((u: any) => u.username === 'someone')
    const nonAdminToken = jwt.sign(
      {
        username: 'someone',
        name: 'Someone',
        admin: false,
        instanceId: configService.instanceId,
        sessionVersion,
      },
      configService.secrets.secretKey,
    )
    const disconnect = vi.fn()
    const context: any = {
      switchToWs: () => ({
        getClient: () => ({
          handshake: {
            query: { token: nonAdminToken },
          },
          disconnect,
        }),
      }),
    }
    const guard = app.get(WsAdminGuard)
    expect(await guard.canActivate(context)).toBe(false)
  })

  it('WsGuard accepts a token from the handshake auth payload', async () => {
    // Clients send the token in `auth` so it does not end up in the URL (and
    // therefore in proxy and access logs). The `query` form is still accepted
    // for a browser running a pre-upgrade bundle, which the other guard tests
    // above exercise.
    const token = (await authService.signIn('admin', 'admin')).access_token
    const disconnect = vi.fn()
    const context: any = {
      switchToWs: () => ({
        getClient: () => ({
          handshake: {
            auth: { token },
            query: {},
          },
          disconnect,
        }),
      }),
    }

    expect(await app.get(WsGuard).canActivate(context)).toBe(true)
    expect(disconnect).not.toHaveBeenCalled()
  })

  it('WsGuard records the user it verified on the socket, for handlers that act for that user', async () => {
    const token = (await authService.signIn('admin', 'admin')).access_token
    const client: any = {
      handshake: {
        auth: { token },
      },
      disconnect: vi.fn(),
    }
    const context: any = {
      switchToWs: () => ({
        getClient: () => client,
      }),
    }

    expect(await app.get(WsGuard).canActivate(context)).toBe(true)
    expect(client.data.user).toEqual({ username: 'admin', admin: true })
  })

  it('WsLogGuard follows the restrictLogsToAdmins setting', async () => {
    await authService.addUser({
      name: 'Log Reader',
      username: 'log-reader',
      password: 'log-reader-pw',
      admin: false,
    } as any)
    const nonAdmin = (await authService.signIn('log-reader', 'log-reader-pw')).access_token
    const admin = (await authService.signIn('admin', 'admin')).access_token

    const contextFor = (token: string) => ({
      switchToWs: () => ({
        getClient: () => ({
          handshake: {
            auth: { token },
          },
          disconnect: vi.fn(),
        }),
      }),
    }) as any

    const guard = app.get(WsLogGuard)

    // Default: the log is readable by any signed-in user, which is the
    // long-standing behaviour and must not change on upgrade.
    configService.restrictLogsToAdmins = false
    expect(await guard.canActivate(contextFor(nonAdmin))).toBe(true)
    expect(await guard.canActivate(contextFor(admin))).toBe(true)

    // Restricted: administrators only.
    configService.restrictLogsToAdmins = true
    expect(await guard.canActivate(contextFor(nonAdmin))).toBe(false)
    expect(await guard.canActivate(contextFor(admin))).toBe(true)

    configService.restrictLogsToAdmins = false
  })

  it('WsGuard disconnects setup-wizard token once setup wizard completes', async () => {
    configService.setupWizardComplete = false
    const wizardToken = (await authService.generateSetupWizardToken()).access_token
    configService.setupWizardComplete = true

    const disconnect = vi.fn()
    const context: any = {
      switchToWs: () => ({
        getClient: () => ({
          handshake: {
            query: { token: wizardToken },
          },
          disconnect,
        }),
      }),
    }

    const guard = app.get(WsGuard)
    await expect(guard.canActivate(context)).rejects.toThrow(WsException)
    expect(disconnect).toHaveBeenCalled()
  })

  it('POST /auth/refresh (no token)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/auth/refresh',
    })

    expect(res.statusCode).toBe(401)
  })

  it('addUser: parallel adds get distinct ids and no usernames are lost', async () => {
    // Without per-path serialisation both addUser() calls would read
    // the same baseline auth.json, derive the same next id, and the
    // second write would clobber the first.
    const users = await authService.getUsers()
    const baseline = users.length

    const results = await Promise.all([
      authService.addUser({
        name: 'Race A',
        username: 'race-add-a',
        password: 'race-pw-a',
        admin: false,
      } as any),
      authService.addUser({
        name: 'Race B',
        username: 'race-add-b',
        password: 'race-pw-b',
        admin: false,
      } as any),
    ])

    expect(results[0].id).not.toBe(results[1].id)

    const after = await authService.getUsers()
    expect(after.length).toBe(baseline + 2)
    expect(after.find(u => u.username === 'race-add-a')).toBeDefined()
    expect(after.find(u => u.username === 'race-add-b')).toBeDefined()
    const ids = after.map(u => u.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('verifyOtpToken: parallel duplicate codes can only succeed once', async () => {
    // Two parallel requests with the same captured TOTP code must not
    // both authenticate — the cache slot has to be reserved before
    // awaiting verify(), not after.
    const otpSecret = generateSecret()
    const user = {
      id: 99,
      username: 'otp-race-test',
      name: 'OTP Race',
      admin: false,
      otpActive: true,
      otpSecret,
    }

    const code = await generate({ secret: otpSecret })

    const [r1, r2] = await Promise.all([
      authService.verifyOtpToken(user as any, code),
      authService.verifyOtpToken(user as any, code),
    ])

    expect([r1, r2].filter(Boolean)).toHaveLength(1)
  })

  /**
   * Tokens are signed with HS256, so every check accepts HS256 only. jsonwebtoken accepts every HMAC algorithm
   * when it is given no list, so a token signed with HS384 or HS512 and the same secret was accepted as well
   * (#3154). The socket guards are covered in ws-guards-algorithm.e2e-spec.ts.
   */
  describe('a token signed with another algorithm', () => {
    /**
     * The claims of a real session, signed again with the same secret.
     * @param algorithm - the algorithm to sign with
     * @param expiresIn - seconds until it expires (negative for one that has expired)
     */
    async function resigned(algorithm: jwt.Algorithm, expiresIn = 600) {
      const login = await app.inject({
        method: 'POST',
        path: '/auth/login',
        payload: { username: 'admin', password: 'admin' },
      })
      const claims = jwt.decode(login.json().access_token) as Record<string, unknown>
      delete claims.iat
      delete claims.exp
      return jwt.sign(claims, configService.secrets.secretKey, { algorithm, expiresIn })
    }

    it('signs sessions with HS256', async () => {
      const login = await app.inject({
        method: 'POST',
        path: '/auth/login',
        payload: { username: 'admin', password: 'admin' },
      })

      expect(jwt.decode(login.json().access_token, { complete: true })?.header.alg).toBe('HS256')
    })

    it('accepts the same claims signed again with HS256, so the checks below test the algorithm only', async () => {
      const res = await app.inject({
        method: 'GET',
        path: '/auth/check',
        headers: { authorization: `bearer ${await resigned('HS256')}` },
      })

      expect(res.statusCode).toBe(200)
    })

    it.each(['HS384', 'HS512'] as const)('refuses a %s token on the api', async (algorithm) => {
      const res = await app.inject({
        method: 'GET',
        path: '/auth/check',
        headers: { authorization: `bearer ${await resigned(algorithm)}` },
      })

      expect(res.statusCode).toBe(401)
    })

    it('restores nothing from an HS512 session cookie', async () => {
      const res = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: `hb-refresh=${await resigned('HS512')}` },
      })

      expect(res.statusCode).toBe(401)
    })

    it('clears no plugin ui tickets for an expired HS512 token at logout', async () => {
      // The logout fallback reads expired tokens to clean up tickets, and must not read one signed another way.
      // An expired HS256 token does clear them: see 'still clears them for a person whose own token has expired'
      app.get(PluginsSettingsUiTicketService).issueAssetSession('homebridge-mock-plugin', 'admin', 'http://localhost')

      const loggedOut = await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `Bearer ${await resigned('HS512', -10)}` },
      })

      const header = loggedOut.headers['set-cookie']
      const cleared = (Array.isArray(header)
        ? header
        : [header]) as string[]
      expect(cleared.some(c => c.startsWith('hb-plugin-ui='))).toBe(false)
    })
  })

  describe('the wallpaper route (no login needed)', () => {
    const wallpaperFile = () => resolve(testStoragePath(), 'ui-wallpaper.png')

    afterEach(async () => {
      delete configService.ui.wallpaper
      configService.customWallpaperHash = undefined
      await remove(wallpaperFile())
    })

    it.each([
      'auth.json',
      '.uix-secrets',
      'config.json',
      '../config.json',
      '/etc/hosts',
      'persist/x.png',
      '..\\x.png',
    ])(
      'never serves a wallpaper set to %s',
      async (name) => {
        configService.ui.wallpaper = name
        configService.customWallpaperHash = 'abc.jpg'

        const res = await app.inject({ method: 'GET', path: '/auth/wallpaper/abc.jpg' })

        expect(res.statusCode).toBe(404)
        expect(res.body).not.toContain('password')
        expect(res.body).not.toContain('secretKey')
        expect(res.body).not.toContain('localhost')
      },
    )

    it('answers 404, not 500, when no wallpaper is set', async () => {
      const res = await app.inject({ method: 'GET', path: '/auth/wallpaper/abc.jpg' })
      expect(res.statusCode).toBe(404)
    })

    it('serves the uploaded wallpaper for the current hash only', async () => {
      await copy(resolve(__dirname, '../mocks/persist/wallpaper.png'), wallpaperFile())
      configService.ui.wallpaper = 'ui-wallpaper.png'
      configService.customWallpaperHash = 'abc.jpg'

      const ok = await app.inject({ method: 'GET', path: '/auth/wallpaper/abc.jpg' })
      expect(ok.statusCode).toBe(200)
      expect(ok.rawPayload.length).toBeGreaterThan(0)

      const old = await app.inject({ method: 'GET', path: '/auth/wallpaper/old.jpg' })
      expect(old.statusCode).toBe(404)
    })

    it('accepts the name an upload with no file extension is saved as, and the other jpeg extensions', () => {
      // Regression: an upload named `photo` is saved as `ui-wallpaper`, which the new check refused, so that
      // wallpaper (and every existing install set to it) stopped showing
      expect(configService.getWallpaperPath('ui-wallpaper')).toBe(resolve(testStoragePath(), 'ui-wallpaper'))
      expect(configService.getWallpaperPath('photo.jfif')).toBe(resolve(testStoragePath(), 'photo.jfif'))
      expect(configService.getWallpaperPath('ui-wallpaper-x')).toBeUndefined()
    })

    it('accepts only a plain image file name in the storage folder', () => {
      expect(configService.getWallpaperPath('ui-wallpaper.jpg')).toBe(resolve(testStoragePath(), 'ui-wallpaper.jpg'))
      expect(configService.getWallpaperPath('my-photo.JPEG')).toBe(resolve(testStoragePath(), 'my-photo.JPEG'))
      expect(configService.getWallpaperPath('auth.json')).toBeUndefined()
      expect(configService.getWallpaperPath('/tmp/x.png')).toBeUndefined()
      expect(configService.getWallpaperPath(42)).toBeUndefined()
      expect(configService.getWallpaperPath(undefined)).toBeUndefined()
    })
  })

  describe('the signing key file (.uix-secrets)', () => {
    afterEach(async () => {
      // Put back the key the running app signs with
      await writeJson(secretsFilePath, configService.secrets)
    })

    it.skipIf(process.platform === 'win32')('is created readable by its owner only', async () => {
      await remove(secretsFilePath)
      const fresh = new ConfigService()
      expect(fresh.secrets.secretKey).toMatch(/^[0-9a-f]{64}$/)
      expect((await stat(secretsFilePath)).mode & 0o777).toBe(0o600)
    })

    it.skipIf(process.platform === 'win32')('is made private when an older ui left it readable by everyone', async () => {
      await writeJson(secretsFilePath, {
        secretKey: 'a'.repeat(64),
      })
      await chmod(secretsFilePath, 0o644)
      const fresh = new ConfigService()
      expect(fresh.secrets.secretKey).toBe('a'.repeat(64))
      expect((await stat(secretsFilePath)).mode & 0o777).toBe(0o600)
    })

    it.skipIf(process.platform === 'win32')('is created private even when a temp file of the same process is left over', async () => {
      // Regression: the temp name was `.uix-secrets.tmp.<pid>`, and `mode` only applies to a new file, so a
      // leftover 0644 temp file (a crash, then the same pid again in Docker) gave the new key mode 0644
      const stale = `${secretsFilePath}.tmp.${process.pid}`
      await writeFile(stale, 'old')
      await chmod(stale, 0o644)
      await remove(secretsFilePath)
      try {
        const fresh = new ConfigService()
        expect(fresh.secrets.secretKey).toMatch(/^[0-9a-f]{64}$/)
        expect((await stat(secretsFilePath)).mode & 0o777).toBe(0o600)
      } finally {
        await remove(stale)
      }
    })

    it('is read once, so a config save never swaps the key the running ui signs with', async () => {
      const key = configService.secrets.secretKey
      const instanceId = configService.instanceId
      await writeJson(secretsFilePath, {
        secretKey: 'b'.repeat(64),
      })

      configService.parseConfig(await readJson(testConfigPath()))

      expect(configService.secrets.secretKey).toBe(key)
      expect(configService.instanceId).toBe(instanceId)
    })

    it('sets a file it can not read aside instead of overwriting it', async () => {
      const before = (await readdir(testStoragePath())).filter(f => f.startsWith('.uix-secrets.corrupt-'))
      await writeFile(secretsFilePath, '{ not json')
      const fresh = new ConfigService()
      const after = (await readdir(testStoragePath())).filter(f => f.startsWith('.uix-secrets.corrupt-'))
      const added = after.filter(f => !before.includes(f))
      expect(added).toHaveLength(1)
      expect(await readFile(resolve(testStoragePath(), added[0]), 'utf8')).toBe('{ not json')
      expect(fresh.secrets.secretKey).toMatch(/^[0-9a-f]{64}$/)
      await remove(resolve(testStoragePath(), added[0]))
    })
  })

  it('a token of a deleted user does not work for a new user given the same name', async () => {
    await authService.addUser({
      name: 'Bob',
      username: 'bob',
      password: 'bob-pw-1',
      admin: false,
    } as any)
    const oldToken = (await authService.signIn('bob', 'bob-pw-1')).access_token
    const oldPayload: any = jwt.decode(oldToken)
    const bob = (await readJson(authFilePath)).find((u: any) => u.username === 'bob')
    await authService.deleteUser(bob.id)

    await authService.addUser({
      name: 'Bob',
      username: 'bob',
      password: 'bob-pw-2',
      admin: false,
    } as any)

    expect(await authService.validateUser(oldPayload)).toBeFalsy()
  })

  it('the login lockout also holds for many wrong passwords sent at once', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, () => authService.authenticate('admin', 'wrong-password', undefined, '10.9.9.9')),
    )
    const statuses = results.map(r => (r.status === 'rejected'
      ? r.reason.getStatus?.()
      : 200))

    // At most 10 are checked; the rest are refused before the password is looked at
    expect(statuses.filter(status => status === 403).length).toBeLessThanOrEqual(10)
    expect(statuses.filter(status => status === 429).length).toBeGreaterThanOrEqual(20)
    ;(authService as any).loginFailureCache.flushAll()
  })

  it('hashes the password for an unknown username too, so the answer time does not show which names exist', async () => {
    const hash = vi.spyOn(authService as any, 'hashPassword')
    try {
      await expect(authService.authenticate('no-such-user', 'whatever', undefined, '10.8.8.8')).rejects.toThrow()
      expect(hash).toHaveBeenCalledOnce()
      expect(hash.mock.calls[0][2]).toBe(210000)
    } finally {
      hash.mockRestore()
      ;(authService as any).loginFailureCache.flushAll()
    }
  })

  it('checks at most two passwords at once, so made-up usernames can not fill the thread pool', async () => {
    // Regression: each unknown username does a full hash, and a new name each time is never locked out, so a
    // burst could keep every thread of Node's pool busy, which also holds up the ui's file reads and writes
    let running = 0
    let most = 0
    const hash = vi.spyOn(authService as any, 'hashPassword').mockImplementation(async () => {
      running++
      most = Math.max(most, running)
      await new Promise(resolve => setTimeout(resolve, 20))
      running--
      return 'ff'.repeat(64)
    })
    try {
      const logins = Array.from({ length: 8 }, (_, i) => authService.authenticate(`made-up-${i}`, 'x', undefined, '10.9.9.9'))
      const results = await Promise.allSettled(logins)

      expect(results.every(result => result.status === 'rejected')).toBe(true)
      expect(hash).toHaveBeenCalledTimes(8)
      expect(most).toBe(2)
    } finally {
      hash.mockRestore()
      ;(authService as any).loginFailureCache.flushAll()
    }
  })

  it.each([
    ['28800', 28800],
    [' 3600 ', 3600],
    ['abc', 28800],
    [-5, 28800],
  ])(
    'reads a session timeout of %j as %i seconds',
    async (value, seconds) => {
      const config = await readJson(testConfigPath())
      config.platforms.find((p: any) => p.platform === 'config').sessionTimeout = value
      const before = configService.ui.sessionTimeout
      try {
        configService.parseConfig(config)
        expect(configService.ui.sessionTimeout).toBe(seconds)
      } finally {
        configService.ui.sessionTimeout = before
      }
    },
  )

  describe('sockets of a session which has ended', () => {
    // The guards only run when a socket sends a message. What the server pushes afterwards (status updates,
    // the log) passes no guard, so a deleted user's open tab kept receiving until it closed.
    function socketFor(token: string) {
      const client: any = new EventEmitter()
      client.handshake = {
        auth: { token },
      }
      client.disconnect = vi.fn()
      const context: any = {
        switchToWs: () => ({
          getClient: () => client,
        }),
      }
      return { client, context }
    }

    async function addMember(username: string, admin = false) {
      const created: any = await authService.addUser({
        name: username,
        username,
        password: `${username}-pw`,
        admin,
      } as any)
      const { access_token } = await authService.signIn(username, `${username}-pw`)
      return { id: created.id as number, token: access_token as string }
    }

    it('closes the listening sockets of a deleted user, and no others', async () => {
      const member = await addMember('socket-member')
      const status = socketFor(member.token)
      const log = socketFor(member.token)
      const admin = socketFor((await authService.signIn('admin', 'admin')).access_token)

      configService.restrictLogsToAdmins = false
      expect(await app.get(WsGuard).canActivate(status.context)).toBe(true)
      expect(await app.get(WsLogGuard).canActivate(log.context)).toBe(true)
      expect(await app.get(WsGuard).canActivate(admin.context)).toBe(true)

      await authService.deleteUser(member.id)

      // the connection itself is closed (true), and with it every namespace the browser opened over it
      expect(status.client.disconnect).toHaveBeenCalledExactlyOnceWith(true)
      expect(log.client.disconnect).toHaveBeenCalledExactlyOnceWith(true)
      expect(admin.client.disconnect).not.toHaveBeenCalled()

      // a closed socket is forgotten: the next change to the users does not touch it again
      await addMember('socket-bystander')
      expect(status.client.disconnect).toHaveBeenCalledTimes(1)
      expect(admin.client.disconnect).not.toHaveBeenCalled()
    })

    it('closes the sockets of a user whose password an admin changed', async () => {
      const member = await addMember('socket-password')
      const socket = socketFor(member.token)
      expect(await app.get(WsGuard).canActivate(socket.context)).toBe(true)

      await authService.updateUser(member.id, { name: 'socket-password', username: 'socket-password', password: 'another-pw-123' } as any)

      expect(socket.client.disconnect).toHaveBeenCalledExactlyOnceWith(true)
    })

    it('closes the sockets of an administrator who was demoted', async () => {
      const member = await addMember('socket-admin', true)
      const socket = socketFor(member.token)
      expect(await app.get(WsAdminGuard).canActivate(socket.context)).toBe(true)

      await authService.updateUser(member.id, { name: 'socket-admin', username: 'socket-admin', admin: false } as any)

      expect(socket.client.disconnect).toHaveBeenCalledExactlyOnceWith(true)
    })

    it('closes the sockets of a user who logged out everywhere', async () => {
      const member = await addMember('socket-logout')
      const socket = socketFor(member.token)
      expect(await app.get(WsGuard).canActivate(socket.context)).toBe(true)

      await authService.revokeUserSessions('socket-logout')

      expect(socket.client.disconnect).toHaveBeenCalledExactlyOnceWith(true)
    })

    it('leaves a socket alone which has already closed by itself', async () => {
      const member = await addMember('socket-closed')
      const socket = socketFor(member.token)
      expect(await app.get(WsGuard).canActivate(socket.context)).toBe(true)

      socket.client.emit('disconnect')
      await authService.deleteUser(member.id)

      expect(socket.client.disconnect).not.toHaveBeenCalled()
    })
  })

  /**
   * A user set to never sign out: a wall tablet or kiosk screen that nobody is there to sign back in. Their token
   * does not run out and the 30-day renewal cap does not apply, but the session still ends the moment it is revoked.
   */
  describe('a user who never signs out', () => {
    const NEVER = 100 * 365 * 24 * 60 * 60
    const DAY = 24 * 60 * 60

    /** Turn the option on or off for the admin user, the way the users page would */
    async function setNeverExpires(value: boolean) {
      const admin = (await authService.getUsers(true)).find((user: any) => user.username === 'admin')!
      await authService.updateUser(admin.id!, { ...admin, sessionNeverExpires: value } as any)
    }

    async function login() {
      return app.inject({
        method: 'POST',
        path: '/auth/login',
        payload: { username: 'admin', password: 'admin' },
      })
    }

    function claimsOf(accessToken: string): Record<string, any> {
      return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString())
    }

    /** The claims a token was signed with, less its timestamps, ready to sign again */
    function resignable(accessToken: string): Record<string, any> {
      const claims = claimsOf(accessToken)
      delete claims.iat
      delete claims.exp
      return claims
    }

    function refreshCookieOf(res: any): string {
      const cookies = [res.headers['set-cookie']].flat() as string[]
      return cookies.find(cookie => cookie?.startsWith('hb-refresh='))!
    }

    async function check(accessToken: string) {
      return (await app.inject({
        method: 'GET',
        path: '/auth/check',
        headers: { authorization: `bearer ${accessToken}` },
      })).statusCode
    }

    it('gets a token that does not run out, and the longest cookie a browser will keep', async () => {
      await setNeverExpires(true)

      const res = await login()

      expect(res.statusCode).toBe(201)
      expect(res.json().expires_in).toBe(NEVER)
      const claims = claimsOf(res.json().access_token)
      expect(claims.sessionNeverExpires).toBe(true)
      expect(claims.exp - claims.iat).toBe(NEVER)
      // Chrome cuts every cookie to 400 days, so that is all the server asks for
      expect(refreshCookieOf(res)).toContain(`Max-Age=${400 * DAY}`)
    })

    it('leaves everyone else on the session timeout', async () => {
      const res = await login()

      expect(res.json().expires_in).toBe(configService.ui.sessionTimeout)
      const claims = claimsOf(res.json().access_token)
      expect(claims).not.toHaveProperty('sessionNeverExpires')
      expect(claims.exp - claims.iat).toBe(configService.ui.sessionTimeout)
      expect(refreshCookieOf(res)).toContain(`Max-Age=${configService.ui.sessionTimeout}`)
    })

    it('renews past the 30-day cap that ends everyone else\'s sessions', async () => {
      await setNeverExpires(true)
      const signed = resignable((await login()).json().access_token)
      const secretKey = configService.secrets.secretKey
      const token = jwt.sign({
        ...signed,
        sessionStartedAt: Math.floor(Date.now() / 1000) - (400 * DAY),
      }, secretKey, { expiresIn: '1m' })

      const restored = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: `hb-refresh=${token}` },
      })

      expect(restored.statusCode).toBe(201)
      expect(restored.json().expires_in).toBe(NEVER)
      expect(refreshCookieOf(restored)).toContain(`Max-Age=${400 * DAY}`)
    })

    it('ends every such session when the option is turned off', async () => {
      await setNeverExpires(true)
      const token = (await login()).json().access_token
      expect(await check(token)).toBe(200)

      await setNeverExpires(false)

      expect(await check(token)).toBe(401)
    })

    it('ends nothing when the option is turned on, and the next refresh picks it up', async () => {
      const token = (await login()).json().access_token

      await setNeverExpires(true)

      expect(await check(token)).toBe(200)
      const refreshed = await app.inject({
        method: 'POST',
        path: '/auth/refresh',
        headers: { authorization: `bearer ${token}` },
      })
      expect(refreshed.statusCode).toBe(201)
      expect(claimsOf(refreshed.json().access_token).sessionNeverExpires).toBe(true)
      expect(refreshed.json().expires_in).toBe(NEVER)
    })

    it('still ends when the password changes', async () => {
      await setNeverExpires(true)
      const token = (await login()).json().access_token
      const admin = (await authService.getUsers(true)).find((user: any) => user.username === 'admin')!

      await authService.updateUser(admin.id!, { ...admin, password: 'a-new-password' } as any)

      expect(await check(token)).toBe(401)
    })

    it('ends on every device, cookie included, when the user logs out of all devices', async () => {
      await setNeverExpires(true)
      const tablet = await login()
      const phone = (await login()).json().access_token
      expect(await check(tablet.json().access_token)).toBe(200)

      const logout = await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `bearer ${phone}` },
      })
      expect(logout.statusCode).toBe(201)

      expect(await check(tablet.json().access_token)).toBe(401)
      // Nor can the tablet sign itself back in with its long-lived refresh cookie
      const restored = await app.inject({
        method: 'POST',
        path: '/auth/session',
        headers: { cookie: refreshCookieOf(tablet).split(';')[0] },
      })
      expect(restored.statusCode).toBe(401)
    })

    it('ends only that browser on a normal log out, leaving the user\'s other devices signed in', async () => {
      await setNeverExpires(true)
      const tablet = (await login()).json().access_token
      const phone = (await login()).json().access_token

      const logout = await app.inject({
        method: 'POST',
        path: '/auth/logout',
        headers: { authorization: `bearer ${phone}` },
        payload: { scope: 'local' },
      })
      expect(logout.statusCode).toBe(201)

      expect(await check(tablet)).toBe(200)
    })

    it('refuses a never-expiring token for a user without the option', async () => {
      const claims = resignable((await login()).json().access_token)
      const forged = jwt.sign({ ...claims, sessionNeverExpires: true }, configService.secrets.secretKey, { expiresIn: '1m' })

      expect(await check(forged)).toBe(401)
    })
  })

  afterAll(async () => {
    await app.close()
  })
})
