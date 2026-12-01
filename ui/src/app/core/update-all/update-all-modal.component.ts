import type { Terminal } from '@xterm/xterm'

import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core'
import { Router } from '@angular/router'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { firstValueFrom, Subscription } from 'rxjs'

import { ApiService } from '@/app/core/communication/api.service'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'
import { SettingsService } from '@/app/core/ui/settings.service'
import { UpdateAllItemRowComponent } from '@/app/core/update-all/update-all-item-row.component'
import { UpdateAllExclusionReason, UpdateAllItemStatus, UpdateAllJournal, UpdateAllJournalItem, UpdateAllPlan, UpdateAllSnapshot } from '@/app/core/update-all/update-all.interfaces'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { hideXtermInputFromScreenReader } from '@/app/core/utilities/log.service'
import { TERMINAL_FACTORY } from '@/app/core/utilities/terminal.factory'

/** A row on screen: a journal item, or a plan item that is not part of the run */
interface UpdateAllRow extends UpdateAllJournalItem {
  /** Unticked before the run, so it is shown with a disabled toggle rather than a status */
  excluded?: boolean
  /** A major jump: in the list so it can be seen, but never selectable */
  needsReview?: boolean
  /** Why it needs review, rendered under the versions */
  reviewReason?: UpdateAllExclusionReason
}

/**
 * The Update All modal, across all of its phases. The same list of rows carries
 * the whole run: in `plan` each row has a toggle, and from `progress` onwards
 * the toggle is replaced by that item's status. Keeping one component - and one
 * list - is what lets the rows stay put when the run starts, instead of one
 * modal closing and another opening over it.
 *
 * `plan` fetches the plan, lets the user untick anything, and starts the run.
 * The server re-validates the confirmed list against a fresh plan, so this
 * component never chooses versions - it only echoes the plan's `to` back.
 *
 * From `progress` on it renders the journal's item list live (driven by the
 * `update-all` ws namespace) with the npm output streaming into a terminal
 * pane. When the run finishes it shows the summary. The modal only ever opens
 * from its entry buttons - nothing reopens it after a page load or the UI's
 * self-restart; the journal file remains on disk as the record of the run.
 *
 * Reconnect-safe by design: the `connected` subject fires on every
 * (re)connect and each firing re-sends `subscribe`, so a fresh server-side
 * socket after a UI self-restart is re-registered and the snapshot re-syncs
 * anything missed. Duplicated events are harmless - item statuses are
 * idempotent.
 */
