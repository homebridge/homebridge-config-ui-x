import type { StoredUser } from '../../modules/users/users.dto.js'

import { Buffer } from 'node:buffer'
import { pbkdf2, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { readJson } from 'fs-extra/esm'
import NodeCache from 'node-cache'
import { createGuardrails, generateSecret, generateURI, verify } from 'otplib'

import { PluginsSettingsUiTicketService } from '../../modules/custom-plugins/plugins-settings-ui/plugins-settings-ui-ticket.service.js'
import { UserDto } from '../../modules/users/users.dto.js'
import { ConfigService } from '../config/config.service.js'
import { JsonFileStoreService } from '../fs/json-file-store.service.js'
import { Logger } from '../logger/logger.service.js'
import { MIN_NEW_PASSWORD_LENGTH } from './auth.dto.js'

// OWASP-recommended PBKDF2-HMAC-SHA512 work factor. New and changed passwords
// are hashed at this strength.
const PBKDF2_ITERATIONS = 210000
// Records created before versioned hashing carry no iteration count and were
// hashed at 1,000. They verify at this count and are transparently upgraded to
// PBKDF2_ITERATIONS on the owner's next successful login.
const LEGACY_PBKDF2_ITERATIONS = 1000

// Password checks that may run at once. Each one takes a thread of Node's pool (4 by default), which the UI's
// file reads and writes need too. Without a limit, logins with made-up usernames (each does a full hash, so the
// answer time does not tell which names exist, and a new name each time is never locked out) could fill it.
const MAX_CONCURRENT_PASSWORD_CHECKS = 2

// Login throttling: after this many failed attempts for a given key the account
// is locked out for LOGIN_LOCKOUT_SECONDS. Guards against online password and
// 2FA guessing, which was otherwise unlimited.
const MAX_LOGIN_FAILURES = 10
const LOGIN_LOCKOUT_SECONDS = 300

// How long the auth file is cached for per-request token validation. Writes
// that change a user's identity or role clear it immediately, so this is only
// the ceiling for changes made outside this process (e.g. editing auth.json by
// hand).
const USER_CACHE_TTL_SECONDS = 5

// The longest a service token may be valid for, from `iat` to `exp`. Minting
// one already requires the secret key, so this is not a barrier to an attacker
// who has that - it bounds how long a token stays usable if one leaks (plugins
// have been known to print their own requests at debug level).
const MAX_SERVICE_TOKEN_LIFETIME_SECONDS = 300

/**
 * Each refresh renews the session cookie with a full Max-Age, so a chain of
 * renewals never ends on its own. This caps the total lifetime of one
 * signed-in session: past it, the next refresh returns 401 and the user signs
 * in again. Revocation (password change, 2FA, logout) still ends a session
 * immediately - this is only the backstop for sessions nothing ever revokes.
 */
const MAX_SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60

/**
 * The token lifetime for a user who never signs out on their own (`sessionNeverExpires`): a hundred years, which is
 * "never" for any device. Such a session still ends at once when the user is deleted, their password or role changes,
 * they sign out, or an admin turns the option off, as all of those change what validateUser checks.
 */
export const NEVER_EXPIRES_SECONDS = 100 * 365 * 24 * 60 * 60

/**
 * auth.json holds password hashes and 2fa secrets: a new file is readable by its owner only.
 * An existing file keeps its mode (see JsonFileStoreService).
 */
const AUTH_FILE_WRITE_OPTIONS = { spaces: 4, mode: 0o600 }

@Injectable()
export class AuthService {
  private otpUsageCache = new NodeCache({ stdTTL: 90 })

  // Counts recent failed logins per key (normalised username + client address).
  // A failed attempt refreshes the TTL, so sustained guessing keeps the account
  // locked; the count clears after LOGIN_LOCKOUT_SECONDS of no attempts.
  private loginFailureCache = new NodeCache({ stdTTL: LOGIN_LOCKOUT_SECONDS })
  // Logins being checked right now, by the same key as the failure count
  private loginsInFlight = new Map<string, number>()
  // Password checks running now, and the ones waiting for a slot (see MAX_CONCURRENT_PASSWORD_CHECKS)
  private passwordChecksRunning = 0
  private passwordCheckQueue: Array<() => void> = []

  // Short-lived cache of the auth file, so validating a token on every request
  // is not a file read each time. Cleared by invalidateUserCache() on writes.
  private userCache = new NodeCache({ stdTTL: USER_CACHE_TTL_SECONDS })

  // Every socket a websocket guard has let through, with the token payload it was checked with.
  // See trackSocket() and disconnectRevokedSockets().
  private trackedSockets = new Map<any, any>()

  // Synchronous reservation flag for first-user setup, so two concurrent
  // onboarding requests cannot both create an administrator. See setupFirstUser.
  private firstUserSetupInProgress = false

  // Custom guardrails for legacy 16-character OTP secrets (10 bytes when decoded)
  private legacyOtpGuardrails = createGuardrails({
    MIN_SECRET_BYTES: 10, // allow legacy 16-character Base32 secrets from otplib v12
    MAX_SECRET_BYTES: 64,
  })

  constructor(
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(JsonFileStoreService) private readonly jsonStore: JsonFileStoreService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(PluginsSettingsUiTicketService) private readonly pluginUiTicketService: PluginsSettingsUiTicketService,
  ) {
    this.checkAuthFile()
  }

  /**
   * Authenticate a user with their credentials
   * @param username
   * @param password
   * @param otp
   * @param clientId - optional client identifier (e.g. source address) mixed into
   * the throttle key alongside the username
   */
  async authenticate(username: string, password: string, otp?: string, clientId?: string): Promise<any> {
    const throttleKey = `${(username || '').toLowerCase()}|${clientId || ''}`

    // Reject before doing any work once the failure threshold is reached, so
    // password and 2FA guessing cannot run unbounded. Attempts still being
    // checked count too: the check takes a while (the password hash), and
    // without them many attempts sent at once would all pass this test.
    const inFlight = this.loginsInFlight.get(throttleKey) || 0
    if ((this.loginFailureCache.get<number>(throttleKey) || 0) + inFlight >= MAX_LOGIN_FAILURES) {
      this.logger.warn(`Too many failed login attempts for '${username}' - temporarily locked out.`)
      throw new HttpException('Too many failed attempts. Please wait a few minutes and try again.', 429)
    }
    this.loginsInFlight.set(throttleKey, inFlight + 1)

    try {
      const user = await this.findByUsername(username)

      if (!user) {
        // Do the same work as for a real user, so the time the answer takes does not tell which usernames exist
        await this.limitPasswordCheck(() => this.hashPassword(typeof password === 'string'
          ? password
          : '', 'no-such-user', PBKDF2_ITERATIONS))
        throw new ForbiddenException()
      }

      await this.checkPassword(user, password)

      if (user.otpActive) {
        if (!otp) {
          throw new HttpException('2FA Code Required', 412)
        }

        if (!await this.verifyOtpToken(user, otp)) {
          throw new HttpException('2FA Code Invalid', 412)
        }
      }

      // Credentials (and OTP, if enabled) are valid: upgrade a legacy weak
      // password hash to the current work factor before returning.
      await this.upgradePasswordHashIfNeeded(user, password)

      // Success clears the failure count for this key.
      this.loginFailureCache.del(throttleKey)

      if (user) {
        return {
          username: user.username,
          name: user.name,
          admin: user.admin,
          instanceId: this.configService.instanceId,
          sessionVersion: user.sessionVersion ?? 0,
          otpLegacySecret: user.otpLegacySecret || false,
          ...(user.sessionNeverExpires
            ? { sessionNeverExpires: true }
            : {}),
        }
      }
    } catch (e) {
      // "2FA Code Required" is a prompt for more input, not a failed attempt,
      // so it must not count towards the lockout.
      const is2faPrompt = e instanceof HttpException && e.getStatus() === 412 && e.message === '2FA Code Required'
      if (!is2faPrompt) {
        const failures = (this.loginFailureCache.get<number>(throttleKey) || 0) + 1
        this.loginFailureCache.set(throttleKey, failures)
      }

      if (e instanceof ForbiddenException) {
        this.logger.warn('Failed login attempt.')
        this.logger.warn('If you have forgotten your password, you can reset to the default '
          + `of admin/admin by deleting the "auth.json" file at ${this.configService.authPath} and then restarting Homebridge.`)
        throw e
      }

      if (e instanceof HttpException) {
        throw e
      }

      throw new ForbiddenException()
    } finally {
      const left = (this.loginsInFlight.get(throttleKey) || 1) - 1
      if (left > 0) {
        this.loginsInFlight.set(throttleKey, left)
      } else {
        this.loginsInFlight.delete(throttleKey)
      }
    }
  }

  /**
   * Authenticate and provide a JWT response
   * @param username
   * @param password
   * @param otp
   * @param clientId - optional client identifier (e.g. source address) for login throttling
   */
  async signIn(username: string, password: string, otp?: string, clientId?: string): Promise<any> {
    const user = await this.authenticate(username, password, otp, clientId)
    // When this sign-in happened. Refreshes carry it forward unchanged, so the
    // renewal chain as a whole has an age that can be capped.
    const expiresIn = this.sessionLifetimeFor(user)
    const token = this.jwtService.sign({
      ...user,
      sessionStartedAt: Math.floor(Date.now() / 1000),
    }, { expiresIn })

    return {
      access_token: token,
      token_type: 'Bearer',
      expires_in: expiresIn,
    }
  }

  /**
   * How long a token for this user lasts, in seconds: the configured session timeout, or effectively for ever for a
   * user who never signs out on their own
   */
  private sessionLifetimeFor(user: { sessionNeverExpires?: boolean }): number {
    return user?.sessionNeverExpires
      ? NEVER_EXPIRES_SECONDS
      // Always set at startup, when the config is read
      : this.configService.ui.sessionTimeout!
  }

  /**
   * Verify as users username and password
   * This will throw an error if the credentials are incorrect.
   */
  private async checkPassword(user: StoredUser, password: string) {
    // Verify against the strength this record was hashed at. Legacy records
    // carry no count and were hashed at 1,000 iterations.
    const iterations = user.passwordIterations ?? LEGACY_PBKDF2_ITERATIONS
    const passwordAttemptHash = await this.limitPasswordCheck(() => this.hashPassword(password, user.salt, iterations))
    const passwordAttemptHashBuff = Buffer.from(passwordAttemptHash, 'hex')
    const knownPasswordHashBuff = Buffer.from(user.hashedPassword, 'hex')

    if (timingSafeEqual(passwordAttemptHashBuff, knownPasswordHashBuff)) {
      return user
    } else {
      throw new ForbiddenException()
    }
  }

  /**
   * Re-hash a user's password at the current work factor if it is stored at a
   * weaker one. Called after a successful login (outside the auth-file lock) so
   * legacy 1,000-iteration hashes are upgraded transparently the next time the
   * owner signs in.
   */
  private async upgradePasswordHashIfNeeded(user: StoredUser, password: string) {
    const current = user.passwordIterations ?? LEGACY_PBKDF2_ITERATIONS
    if (current >= PBKDF2_ITERATIONS) {
      return
    }
    try {
      const salt = await this.genSalt()
      const hashedPassword = await this.hashPassword(password, salt, PBKDF2_ITERATIONS)
      await this.withAuthFile((authfile) => {
        const stored = authfile.find(x => x.username === user.username)
        if (stored) {
          stored.salt = salt
          stored.hashedPassword = hashedPassword
          stored.passwordIterations = PBKDF2_ITERATIONS
        }
      })
      this.logger.log(`Upgraded stored password hash strength for ${user.username}.`)
    } catch (e) {
      // Never fail a valid login because the upgrade write failed; it will be
      // retried on the next login.
      this.logger.warn(`Could not upgrade password hash for ${user.username}: ${e.message}`)
    }
  }

  /**
   * Returns a token for use when authentication is disabled
   */
  async generateNoAuthToken() {
    // Prevent access if auth is not disabled
    if (this.configService.ui.auth !== 'none') {
      throw new UnauthorizedException()
    }

    // Load the first admin we can find
    const users = await this.getUsers()
    const user = users.find(x => x.admin === true)
    if (!user) {
      // No admin yet, so there is nobody to sign in as. The setup wizard makes the first one
      throw new UnauthorizedException()
    }

    // Generate a token
    const token = this.jwtService.sign({
      username: user.username,
      name: user.name,
      admin: user.admin,
      instanceId: this.configService.instanceId,
      sessionVersion: user.sessionVersion ?? 0,
      otpLegacySecret: user.otpLegacySecret || false,
      sessionStartedAt: Math.floor(Date.now() / 1000),
    })

    return {
      access_token: token,
      token_type: 'Bearer',
      expires_in: this.configService.ui.sessionTimeout,
    }
  }

  /**
   * Refresh an existing token to extend the session
   * @param user - the current user payload from the JWT
   * @param reason - optional client reason for distinct log lines (allowlisted)
   */
  async refreshToken(user: any, reason?: string): Promise<any> {
    // Service tokens are deliberately short-lived credentials minted by local
    // programs. They must not be exchangeable for a normal user session.
    if (user?.service !== undefined) {
      this.rejectRefresh(user.username ?? 'a service token', 'Service tokens cannot be refreshed')
    }

    // Validate that the user still exists and has the same permissions
    const currentUser = await this.findByUsername(user.username)
    if (!currentUser) {
      this.rejectRefresh(user.username, 'User no longer exists')
    }

    this.logger.debug(this.refreshTokenLogMessage(user.username, reason))

    // Verify the user's admin status hasn't changed
    if (currentUser.admin !== user.admin) {
      this.rejectRefresh(user.username, 'User permissions have changed, please log in again')
    }

    // Password and 2FA changes increment this value. Refreshing must reject
    // the old credential rather than copying the current value into a new
    // token and making the revoked session valid again.
    if ((currentUser.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) {
      this.rejectRefresh(user.username, 'User credentials have changed, please log in again')
    }

    // Check if the instance ID matches (prevents cross-instance token reuse)
    if (user.instanceId !== this.configService.instanceId) {
      this.rejectRefresh(user.username, 'Token is not valid for this instance')
    }

    // Cap the total lifetime of a renewal chain: carried forward unchanged on
    // every refresh, so one request per window can no longer renew for ever.
    // A token minted before this field existed is grandfathered in - the cap
    // starts counting from the first refresh that sees it.
    const sessionStartedAt = typeof user.sessionStartedAt === 'number'
      ? user.sessionStartedAt
      : Math.floor(Date.now() / 1000)
    // A user who never signs out on their own has no cap: their session is meant to last until it is revoked
    if (!currentUser.sessionNeverExpires && Math.floor(Date.now() / 1000) - sessionStartedAt > MAX_SESSION_LIFETIME_SECONDS) {
      this.rejectRefresh(user.username, 'Session has reached its maximum age, please log in again')
    }

    // Generate a new token with the same user data but updated expiration. Whether it ever expires follows the
    // user's current setting, so turning the option on takes effect at the next refresh or page load.
    const expiresIn = this.sessionLifetimeFor(currentUser)
    const token = this.jwtService.sign({
      username: user.username,
      name: user.name,
      admin: user.admin,
      instanceId: user.instanceId,
      sessionVersion: currentUser.sessionVersion ?? 0,
      otpLegacySecret: currentUser.otpLegacySecret || false,
      sessionStartedAt,
      ...(currentUser.sessionNeverExpires
        ? { sessionNeverExpires: true }
        : {}),
    }, { expiresIn })

    return {
      access_token: token,
      token_type: 'Bearer',
      expires_in: expiresIn,
    }
  }

  /**
   * Refuse a token refresh, saying why in the log before throwing.
   *
   * ⚠️ **Every rejection below goes through here, and new ones must too.** The
   * routine "refreshing" lines are debug, because they are a consequence of the
   * user having a browser open rather than a decision anyone made (#2978). That
   * only works if the interesting half is visible: before this, a refresh
   * refused because the account was deleted, demoted or had its credentials
   * revoked logged nothing at all, while the successful ones announced
   * themselves on every page load. Failed logins, lockouts and rejected service
   * tokens already warn - this is the same event class.
   *
   * @param username - whose refresh was refused.
   * @param reason - the client-facing message, reused verbatim in the log.
   */
  private rejectRefresh(username: string, reason: string): never {
    this.logger.warn(`Refused to refresh the session for ${username}: ${reason.toLowerCase()}`)
    throw new UnauthorizedException(reason)
  }

  /**
   * Distinct log lines per refresh caller so admin checks and inactivity
   * extension are not identical (and look like accidental duplicates).
   */
  private refreshTokenLogMessage(username: string, reason?: string): string {
    switch (reason) {
      case 'admin-guard':
        return `Verifying admin session for ${username} (admin-guard token refresh).`
      case 'session-extension':
        return `Extending session for ${username} (inactivity-based token refresh).`
      case 'profile-update':
        return `Refreshing token for ${username} after profile/auth change.`
      case 'session-restore':
        return `Restoring session for ${username} (page load, token held in memory).`
      default:
        return `Request received to refresh token for ${username}.`
    }
  }

  /**
   * Validate a decoded, verified JWT payload against the user's current state.
   *
   * A valid signature alone is not enough: the payload is a snapshot from when
   * the token was minted, so without this check a deleted user, a demoted
   * administrator, or a user whose password was just changed kept full access
   * until the token expired (eight hours by default).
   *
   * @param payload - the decoded, verified jwt payload
   * @returns the payload if it still matches the stored user, otherwise null
   */
  async validateUser(payload: any): Promise<any> {
    // The setup-wizard token deliberately has no user record behind it. It is
    // already constrained to the live wizard by the instanceId checks in
    // JwtStrategy and the websocket guards.
    if (payload?.username === 'setup-wizard' && this.configService.setupWizardComplete === false) {
      return payload
    }

    // A service token stands for a program, not a person, so the user checks
    // below cannot apply to it.
    if (payload?.service !== undefined) {
      return this.validateServiceToken(payload)
    }

    const user = await this.findCurrentUser(payload?.username)

    // Deleted (or renamed) since the token was issued
    if (!user) {
      // Named because the alternative is a bare 401 with nothing behind it:
      // this is what a plugin minting its own token sees if it has not
      // declared itself with a `service` claim.
      this.logger.debug(`Rejected a correctly signed token for '${payload?.username}': no such user. A plugin authenticating with its own token must set the "service" claim.`)
      return null
    }

    // Role changed since the token was issued
    if (!!user.admin !== !!payload.admin) {
      return null
    }

    // Credentials changed since the token was issued (password, OTP, ...)
    if ((user.sessionVersion ?? 0) !== (payload.sessionVersion ?? 0)) {
      return null
    }

    // A token that never expires is only good while the user still has the option. Turning it off also moves the
    // session version on, so this is a second line of defence rather than the only one.
    if (payload.sessionNeverExpires && !user.sessionNeverExpires) {
      return null
    }

    return payload
  }

  /**
   * Validate a service token: one a program on this machine mints for itself
   * by reading the secret key out of `.uix-secrets`, rather than logging in as
   * a person. Homebridge plugins that call this api use these.
   *
   * The contract, for anyone writing one:
   *
   * - sign with `secrets.secretKey` from `<storagePath>/.uix-secrets`
   * - `service`: a non-empty string naming the caller, e.g. the plugin name.
   *   Its presence is what marks the token as a service token
   * - `instanceId`: `sha256(secretKey)` as hex, checked like any other token
   * - `admin`: true if the token needs administrator endpoints
   * - expire it within MAX_SERVICE_TOKEN_LIFETIME_SECONDS; mint a fresh one
   *   as needed rather than holding a long-lived token
   *
   * Why these are exempt from the user checks: those exist to revoke a person
   * whose account was deleted, demoted, or had its password changed, and a
   * service token has no account behind it to revoke. It must therefore say so
   * explicitly - treating any unknown username as a service would hand a
   * deleted user's token the access that deleting them was meant to remove.
   */
  private validateServiceToken(payload: any): any {
    if (typeof payload.service !== 'string' || payload.service.trim() === '') {
      this.logger.warn('Rejected a service token: the "service" claim must name the caller.')
      return null
    }

    // jwt.verify has already rejected an expired token; this bounds how long a
    // valid one lives. A token with no issued-at cannot be bounded at all.
    const { iat, exp, service } = payload
    if (typeof iat !== 'number' || typeof exp !== 'number') {
      this.logger.warn(`Rejected a service token from '${service}': it must carry an expiry.`)
      return null
    }
    if (exp - iat > MAX_SERVICE_TOKEN_LIFETIME_SECONDS) {
      this.logger.warn(`Rejected a service token from '${service}': valid for ${exp - iat} seconds, the maximum is ${MAX_SERVICE_TOKEN_LIFETIME_SECONDS}.`)
      return null
    }

    return payload
  }

  /**
   * Look up a user for token validation. This runs on every authenticated
   * request, so the auth file is cached briefly rather than read each time;
   * revocation therefore takes effect within USER_CACHE_TTL_SECONDS.
   */
  private async findCurrentUser(username?: string): Promise<StoredUser | undefined> {
    if (!username) {
      return undefined
    }
    let users = this.userCache.get<StoredUser[]>('users')
    if (!users) {
      users = await this.getUsers()
      this.userCache.set('users', users)
    }
    return users.find(x => x.username === username)
  }

  /**
   * Drop the cached auth file. Called after any write that changes who a user
   * is or what they may do, so revocation is immediate rather than waiting for
   * the cache to expire.
   */
  private invalidateUserCache() {
    this.userCache.del('users')
  }

  /**
   * Hash a password
   * @param password
   * @param salt
   */
  /**
   * Run a password check once fewer than MAX_CONCURRENT_PASSWORD_CHECKS are running, in the order they came
   */
  private async limitPasswordCheck<T>(check: () => Promise<T>): Promise<T> {
    if (this.passwordChecksRunning >= MAX_CONCURRENT_PASSWORD_CHECKS) {
      await new Promise<void>(resolve => this.passwordCheckQueue.push(resolve))
    } else {
      this.passwordChecksRunning++
    }
    try {
      return await check()
    } finally {
      // Hand the slot straight to the next one waiting, or free it
      const next = this.passwordCheckQueue.shift()
      if (next) {
        next()
      } else {
        this.passwordChecksRunning--
      }
    }
  }

  private async hashPassword(password: string, salt: string, iterations: number = PBKDF2_ITERATIONS): Promise<string> {
    return new Promise((resolve, reject) => {
      pbkdf2(password, salt, iterations, 64, 'sha512', (err, derivedKey) => {
        if (err) {
          return reject(err)
        }
        return resolve(derivedKey.toString('hex'))
      })
    })
  }

  /**
   * Generate a salt
   */
  private async genSalt(): Promise<string> {
    return new Promise((resolve, reject) => {
      randomBytes(32, (err, buf) => {
        if (err) {
          return reject(err)
        }
        return resolve(buf.toString('hex'))
      })
    })
  }

  /**
   * Set up the first user
   */
  /**
   * Refuse a new password that is too short. Only for a password being set: the login never checks the length,
   * so a shorter password from before this rule keeps working.
   */
  private assertNewPassword(password: string): void {
    if (password.length < MIN_NEW_PASSWORD_LENGTH) {
      throw new BadRequestException(`The password must have at least ${MIN_NEW_PASSWORD_LENGTH} characters.`)
    }
  }

  async setupFirstUser(user: UserDto) {
    if (this.configService.setupWizardComplete) {
      throw new ForbiddenException()
    }

    if (!user.password) {
      throw new BadRequestException('Password missing.')
    }
    this.assertNewPassword(user.password)

    // Reserve the setup synchronously, before the first `await` below.
    // `setupWizardComplete` is only flipped true after both async writes
    // finish, so without this reservation two requests arriving together
    // could both pass the check above and each create an administrator during
    // first-run onboarding. The flag is released in `finally`, so a failed
    // attempt (e.g. a write error) still allows a genuine retry.
    if (this.firstUserSetupInProgress) {
      throw new ConflictException('First user setup is already in progress.')
    }
    this.firstUserSetupInProgress = true

    try {
      // First user must be admin
      user.admin = true

      // Start the auth file if there is none. The wizard also opens for a file with users but no admin: those
      // users are kept. addUser() below takes the same lock, so both writes serialise correctly.
      await this.jsonStore.mutate<UserDto[]>(
        this.configService.authPath,
        current => (Array.isArray(current)
          ? current
          : []),
        AUTH_FILE_WRITE_OPTIONS,
      )

      const createdUser = await this.addUser(user)

      this.configService.setupWizardComplete = true

      return createdUser
    } finally {
      this.firstUserSetupInProgress = false
    }
  }

  /**
   * Generates a token for the setup wizard
   */
  async generateSetupWizardToken() {
    // Prevent access if auth is not disabled
    if (this.configService.setupWizardComplete !== false) {
      throw new ForbiddenException()
    }

    // Generate a token
    const token = this.jwtService.sign({
      username: 'setup-wizard',
      name: 'setup-wizard',
      admin: true,
      instanceId: 'xxxxx', // intentionally wrong
    }, { expiresIn: '5m' })

    return {
      access_token: token,
      token_type: 'Bearer',
      expires_in: 300,
    }
  }

  /**
   * Executed on startup to see if the auth file is set up yet
   */
  async checkAuthFile() {
    let authfile: unknown
    try {
      authfile = await readJson(this.configService.authPath)
    } catch (e) {
      if (e?.code === 'ENOENT') {
        this.configService.setupWizardComplete = false
        return
      }
      // Fail closed. The setup wizard hands an admin token to anyone who asks, so a file that is there but can not
      // be read (wrong owner after a `sudo` run, a half-written file) must not open it.
      this.logger.error(`Could not read the user accounts file ${this.configService.authPath} (${e.message}). `
        + 'Nobody can log in until it is fixed. To start again with the setup wizard, delete the file and restart Homebridge.')
      return
    }
    if (!Array.isArray(authfile)) {
      this.logger.error(`The user accounts file ${this.configService.authPath} does not hold a list of users. `
        + 'Nobody can log in until it is fixed. To start again with the setup wizard, delete the file and restart Homebridge.')
      return
    }
    // There must be at least one admin user
    if (!authfile.some(x => x?.admin === true)) {
      this.configService.setupWizardComplete = false
    }
  }

  /**
   * Clean the user profile of se
   */
  desensitiseUserProfile(user: UserDto): UserDto {
    return {
      id: user.id,
      name: user.name,
      username: user.username,
      admin: user.admin,
      otpActive: user.otpActive || false,
      otpLegacySecret: user.otpLegacySecret || false,
      sessionNeverExpires: user.sessionNeverExpires || false,
    }
  }

  /**
   * Returns all the users
   * @param strip - if true, remove the users salt and hashed password from the response
   */
  async getUsers(strip: true): Promise<UserDto[]>
  async getUsers(strip?: false): Promise<StoredUser[]>
  async getUsers(strip?: boolean): Promise<UserDto[]> {
    const users: StoredUser[] = await readJson(this.configService.authPath)

    if (strip) {
      return users.map(this.desensitiseUserProfile)
    }

    return users
  }

  /**
   * Return a user by username
   * @param username
   */
  async findByUsername(username: string): Promise<StoredUser | undefined> {
    const users = await this.getUsers()
    return users.find(x => x.username === username)
  }

  /**
   * Run a read-modify-write transaction against auth.json under the
   * shared per-path mutex. The callback receives the parsed users
   * array (fresh from disk under the lock), mutates it in place, and
   * may optionally return a side value for the outer caller (e.g. the
   * newly-added user). The mutated array is then atomically persisted
   * via write-temp/fsync/rename.
   *
   * Closes the long-standing race where two concurrent /users requests
   * each read the same baseline (`Math.max(...ids) + 1` produced
   * duplicate IDs; the second write wiped the first add/delete).
   */
  private async withAuthFile<R>(
    mutator: (users: StoredUser[]) => R | Promise<R>,
  ): Promise<R> {
    let result: R | undefined
    await this.jsonStore.mutate<StoredUser[]>(
      this.configService.authPath,
      async (current) => {
        const users = current ?? []
        result = await mutator(users)
        return users
      },
      AUTH_FILE_WRITE_OPTIONS,
    )
    // Every write to the auth file goes through here, so this is the one place
    // that has to drop the token-validation cache. Without it a deletion or
    // demotion would not take effect until the cache expired.
    this.invalidateUserCache()
    // ... and the one place that has to close the sockets the write made invalid.
    await this.disconnectRevokedSockets()
    return result as R
  }

  /**
   * Remember a socket that a websocket guard has just let through.
   *
   * The guards run when a socket SENDS a message. What the server pushes to a
   * socket afterwards (status updates, the log) passes no guard, so a socket
   * that only listens was never checked again: a deleted user's open tab kept
   * receiving until it closed. Keeping the sockets here lets a change to the
   * auth file close the ones it made invalid (see disconnectRevokedSockets).
   *
   * @param client - the socket.io socket
   * @param payload - the verified token payload the guard checked it with
   */
  trackSocket(client: any, payload: any): void {
    if (!client || this.trackedSockets.has(client)) {
      return
    }
    this.trackedSockets.set(client, payload)
    client.once?.('disconnect', () => this.trackedSockets.delete(client))
  }

  /**
   * Close every tracked socket whose token is no longer valid: its user was
   * deleted, renamed or demoted, or its sessions were revoked (password
   * change, 2fa, logout everywhere). Sockets with a token that still passes
   * are left alone, so this can run after every write to the auth file.
   */
  private async disconnectRevokedSockets(): Promise<void> {
    for (const [client, payload] of this.trackedSockets) {
      let valid = false
      try {
        valid = !!await this.validateUser(payload)
      } catch {
        // a socket that cannot be checked is treated as invalid
      }
      if (valid) {
        continue
      }
      this.trackedSockets.delete(client)
      try {
        // true: close the connection itself, and with it every namespace the browser opened over it
        client.disconnect(true)
      } catch (e) {
        this.logger.warn(`Failed to close a socket of '${payload?.username}' after its session ended: ${e.message}`)
      }
    }
  }

  /**
   * Add a new user
   * @param user
   */
  async addUser(user: UserDto) {
    // A user with no password (or an empty one) could never log in, as login refuses an empty password
    if (typeof user.password !== 'string' || !user.password) {
      throw new BadRequestException('A password is required.')
    }
    this.assertNewPassword(user.password)

    // Salt + password hashing are computed *outside* the auth.json
    // lock so a slow PBKDF2 doesn't block other callers waiting on
    // the file. The duplicate-username check + id derivation + push
    // run inside the lock, against a fresh read.
    const salt = await this.genSalt()
    const hashedPassword = await this.hashPassword(user.password, salt)

    return this.withAuthFile((authfile) => {
      if (authfile.some(x => x.username.toLowerCase() === user.username.toLowerCase())) {
        throw new ConflictException(`User with username '${user.username}' already exists.`)
      }
      const newUser: StoredUser = {
        id: authfile.length
          ? Math.max(...authfile.map(x => x.id)) + 1
          : 1,
        username: user.username,
        name: user.name,
        hashedPassword,
        salt,
        passwordIterations: PBKDF2_ITERATIONS,
        // A random start, not 0: a token is matched to its user by username and session version, so a user made
        // with the name of a deleted (or renamed) one would otherwise accept the old user's unexpired tokens
        sessionVersion: randomInt(1, 2 ** 31),
        admin: user.admin,
        ...(user.sessionNeverExpires === true
          ? { sessionNeverExpires: true }
          : {}),
      }
      authfile.push(newUser)
      this.logger.warn(`Added new user: ${user.username}.`)
      return this.desensitiseUserProfile(newUser)
    })
  }

  /**
   * Remove a user
   * @param id
   */
  async deleteUser(id: number) {
    let deletedUsername: string | undefined
    await this.withAuthFile((authfile) => {
      const index = authfile.findIndex(x => x.id === id)
      if (index < 0) {
        throw new BadRequestException('User Not Found')
      }
      // Prevent deleting the only admin user
      if (authfile[index].admin && authfile.filter(x => x.admin === true).length < 2) {
        throw new BadRequestException('Cannot delete only admin user')
      }
      deletedUsername = authfile[index].username
      authfile.splice(index, 1)
      this.logger.warn(`Deleted user with ID ${id}.`)
    })
    this.pluginUiTicketService.revokeUser(deletedUsername!)
  }

  /**
   * Revoke every token issued for a user. Used by logout so deleting the
   * browser cookie also invalidates any copy that may have been captured.
   */
  async revokeUserSessions(username: string): Promise<void> {
    await this.withAuthFile((authfile) => {
      const user = authfile.find(x => x.username === username)
      if (user) {
        user.sessionVersion = (user.sessionVersion ?? 0) + 1
      }
    })
  }

  /**
   * Updates a user
   * @param id
   * @param update
   */
  async updateUser(id: number, update: UserDto) {
    // Pre-compute the new salt + hash outside the lock so PBKDF2 isn't
    // serialised against unrelated auth-file mutations.
    let newSalt: string | undefined
    let newHashedPassword: string | undefined
    if (update.password) {
      this.assertNewPassword(update.password)
      newSalt = await this.genSalt()
      newHashedPassword = await this.hashPassword(update.password, newSalt)
    }

    let previousUsername: string | undefined
    const result = await this.withAuthFile((authfile) => {
      const user = authfile.find(x => x.id === id)
      if (!user) {
        throw new BadRequestException('User Not Found')
      }
      previousUsername = user.username
      if (user.username !== update.username) {
        if (authfile.some(x => x.username.toLowerCase() === update.username.toLowerCase())) {
          throw new ConflictException(`User with username '${update.username}' already exists.`)
        }
        this.logger.log(`Updated user: changed username from ${user.username} to ${update.username}.`)
        user.username = update.username
      }
      user.name = update.name || user.name
      const adminChanged = update.admin !== undefined && !!update.admin !== !!user.admin
      // Demoting the only administrator would leave nobody able to manage
      // users (and with auth set to "none", no admin to mint tokens for at
      // all) - the same lockout deleteUser already refuses.
      if (adminChanged && !update.admin && authfile.filter(x => x.admin === true).length < 2) {
        throw new BadRequestException('Cannot remove admin from only admin user')
      }
      user.admin = (update.admin === undefined)
        ? user.admin
        : update.admin
      if (newHashedPassword && newSalt) {
        user.hashedPassword = newHashedPassword
        user.salt = newSalt
        user.passwordIterations = PBKDF2_ITERATIONS
      }
      // Turning "never sign out" off must end the sessions it allowed, which would otherwise last a hundred years.
      // Turning it on ends nothing: it applies from the user's next refresh or page load.
      const neverExpiresRemoved = update.sessionNeverExpires === false && !!user.sessionNeverExpires
      if (update.sessionNeverExpires === true) {
        user.sessionNeverExpires = true
      } else if (update.sessionNeverExpires === false) {
        delete user.sessionNeverExpires
      }
      // Changing the password or the admin role must invalidate tokens already
      // issued to this user, which carry the old values in their payload.
      if (newHashedPassword || adminChanged || neverExpiresRemoved) {
        user.sessionVersion = (user.sessionVersion ?? 0) + 1
      }
      this.logger.log(`Updated user: ${user.username}.`)
      return this.desensitiseUserProfile(user)
    })
    this.pluginUiTicketService.revokeUser(previousUsername!)
    return result
  }

  /**
   * Change a users own password
   */
  async updateOwnPassword(username: string, currentPassword: string, newPassword: string) {
    // The current-password check has to run against the on-disk value
    // (otherwise a stale-but-just-changed password would be accepted).
    // Do it inside the lock against a fresh read; the new salt and
    // hash are computed inside too so the validate→update window
    // can't be interleaved by another /password call for the same
    // user.
    this.assertNewPassword(newPassword)
    const newSalt = await this.genSalt()
    const newHashedPassword = await this.hashPassword(newPassword, newSalt)

    const result = await this.withAuthFile(async (authfile) => {
      const user = authfile.find(x => x.username === username)
      if (!user) {
        throw new NotFoundException('User not found.')
      }
      // This will throw an error if the password is wrong
      await this.checkPassword(user, currentPassword)
      user.hashedPassword = newHashedPassword
      user.salt = newSalt
      user.passwordIterations = PBKDF2_ITERATIONS
      // Invalidate tokens issued against the old password.
      user.sessionVersion = (user.sessionVersion ?? 0) + 1
      return this.desensitiseUserProfile(user)
    })
    this.pluginUiTicketService.revokeUser(username)
    return result
  }

  /**
   * Generate an OTP secret for a user
   */
  async setupOtp(username: string) {
    return this.withAuthFile((authfile) => {
      const user = authfile.find(x => x.username === username)
      if (!user) {
        throw new NotFoundException('User not found.')
      }
      if (user.otpActive) {
        throw new ForbiddenException('2FA has already been activated.')
      }
      user.otpSecret = generateSecret()
      const appName = `Homebridge UI (${this.configService.instanceId.slice(0, 7)})`
      return {
        timestamp: new Date(),
        otpauth: generateURI({
          issuer: appName,
          label: user.username,
          secret: user.otpSecret,
        }),
      }
    })
  }

  /**
   * Activates the OTP requirement for a user after verifying the otp code
   */
  async activateOtp(username: string, code: string) {
    const result = await this.withAuthFile(async (authfile) => {
      const user = authfile.find(x => x.username === username)
      if (!user) {
        throw new NotFoundException('User not found.')
      }
      if (!user.otpSecret) {
        throw new BadRequestException('2FA has not been setup.')
      }

      let valid = false
      try {
        // Try with v13 (for 32-character secrets)
        const result = await verify({
          token: code,
          secret: user.otpSecret,
          epochTolerance: 30,
        })
        valid = result.valid
      } catch (error: unknown) {
        // If SecretTooShortError, use custom guardrails (shouldn't happen for new setups, but handle it)
        if (error instanceof Error && error.name === 'SecretTooShortError' && user.otpSecret.length === 16) {
          this.logger.warn(`${user.username} is attempting to activate a legacy 16-character OTP secret.`)

          const result = await verify({
            token: code,
            secret: user.otpSecret,
            epochTolerance: 30,
            guardrails: this.legacyOtpGuardrails,
          })
          valid = result.valid

          if (valid) {
            user.otpLegacySecret = true
          }
        } else {
          throw error
        }
      }

      if (!valid) {
        throw new BadRequestException('2FA code is not valid.')
      }
      user.otpActive = true
      // Turning 2FA on invalidates sessions established before it was required.
      user.sessionVersion = (user.sessionVersion ?? 0) + 1
      this.logger.warn(`Activated 2FA for ${user.username}.`)
      return this.desensitiseUserProfile(user)
    })
    this.pluginUiTicketService.revokeUser(username)
    return result
  }

  /**
   * Deactivates the OTP requirement for a user after verifying their password
   */
  async deactivateOtp(username: string, password: string) {
    const result = await this.withAuthFile(async (authfile) => {
      const user = authfile.find(x => x.username === username)
      if (!user) {
        throw new NotFoundException('User not found.')
      }
      // This will throw an error if the password is not valid
      await this.checkPassword(user, password)
      user.otpActive = false
      delete user.otpSecret
      delete user.otpLegacySecret
      user.sessionVersion = (user.sessionVersion ?? 0) + 1
      this.logger.warn(`Deactivated 2FA for ${username}.`)
      return this.desensitiseUserProfile(user)
    })
    this.pluginUiTicketService.revokeUser(username)
    return result
  }

  /**
   * Verify an OTP token for a user and prevent it being used more than once
   */
  async verifyOtpToken(user: StoredUser, otp: string): Promise<boolean> {
    // 2FA is only on for a user who has a secret: activateOtp() refuses without one, and deactivateOtp() takes
    // both away. So the secret is there whenever a caller gets this far.
    const otpSecret = user.otpSecret!
    const otpCacheKey = user.username + otp

    if (this.otpUsageCache.get(otpCacheKey)) {
      this.logger.warn(`${user.username} attempted to reuse one-time-password.`)
      return false
    }

    // Reserve the slot BEFORE awaiting verify(). Otherwise two parallel
    // requests with the same captured code would both pass the cache
    // check, both call verify(), and both succeed — defeating the
    // single-use protection. The reservation is rolled back if the code
    // turns out to be invalid so the user can correct a typo and retry.
    this.otpUsageCache.set(otpCacheKey, 'pending')

    try {
      // Try with v13 (for 32-character secrets)
      const { valid } = await verify({
        token: otp,
        secret: otpSecret,
        epochTolerance: 30,
      })

      if (valid) {
        this.otpUsageCache.set(otpCacheKey, 'true')
        return true
      }
    } catch (error: unknown) {
      // If SecretTooShortError, this is a legacy 16-character secret from otplib v12
      if (error instanceof Error && error.name === 'SecretTooShortError' && otpSecret.length === 16) {
        this.logger.warn(`${user.username} is using a legacy 16-character OTP secret. They should re-setup 2FA for better security.`)

        // Use custom guardrails to allow legacy 10-byte (16-character) secrets
        const { valid } = await verify({
          token: otp,
          secret: otpSecret,
          epochTolerance: 30,
          guardrails: this.legacyOtpGuardrails,
        })

        if (valid) {
          this.otpUsageCache.set(otpCacheKey, 'true')

          // Set the flag on the user object immediately so it's included in the JWT
          user.otpLegacySecret = true

          // Persist the flag to the auth file (async, don't block login)
          this.markUserAsLegacyOtp(user.username).catch((err: unknown) => {
            const message = err instanceof Error
              ? err.message
              : 'Unknown error'
            this.logger.error(`Failed to mark user ${user.username} as having legacy OTP: ${message}`)
          })

          return true
        }
      } else {
        // Re-throw if it's a different error — but first roll back the
        // reservation so a transient failure doesn't lock the user out.
        this.otpUsageCache.del(otpCacheKey)
        throw error
      }
    }

    // verify() returned !valid. Roll back the reservation so a typed
    // typo doesn't burn the code for the user's next attempt.
    this.otpUsageCache.del(otpCacheKey)
    return false
  }

  /**
   * Mark a user as having a legacy OTP secret
   */
  private async markUserAsLegacyOtp(username: string) {
    await this.jsonStore.mutate<UserDto[]>(
      this.configService.authPath,
      (current) => {
        const authfile = current ?? []
        const user = authfile.find(x => x.username === username)
        if (!user || user.otpLegacySecret) {
          // No-op: nothing to update, skip the write.
          return null
        }
        user.otpLegacySecret = true
        this.logger.warn(`Marked ${username} as having legacy OTP secret.`)
        return authfile
      },
      AUTH_FILE_WRITE_OPTIONS,
    )
  }
}
