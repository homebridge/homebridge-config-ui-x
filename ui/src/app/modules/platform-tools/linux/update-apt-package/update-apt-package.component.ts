import { HttpErrorResponse } from '@angular/common/http'
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { Router } from '@angular/router'
import { TranslatePipe } from '@ngx-translate/core'
import { catchError, EMPTY, exhaustMap, from, interval, of, Subscription, timeout, timer } from 'rxjs'

import { ApiService } from '@/app/core/communication/api.service'
import { CopyButtonComponent } from '@/app/core/components/copy-button/copy-button.component'
import { takeConfirmedAction } from '@/app/core/utilities/confirmed-action'

type UpdateState = 'running' | 'success' | 'up-to-date' | 'held' | 'failed' | 'start-error'

interface UpdateResult {
  state: Exclude<UpdateState, 'start-error'>
  message: string | null
  fromVersion: string | null
  toVersion: string | null
  startedAt: string | null
}

const TITLES: Record<UpdateState, string> = {
  'running': 'platform.linux.apt_updating',
  'success': 'platform.linux.apt_success',
  'up-to-date': 'platform.linux.apt_up_to_date',
  'held': 'platform.linux.apt_held',
  'failed': 'platform.linux.apt_failed',
  'start-error': 'platform.linux.apt_start_error',
}

/**
 * Starts the update of the homebridge apt package, and waits for its result.
 *
 * The server goes away during the update and comes back as another version, so the page asks for the result again
 * and again, and takes a failed request as "not back yet". It shows the result itself, as the app must be loaded
 * again afterwards: its files on the server are those of the new version by then.
 */
@Component({
  selector: 'app-update-apt-package',
  imports: [TranslatePipe, CopyButtonComponent],
  standalone: true,
  templateUrl: './update-apt-package.component.html',
  styleUrl: './update-apt-package.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpdateAptPackageComponent implements OnInit {
  // Injected dependencies
  private $api = inject(ApiService)
  private $router = inject(Router)
  private destroyRef = inject(DestroyRef)

  // Signals
  public readonly state = signal<UpdateState>('running')
  public readonly result = signal<UpdateResult | null>(null)
  public readonly takingLong = signal(false)

  // Computed signals
  public readonly title = computed(() => TITLES[this.state()])
  public readonly hasProblem = computed(() => ['held', 'failed', 'start-error'].includes(this.state()))
  public readonly versions = computed(() => {
    const { fromVersion, toVersion } = this.result() ?? {}
    return this.state() === 'success' && fromVersion && toVersion
      // The package writes a beta as 2.0.32~beta.1, the rest of the app (and npm) as 2.0.32-beta.1
      ? `${fromVersion} → ${toVersion}`.replaceAll('~', '-')
      : ''
  })

  // Constants
  // By hand, for when it cannot be started from here. Not from the UI terminal, as the update stops that
  public readonly command = 'sudo apt update && sudo apt install homebridge'
  public readonly logPath = '/var/lib/homebridge-package-update/update.log'
  private readonly url = '/platform-tools/linux/update-apt-package'

  // Other properties
  private polling?: Subscription

  public ngOnInit(): void {
    void this.initialize()
  }

  public continue(): void {
    // A full page load, not a router navigation, to get the files of the new version
    window.location.href = document.baseURI
  }

  private async initialize(): Promise<void> {
    // Only when the user clicked the button just now, not on Back, a reload or a restored tab (see confirmed-action)
    if (!takeConfirmedAction()) {
      void this.$router.navigate(['/'], { replaceUrl: true })
      return
    }

    try {
      const { previousStartedAt } = await this.$api.put(this.url, {})
      this.waitForResult(previousStartedAt)
    } catch (error) {
      console.error(error)
      this.state.set('start-error')
    }
  }

  private waitForResult(previousStartedAt: string | null): void {
    this.polling = interval(5000)
      .pipe(
        exhaustMap(() => from(this.$api.get<UpdateResult | null>(this.url)).pipe(
          timeout(10000),
          // The package can have an older UI than the one that started the update, without this request
          catchError((error: unknown) => error instanceof HttpErrorResponse && error.status === 404
            ? of('unknown' as const)
            : EMPTY),
        )),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        if (result === 'unknown') {
          this.polling?.unsubscribe()
          this.continue()
          return
        }

        // Until the job has started, the file still has the result of the update before
        if (!result || result.state === 'running' || result.startedAt === previousStartedAt) {
          return
        }
        this.polling?.unsubscribe()
        this.result.set(result)
        this.state.set(result.state)
      })

    timer(600000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.takingLong.set(true))
  }
}