@Component({
  selector: 'app-update-all-modal',
  imports: [TranslatePipe, UpdateAllItemRowComponent],
  standalone: true,
  templateUrl: './update-all-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpdateAllModalComponent implements OnInit, OnDestroy {
  private $terminals = inject(TERMINAL_FACTORY)
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $errors = inject(HttpErrorService)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $ws = inject(WsService)
  private $router = inject(Router)

  private io: IoNamespace | null = null
  private term: Terminal | null = null
  private fitAddon = this.$terminals.createFitAddon()
  private xtermA11yDisposer: (() => void) | null = null
  private connectedSub: Subscription | null = null
  private listenersAttached = false
  // Kept so ngOnDestroy can detach exactly our listeners - the namespace
  // socket is cached and shared, so removeAllListeners() is off limits
  private readonly socketListeners: Array<[string, (...args: any[]) => void]> = []

  /**
   * The run this modal started - a later snapshot for a DIFFERENT run (another
   * admin's) must never hijack this modal's view
   */
  private runId: string | null = null
  /**
   * Live events arriving while the subscribe ack (and its journal read) is in
   * flight - they are NEWER than the snapshot, so they replay on top of it
   */
  private awaitingSnapshot = false
  private pendingEvents: Array<{ name: string, status: UpdateAllItemStatus }> = []

  public readonly phase = signal<'loading' | 'plan' | 'progress' | 'summary'>('loading')

  // ---- plan phase ----
  public readonly starting = signal(false)
  public readonly plan = signal<UpdateAllPlan>({ items: [], needsReview: [], skipped: [] })
  public readonly showSkipped = signal(false)

  // Names the user has unticked - everything in the plan is ticked by default
  private readonly unticked = signal<ReadonlySet<string>>(new Set())

  public readonly selectedCount = computed(() => this.plan().items.filter(x => !this.unticked().has(x.name)).length)
  public readonly hasSkipped = computed(() => this.plan().skipped.length > 0)

  /**
   * What the finale will restart for the CURRENT selection, mirroring its
   * rules: Homebridge itself or any main-bridge plugin -> one Homebridge
   * restart (which covers every child bridge, so none are counted then);
   * otherwise just the child bridges of the selected plugins.
   *
   * ⚠️ The three are nested, widest first: the UI restarting itself ends the
   * process that hosts it, and in a service install that process is also
   * Homebridge's parent - so Homebridge comes back too, and with it every child
   * bridge. The summary line therefore only names the widest one.
   */
  public readonly restartPlan = computed(() => {
    // While the run is on, anything already failed or skipped will not restart
    // anything, so the line narrows as the run goes - which is exactly what the
    // finale will do with the same information. Each item's `restartImpact`
    // is computed server-side (the owner of the a-main-bridge-plugin-restarts-
    // Homebridge semantic); this fold is plain containment: ui ⊃ homebridge ⊃
    // child bridges.
    const selected = this.phase() === 'plan'
      ? this.plan().items.filter(x => !this.unticked().has(x.name))
      : this.rows().filter(x => !x.excluded && !x.needsReview && x.status !== 'failed' && x.status !== 'skipped')
    const ui = selected.some(x => x.restartImpact === 'ui')
    const homebridge = selected.some(x => x.restartImpact === 'homebridge')
    const childBridgeCount = homebridge
      ? 0
      : new Set(selected.flatMap(x => x.restartImpact === 'child-bridges'
        ? (x.childBridgeUsernames ?? [])
        : [])).size
    return { ui, homebridge, childBridgeCount }
  })

  /**
   * The rows on screen, one shape for every phase: the plan's items while
   * confirming (as `planned`, which is exactly what they are), the journal's
   * items once the run is under way. Keeping one type is what lets the same
   * `@for` carry both, so nothing re-renders when the run starts.
   */
  public readonly rows = computed<UpdateAllRow[]>(() => {
    const planItems = this.plan().items

    // Majors sit in the same list rather than a section of their own, so the
    // user can see them without going looking. They are never part of a run,
    // so they carry a disabled toggle in every phase and say why underneath.
    const reviewRows: UpdateAllRow[] = this.plan().needsReview.map(({ reason, ...item }) => ({
      ...item,
      status: 'planned' as const,
      needsReview: true,
      reviewReason: reason,
    }))

    if (this.phase() === 'plan') {
      return [
        ...planItems.map(x => ({ ...x, status: 'planned' as const })),
        ...reviewRows,
      ]
    }

    // Once running, the plan's order is what keeps every row where the user last
    // saw it. Unticked items are not in the journal, so they stay as themselves,
    // marked excluded - they keep their (now disabled) toggle instead of a status.
    const journal = this.journal()
    const byName = new Map((journal?.items ?? []).map(x => [x.name, x]))
    return [
      ...planItems.map(x => byName.get(x.name) ?? {
        ...x,
        status: 'planned' as const,
        excluded: this.unticked().has(x.name),
      }),
      ...reviewRows,
    ]
  })

  /**
   * The third line of a row, saying what is happening to that item at this
   * moment - it will be updated, it will not, it is updating, it failed and
   * why, it is done.
   *
   * Every state has a line, deliberately: a row that sometimes has three lines
   * and sometimes two would change height as the run moves, which is the thing
   * this modal works hardest to avoid. A major jump keeps its own reason here
   * instead, since that says both what will happen and why.
   *
   * Returns the i18n key and its values - the template translates it.
   * @param item - the row being rendered
   */
  public rowLine(item: UpdateAllRow): { key: string, params: Record<string, string> } {
    const plugin = item.displayName || item.name
    // The strings end in a full stop of their own, and a reason may or may not
    // - every one the run writes itself does, an npm error is anyone's guess -
    // so take a trailing one off rather than render "..".
    const reason = item.reason?.replace(/\.\s*$/, '')

    // Its own line rather than a status: it says both what would happen and why
    // it is not on offer, so a "will not be updated" line on top would be noise
    if (item.needsReview) {
      return {
        key: `update_all.line_${item.reviewReason}`,
        params: { plugin, from: item.from, to: item.to },
      }
    }

    // Unticked, whether that is still a choice (plan) or already settled (run)
    if (item.excluded || (this.phase() === 'plan' && !this.isTicked(item.name))) {
      return {
        key: 'update_all.line_excluded',
        params: { plugin },
      }
    }

    // The child bridges coming back is the last thing to happen to a row, so it
    // outranks the item's own status, exactly as the icon does
    switch (this.restartStatusFor(item)) {
      case 'restarting':
        return {
          key: 'update_all.line_restarting',
          params: { plugin, to: item.to },
        }
      case 'restarted':
        return {
          key: 'update_all.line_restarted',
          params: { plugin, to: item.to },
        }
    }

    switch (this.displayStatus(item.status)) {
      case 'running':
        return {
          key: 'update_all.line_running',
          params: { plugin, to: item.to },
        }
      case 'ok':
        return {
          key: 'update_all.line_ok',
          params: { plugin, to: item.to },
        }
      case 'failed':
        return reason
          ? {
              key: 'update_all.line_failed',
              params: { plugin, reason },
            }
          : {
              key: 'update_all.line_failed_plain',
              params: { plugin },
            }
      case 'skipped':
        return reason
          ? {
              key: 'update_all.line_skipped',
              params: { plugin, reason },
            }
          : {
              key: 'update_all.line_skipped_plain',
              params: { plugin },
            }
      case 'incomplete':
        return {
          key: 'update_all.line_incomplete',
          params: { plugin },
        }
      default:
        // The only line that names the versions - the row has no separate
        // version line any more, and once a run is under way what matters is
        // what is happening, not what it is moving between
        return {
          key: 'update_all.line_planned',
          params: { plugin, from: item.from, to: item.to },
        }
    }
  }

  /** Whether this row's toggle can still be changed */
  public isSelectable(item: UpdateAllRow): boolean {
    return this.phase() === 'plan' && !item.needsReview
  }

  // ---- run phases ----
  public readonly journal = signal<UpdateAllJournal | null>(null)
  public readonly cancelRequested = signal(false)
  public readonly disconnected = signal(false)

  /** Child bridges this run restarted, and the ones confirmed back up */
  private ioChild: IoNamespace | null = null
  private childListeners: Array<[string, (...args: any[]) => void]> = []
  private childRestartTimer: ReturnType<typeof setTimeout> | null = null
  public readonly restartingBridges = signal<string[]>([])
  public readonly restartedBridges = signal<string[]>([])
  /** True while this modal is following child bridges back, so the summary does not repeat it */
  public readonly watchingBridges = computed(() => this.restartingBridges().length > 0)

  /** Failure reasons, listed under the rows rather than squeezed into them */
  public get isLightTerminalTheme(): boolean {
    return this.$settings.getEffectiveTerminalLightingMode() === 'light'
  }

  public ngOnInit(): void {
    void this.loadPlan()
  }

  /** Fetch the plan and show it for confirmation */
  private async loadPlan(): Promise<void> {
    try {
      const plan = await this.$api.get<UpdateAllPlan>('/update-all/plan')
      // Defensive: the template reads `plan().items` directly, so a malformed
      // or empty response must still leave a plan shape behind
      this.plan.set({
        items: plan?.items ?? [],
        needsReview: plan?.needsReview ?? [],
        skipped: plan?.skipped ?? [],
      })
      this.phase.set('plan')
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.$activeModal.dismiss('Dismiss')
    }
  }

  public isTicked(name: string): boolean {
    return !this.unticked().has(name)
  }

  public toggleItem(name: string): void {
    const next = new Set(this.unticked())
    if (next.has(name)) {
      next.delete(name)
    } else {
      next.add(name)
    }
    this.unticked.set(next)
  }

  /**
   * Start the run and move this same modal on to the progress phase. The rows
   * already on screen stay exactly where they are - only their right-hand cell
   * changes from a toggle to a status.
   */
  public async confirm(): Promise<void> {
    if (this.selectedCount() === 0 || this.starting()) {
      return
    }
    this.starting.set(true)
    const items = this.plan().items.filter(x => this.isTicked(x.name)).map(x => ({ name: x.name, to: x.to }))

    try {
      await this.$api.post('/update-all/start', { items })
      this.enterRun()
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.starting.set(false)
    }
  }

  /** Attach to the run's ws feed once /start has been accepted */
  private enterRun(): void {
    // Deliberately NOT via 'loading': the rows are already on screen and must
    // stay there. `rows()` keeps showing the ticked plan items until the
    // journal's own list arrives to replace them.
    this.phase.set('progress')
    this.io = this.$ws.connectToNamespace('update-all')
    this.connectedSub = this.io.connected!.subscribe(() => {
      this.disconnected.set(false)
      void this.subscribeToRun()
    })
    this.attachSocketListeners()
  }

  public ngOnDestroy(): void {
    this.connectedSub?.unsubscribe()
    for (const [event, handler] of this.socketListeners) {
      this.io?.socket.off(event, handler)
    }
    this.xtermA11yDisposer?.()
    this.term?.dispose()
    this.io?.end?.()
    if (this.childRestartTimer) {
      clearTimeout(this.childRestartTimer)
    }
    // No `end` on child-bridges: the page behind this window shares that socket, and an `end` stops the server
    // sending its child bridge status too. Taking this window's own listeners off is enough.
    for (const [event, handler] of this.childListeners) {
      this.ioChild?.socket.off(event, handler)
    }
  }

  private async subscribeToRun(): Promise<void> {
    try {
      this.awaitingSnapshot = true
      const snapshot: UpdateAllSnapshot = await firstValueFrom(this.io!.request('subscribe'))

      // The journal file holds the LATEST run only. On a reconnect it can be
      // another admin's newer run - ignore it rather than rendering a run
      // this user never confirmed on top of their own plan rows
      if (this.runId && snapshot.journal && snapshot.journal.runId !== this.runId) {
        return
      }
      if (snapshot.journal) {
        this.runId = snapshot.journal.runId
        this.journal.set(snapshot.journal)
      }
      // Events the gateway emitted while its snapshot read was in flight were
      // DELIVERED BEFORE this ack (socket order) - they are newer than the
      // snapshot, so apply them on top instead of letting it regress a row
      for (const event of this.pendingEvents) {
        this.setItemStatus(event.name, event.status)
      }

      // Once this modal has settled on its summary, a reconnect must not drag
      // it back to progress or re-run the summary's side effects
      if (this.phase() === 'summary') {
        return
      }
      if (snapshot.active) {
        this.phase.set('progress')
        // the terminal pane only exists once the progress branch has rendered
        setTimeout(() => this.initTerminal(), 0)
      } else {
        // The run was already over when we attached, so any restart it called
        // for has long since happened - show what it did, do not hand over
        await this.showSummary(false)
      }
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.$activeModal.dismiss('Dismiss')
    } finally {
      this.awaitingSnapshot = false
      this.pendingEvents = []
    }
  }

  private attachSocketListeners(): void {
    if (this.listenersAttached) {
      return
    }
    this.listenersAttached = true

    const on = (event: string, handler: (...args: any[]) => void) => {
      this.socketListeners.push([event, handler])
      this.io!.socket.on(event, handler)
    }

    const applyOrBuffer = (name: string, status: UpdateAllItemStatus) => {
      if (this.awaitingSnapshot) {
        this.pendingEvents.push({ name, status })
        return
      }
      this.setItemStatus(name, status)
    }
    on('item-start', (payload: { name: string }) => applyOrBuffer(payload.name, 'running'))
    on('item-result', (payload: { name: string, status: UpdateAllItemStatus }) => applyOrBuffer(payload.name, payload.status))
    on('stdout', (payload: { name: string, data: string }) => this.term?.write(payload.data))
    on('run-complete', () => void this.showSummary(true))
    // While the UI updates itself the server goes away for a few seconds -
    // say so instead of appearing frozen. The reconnect re-subscribes above.
    on('disconnect', () => this.disconnected.set(true))
  }

  private setItemStatus(name: string, status: UpdateAllItemStatus): void {
    const journal = this.journal()
    if (!journal) {
      return
    }
    this.journal.set({
      ...journal,
      items: journal.items.map(x => x.name === name
        ? { ...x, status }
        : x),
    })
  }

  /**
   * What the right-hand slot should show while the child bridges this run
   * touched are coming back. Null for every other row and every other phase,
   * so the normal item status shows instead.
   */
  public restartStatusFor(item: UpdateAllJournalItem): 'restarting' | 'restarted' | null {
    const usernames = item.childBridgeUsernames
    if (!usernames?.length || item.status !== 'ok') {
      return null
    }
    if (!this.restartingBridges().length && !this.restartedBridges().length) {
      return null
    }
    const done = this.restartedBridges()
    return usernames.every(x => done.includes(x))
      ? 'restarted'
      : 'restarting'
  }

  /**
   * Re-read the journal from disk for the final statuses and restart outcomes.
   *
   * ⚠️ `handOver` is what stops a stale journal bouncing anyone to /restart.
   * The journal records what a run *asked for* - "a UI restart was scheduled" -
   * and never that it happened, so on re-reading there is no way to tell
   * "going down now" from "went down yesterday". Only a run this modal watched
   * finish is handed over; a run that turns out to be already over when the
   * snapshot arrives goes straight to the summary.
   * @param handOver - true only when this modal saw the run complete
   */
  private async showSummary(handOver: boolean): Promise<void> {
    let journal = this.journal()
    try {
      const fresh = await this.$api.get<UpdateAllJournal | null>('/update-all/journal')
      if (fresh) {
        journal = fresh
        this.journal.set(fresh)
      }
    } catch (error: any) {
      console.error(error)
    }

    // Homebridge and/or the UI going down is the restart page's job - it already
    // knows how to wait for both to come back. `restarting` tells it the restart
    // is under way so it does not trigger a second one.
    const restart = journal?.restart
    // 'failed' means NO restart happened - handing over would send the user to
    // a restart page that immediately sees the old process answering 'ok' and
    // toasts a success that never occurred. The summary's failed line (asking
    // them to restart manually) is the honest outcome, so stay for it
    const homebridgeRestarting = restart?.homebridge === 'done'
    const uiRestarting = restart?.ui === 'scheduled'
    if (handOver && (homebridgeRestarting || uiRestarting)) {
      // 'handover' tells the opener NOT to refresh - the server is going down
      // right now, and a reload taken mid-restart caches pre-update state
      this.$activeModal.close('handover')
      void this.$router.navigate(['/restart'], {
        queryParams: {
          restarting: 'true',
          ...(uiRestarting
            ? { uiRestarting: 'true' }
            : {}),
        },
      })
      return
    }

    // Only child bridges restarted, so the modal stays put and follows them
    // back one by one, in place of each plugin's update status.
    if (restart?.childBridges === 'done') {
      const usernames = [
        ...new Set((journal?.items ?? [])
          .filter(x => x.status === 'ok')
          .flatMap(x => x.childBridgeUsernames ?? [])),
      ]
      if (usernames.length) {
        this.watchChildBridges(usernames)
      }
    }

    this.phase.set('summary')
  }

  /**
   * Follow the restarted child bridges back using the same signal the bridges
   * widget uses - the server's restart call is fire-and-forget, so its journal
   * entry means "requested", and only this event means "actually back".
   */
  private watchChildBridges(usernames: string[]): void {
    // One watch per modal: a ws reconnect re-runs showSummary(false), and a
    // second pass here would reset the rows to 'restarting', stack listeners
    // on the shared child-bridges socket, and orphan the running 15s timer
    if (this.ioChild) {
      return
    }
    this.restartingBridges.set(usernames)
    this.ioChild = this.$ws.connectToNamespace('child-bridges')

    const on = (event: string, handler: (...args: any[]) => void) => {
      this.childListeners.push([event, handler])
      this.ioChild!.socket.on(event, handler)
    }

    on('child-bridge-status-update', (data: { username?: string, status?: string }) => {
      if (!data?.username || !usernames.includes(data.username)) {
        return
      }
      if (data.status === 'ok' && !this.restartedBridges().includes(data.username)) {
        const done = [
          ...this.restartedBridges(),
          data.username,
        ]
        this.restartedBridges.set(done)
        // Every bridge is back - the give-up timer has nothing left to do
        if (this.childRestartTimer && usernames.every(x => done.includes(x))) {
          clearTimeout(this.childRestartTimer)
          this.childRestartTimer = null
        }
      }
    })

    this.ioChild.socket.emit('monitor-child-bridge-status')

    // A bridge that never reports back would otherwise spin for ever. The same
    // 15s the bridges widget allows, after which the rows settle as restarted.
    this.childRestartTimer = setTimeout(() => {
      this.restartedBridges.set(usernames)
    }, 15000)
  }

  private initTerminal(): void {
    if (this.term) {
      return
    }
    const target = document.getElementById('update-all-log-output')
    if (!target) {
      return
    }
    this.term = this.$terminals.createTerminal(this.$settings.getTerminalOptions({ disableStdin: true }))
    this.term.loadAddon(this.fitAddon)
    this.term.open(target)
    this.xtermA11yDisposer = hideXtermInputFromScreenReader(target)
    this.fitAddon.fit()
  }

  /** Ask the server to stop after the item npm is currently updating */
  public async cancelRun(): Promise<void> {
    this.cancelRequested.set(true)
    try {
      await this.$api.post('/update-all/cancel', {})
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.cancelRequested.set(false)
    }
  }

  /**
   * What the row should show. In the summary a `running` or `planned` status
   * can only mean the run never finished (the process died mid-run, for
   * example a power cut during the UI's own update) - showing a spinner
   * there would look alive forever, so those read as "did not finish".
   */
  public displayStatus(status: UpdateAllItemStatus): UpdateAllItemStatus | 'incomplete' {
    if (this.phase() === 'summary' && (status === 'running' || status === 'planned')) {
      return 'incomplete'
    }
    return status
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  /**
   * The single icon a row shows on the right once the run is under way. The
   * label is not rendered - it is the accessible name and the tooltip, so the
   * rows stay narrow without the state becoming mouse-only.
   *
   * `fa-xl` to match the plugin rows in the Node.js update modal, which show
   * the same ticks and crosses at the same place in a list of the same shape.
   */
  public rowIcon(item: UpdateAllRow): { classes: string, label: string } {
    switch (this.restartStatusFor(item)) {
      case 'restarting':
        return { classes: 'fas fa-xl fa-circle-notch fa-spin grey-text', label: 'status.services.label_restarting' }
      case 'restarted':
        return { classes: 'fas fa-xl fa-check-circle green-text', label: 'update_all.status_restarted' }
    }

    switch (this.displayStatus(item.status)) {
      case 'running':
        return { classes: 'fas fa-xl fa-circle-notch fa-spin grey-text', label: 'update_all.status_running' }
      case 'ok':
        return { classes: 'fas fa-xl fa-check-circle green-text', label: 'update_all.status_ok' }
      case 'failed':
        return { classes: 'fas fa-xl fa-times-circle red-text', label: 'update_all.status_failed' }
      case 'skipped':
        return { classes: 'fas fa-xl fa-minus-circle grey-text', label: 'update_all.status_skipped' }
      case 'incomplete':
        return { classes: 'fas fa-xl fa-minus-circle grey-text', label: 'update_all.status_incomplete' }
      default:
        return { classes: 'far fa-xl fa-circle grey-text', label: 'update_all.status_planned' }
    }
  }

  public closeModal(): void {
    this.$activeModal.close('done')
  }
}
