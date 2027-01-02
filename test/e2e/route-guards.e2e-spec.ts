/// <reference types="vite/client" />

import { RequestMethod } from '@nestjs/common'
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { describe, expect, it } from 'vitest'

/**
 * Every HTTP route of the API, with the guards it has.
 *
 * ⚠️ The admin guard is put on each route by hand, and nearly every route needs it. Taking one
 * `@UseGuards(AdminGuard)` line away, or adding a route without it, made no test fail - and a route like
 * `POST /users` (which can make an admin) would then be open to every signed-in user.
 *
 * So the rule here is the other way round: a route is admin-only unless it is named in the table below.
 * A new route that every user, or nobody signed in, may call has to be added to the table on purpose.
 */

// The guards of the routes that are NOT admin-only, as `Controller.method`
const notAdminOnly: Record<string, string[]> = {
  // No sign-in at all: the login itself, what the login page shows, and a kiosk tablet being paired
  'AppController.getHello': [],
  'AuthController.signIn': [],
  'AuthController.restoreSession': [],
  'AuthController.getCustomWallpaper': [],
  'KioskController.pair': [],
  // The page inside the plugin settings frame: a frame cannot send the token, so these take a one-time ticket
  'PluginsSettingsUiController.serveCustomUiIndex': [],
  'PluginsSettingsUiController.serveCustomUiAsset': [],

  // Guards of their own
  'AuthController.getSettings': ['CustomGuard'],
  'AuthController.logout': ['CustomGuard'],
  'KioskController.session': ['KioskDeviceGuard'],
  // These give out a token with no login, so they also check the host name of the request (DNS rebinding)
  'AuthController.getToken': ['LocalHostGuard'], // also refused by the service unless auth is turned off
  'SetupWizardController.setupFirstUser': ['SetupWizardGuard', 'LocalHostGuard'],
  'SetupWizardController.generateSetupWizardToken': ['SetupWizardGuard', 'LocalHostGuard'],

  // Every signed-in user: their own session, password and 2fa
  'AuthController.checkAuth': ['JwtAuthGuard'],
  'AuthController.refreshToken': ['JwtAuthGuard'],
  'UsersController.updateOwnPassword': ['JwtAuthGuard'],
  'UsersController.setupOtp': ['JwtAuthGuard'],
  'UsersController.activateOtp': ['JwtAuthGuard'],
  'UsersController.deactivateOtp': ['JwtAuthGuard'],

  // Every signed-in user: the accessories and the status page, which a non-admin user can open
  'AccessoriesController.getAccessories': ['JwtAuthGuard'],
  'AccessoriesController.getAccessoryLayout': ['JwtAuthGuard'],
  'AccessoriesController.getAccessoryMetadata': ['JwtAuthGuard'],
  'AccessoriesController.getAccessory': ['JwtAuthGuard'],
  'AccessoriesController.getCameraSnapshot': ['JwtAuthGuard'],
  'AccessoriesController.setAccessoryCharacteristic': ['JwtAuthGuard'],
  'PluginsController.pluginsGet': ['JwtAuthGuard'],
  'StatusController.getServerCpuInfo': ['JwtAuthGuard'],
  'StatusController.getServerMemoryInfo': ['JwtAuthGuard'],
  'StatusController.getServerNetworkInfo': ['JwtAuthGuard'],
  'StatusController.getServerUptimeInfo': ['JwtAuthGuard'],
  'StatusController.checkHomebridgeStatus': ['JwtAuthGuard'],
  'StatusController.getChildBridges': ['JwtAuthGuard'],
  'StatusController.getHomebridgeVersion': ['JwtAuthGuard'],
  'StatusController.getHomebridgeServerInfo': ['JwtAuthGuard'],
  'StatusController.getNodeVersionInfo': ['JwtAuthGuard'],
  'StatusController.getRaspberryPiThrottledStatus': ['JwtAuthGuard'],
}

interface Route {
  name: string
  route: string
  guards: string[]
}

// Every controller file, so a new controller is covered without being added here
const controllerFiles = import.meta.glob('../../src/**/*.controller.ts', { eager: true }) as Record<string, Record<string, unknown>>

function guardNames(target: object): string[] {
  return (Reflect.getMetadata(GUARDS_METADATA, target) ?? []).map((guard: { name: string }) => guard.name)
}

const routes: Route[] = []
for (const file of Object.keys(controllerFiles).sort()) {
  for (const Controller of Object.values(controllerFiles[file])) {
    if (typeof Controller !== 'function' || !Reflect.hasMetadata(PATH_METADATA, Controller)) {
      continue
    }
    for (const method of Object.getOwnPropertyNames(Controller.prototype)) {
      const handler = Controller.prototype[method]
      if (typeof handler !== 'function' || !Reflect.hasMetadata(METHOD_METADATA, handler)) {
        continue
      }
      routes.push({
        name: `${Controller.name}.${method}`,
        route: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)]} /${Reflect.getMetadata(PATH_METADATA, Controller)}${Reflect.getMetadata(PATH_METADATA, handler)}`,
        // Nest runs the guards of the class first, then those of the method
        guards: [
          ...guardNames(Controller),
          ...guardNames(handler),
        ],
      })
    }
  }
}

describe('Route guards (e2e)', () => {
  it('finds the routes of every controller', () => {
    // A wrong path in the glob above would find nothing, and every test below would pass on an empty list
    expect(routes.length).toBeGreaterThan(150)
    expect(new Set(routes.map(route => route.name)).size).toBe(routes.length)
  })

  it.each(routes.filter(route => !(route.name in notAdminOnly)))('$route ($name) is admin-only', ({ guards }) => {
    // In this order: the admin guard reads the user that the sign-in guard puts on the request
    expect(guards).toEqual(['JwtAuthGuard', 'AdminGuard'])
  })

  it.each(routes.filter(route => route.name in notAdminOnly))('$route ($name) has the guards the table names', ({ name, guards }) => {
    expect(guards).toEqual(notAdminOnly[name])
  })

  it('names only routes that exist in the table', () => {
    // A renamed or removed route must not leave an entry behind: a later route of that name would be let through
    const names = new Set(routes.map(route => route.name))
    expect(Object.keys(notAdminOnly).filter(name => !names.has(name))).toEqual([])
  })
})
