import type { CanActivate, ExecutionContext } from '@nestjs/common'

import { ForbiddenException, Inject, Injectable } from '@nestjs/common'

import { ConfigService } from '../../config/config.service.js'
import { Logger } from '../../logger/logger.service.js'
import { isLocalHostName } from '../local-host-name.js'

/**
 * For the routes that give out a token with no login: the token when login is turned off, and the setup wizard
 * before the first user exists. It refuses a request that came in under a host name from the internet, which is
 * how a web page elsewhere would reach these routes through the browser of someone at home (see isLocalHostName).
 */
@Injectable()
export class LocalHostGuard implements CanActivate {
  // The names already written to the log, so a page that keeps asking does not fill it
  private readonly warnedFor = new Set<string>()

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest()
    const host: string | undefined = request.headers.host ?? request.headers[':authority']

    if (isLocalHostName(host, this.configService.ui.proxyHost)) {
      return true
    }

    const shownHost = String(host).slice(0, 200)
    if (this.warnedFor.size < 20 && !this.warnedFor.has(shownHost)) {
      this.warnedFor.add(shownHost)
      this.logger.warn(`Refused a request with no login that came in under the host name "${shownHost}". If you open the UI at this name, set it as the proxy host (Settings > Network, or "proxyHost" in the UI config) and restart. If you do not know this name, a web page may have tried to reach the UI through your browser.`)
    }
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      message: `The UI cannot be used without a login at the host name "${shownHost}". Open it by its IP address, or set this name as the proxy host (Settings > Network, or "proxyHost" in the UI config).`,
      // The name on its own: the UI has this text in the language of the user, and puts the name in it
      refusedHost: shownHost,
    })
  }
}
