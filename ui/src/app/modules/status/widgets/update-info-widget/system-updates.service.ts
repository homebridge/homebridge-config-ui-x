import { computed, inject, Injectable, signal } from '@angular/core'

import { ApiService } from '@/app/core/communication/api.service'
import { SystemUpdates } from '@/app/modules/status/widgets/widgets.interfaces'

/**
 * The updates of the system that Homebridge runs on, for the widget and its window.
 *
 * They do not come with the rest of the widget: counting them can take seconds on a slow system, and a check even longer.
 */
@Injectable({
  providedIn: 'root',
})
export class SystemUpdatesService {
  // Injected dependencies
  private $api = inject(ApiService)

  // Signals
  private readonly details = signal<SystemUpdates | null>(null)
  private readonly hasFailed = signal(false)

  /** Null until they are loaded, and when that failed. */
  public readonly systemUpdates = this.details.asReadonly()

  public readonly state = computed<'checking' | 'unknown' | 'up-to-date' | 'updates'>(() => {
    const details = this.details()
    if (this.hasFailed()) {
      return 'unknown'
    }
    if (!details || details.isChecking) {
      return 'checking'
    }
    if (details.updates?.length) {
      return 'updates'
    }
    // No updates in an old list does not mean that there are none
    return details.updates && !details.isOutdated
      ? 'up-to-date'
      : 'unknown'
  })

  // Other properties
  private request: Promise<void> | null = null
  private timer?: ReturnType<typeof setTimeout>
  private isStopped = false

  public load(): Promise<void> {
    return this.send(() => this.$api.get('/platform-tools/linux/system-updates'))
  }

  /** Looks for updates now. Nothing is installed. */
  public check(): Promise<void> {
    return this.send(() => this.$api.put('/platform-tools/linux/check-system-updates', {}))
  }

  /** The widget is gone, so nobody waits for the end of a check. */
  public stop(): void {
    this.isStopped = true
    clearTimeout(this.timer)
  }

  private send(request: () => Promise<SystemUpdates>): Promise<void> {
    this.isStopped = false
    this.request ??= this.show(request).finally(() => {
      this.request = null
    })
    return this.request
  }

  private async show(request: () => Promise<SystemUpdates>): Promise<void> {
    clearTimeout(this.timer)
    try {
      const details = await request()
      this.details.set(details)
      this.hasFailed.set(false)
      if (details.isChecking && !this.isStopped) {
        this.timer = setTimeout(() => void this.load(), 5000)
      }
    } catch (error) {
      console.error(error)
      this.details.set(null)
      this.hasFailed.set(true)
    }
  }
}
