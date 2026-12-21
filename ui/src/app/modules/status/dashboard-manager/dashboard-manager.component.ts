import { ChangeDetectionStrategy, Component, computed, createEnvironmentInjector, EnvironmentInjector, inject, OnInit, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { NgbActiveModal, NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { firstValueFrom } from 'rxjs'

import { ApiService } from '@/app/core/communication/api.service'
import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { CONFIRM_MODAL_DATA, DASHBOARD_MANAGER_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { DashboardsOverview, DashboardSummary, DEFAULT_DASHBOARD_ID } from '@/app/modules/status/dashboards.interfaces'

interface DashboardUser {
  username: string
  name: string
  admin: boolean
}

/**
 * Create, rename and delete dashboards, and choose which dashboard each user sees.
 *
 * The modal always closes with `true` (never dismisses), so the page reloads its list of dashboards even when the
 * admin closes it with the cross after making changes.
 */
@Component({
  selector: 'app-dashboard-manager',
  imports: [
    FormsModule,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './dashboard-manager.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardManagerComponent implements OnInit {
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $modal = inject(NgbModal)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private injector = inject(EnvironmentInjector)
  private io = inject(DASHBOARD_MANAGER_MODAL_DATA).io

  public readonly defaultId = DEFAULT_DASHBOARD_ID
  public readonly loading = signal(true)
  public readonly busy = signal(false)
  public readonly dashboards = signal<DashboardSummary[]>([])
  public readonly users = signal<DashboardUser[]>([])
  public readonly assignments = signal<Record<string, string>>({})
  private readonly savedAssignments = signal<Record<string, string>>({})

  // Create form: '' as the source means "start with the standard widgets"
  public readonly newName = signal('')
  public readonly newCopyFrom = signal('')

  // Inline rename
  public readonly renamingId = signal<string | null>(null)
  public readonly renameValue = signal('')

  public readonly assignmentsChanged = computed(() => {
    const current = this.assignments()
    const saved = this.savedAssignments()
    return this.users().some(user =>
      (current[user.username] ?? DEFAULT_DASHBOARD_ID) !== (saved[user.username] ?? DEFAULT_DASHBOARD_ID))
  })

  public ngOnInit(): void {
    void this.load()
  }

  private async load(): Promise<void> {
    try {
      const [overview, users] = await Promise.all([
        this.fetchOverview(),
        this.$api.get('/users') as Promise<DashboardUser[]>,
      ])
      this.users.set(users.map(({ username, name, admin }) => ({ username, name, admin })))
      this.applyOverview(overview, true)
    } catch (error) {
      this.showError(error)
    } finally {
      this.loading.set(false)
    }
  }

  public dashboardName(dashboard: { id: string, name: string }): string {
    return dashboard.id === DEFAULT_DASHBOARD_ID
      ? this.$translate.instant('status.dashboards.default_name')
      : dashboard.name
  }

  public usersOf(dashboardId: string): number {
    const assignments = this.savedAssignments()
    return this.users().filter(user => (assignments[user.username] ?? DEFAULT_DASHBOARD_ID) === dashboardId).length
  }

  public async createDashboard(): Promise<void> {
    const name = this.newName().trim()
    if (!name) {
      return
    }
    await this.run(async () => {
      await firstValueFrom(this.io.request('create-dashboard', {
        name,
        copyFrom: this.newCopyFrom() || undefined,
      }))
      this.newName.set('')
      this.newCopyFrom.set('')
      this.$toastr.success(this.$translate.instant('status.dashboards.created', { name }), this.$translate.instant('toast.title_success'))
    })
  }

  public startRename(dashboard: DashboardSummary): void {
    this.renamingId.set(dashboard.id)
    this.renameValue.set(dashboard.name)
  }

  public cancelRename(): void {
    this.renamingId.set(null)
  }

  public async saveRename(): Promise<void> {
    const id = this.renamingId()
    const name = this.renameValue().trim()
    if (!id || !name) {
      return
    }
    await this.run(async () => {
      await firstValueFrom(this.io.request('rename-dashboard', { id, name }))
      this.renamingId.set(null)
    })
  }

  public async deleteDashboard(dashboard: DashboardSummary): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: CONFIRM_MODAL_DATA,
        useValue: {
          title: this.$translate.instant('status.dashboards.delete_title'),
          message: this.$translate.instant('status.dashboards.delete_message', { name: dashboard.name }),
          confirmButtonLabel: this.$translate.instant('form.button_delete'),
          confirmButtonClass: 'btn-danger',
          faIconClass: 'fa-trash-can primary-text',
        },
      },
    ], this.injector)
    const ref = this.$modal.open(ConfirmComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })
    try {
      await ref.result
    } catch {
      return
    }
    await this.run(async () => {
      await firstValueFrom(this.io.request('delete-dashboard', { id: dashboard.id }))
    })
  }

  public setAssignment(username: string, dashboardId: string): void {
    this.assignments.update(current => ({ ...current, [username]: dashboardId }))
  }

  public assignmentFor(username: string): string {
    return this.assignments()[username] ?? DEFAULT_DASHBOARD_ID
  }

  public async saveAssignments(): Promise<void> {
    // Only users who still exist: an assignment left over from a deleted or renamed user is dropped here
    const assignments: Record<string, string> = {}
    for (const user of this.users()) {
      const id = this.assignmentFor(user.username)
      if (id !== DEFAULT_DASHBOARD_ID) {
        assignments[user.username] = id
      }
    }
    await this.run(async () => {
      await firstValueFrom(this.io.request('set-dashboard-assignments', { assignments }))
      this.$toastr.success(this.$translate.instant('status.dashboards.assignments_saved'), this.$translate.instant('toast.title_success'))
    })
  }

  public close(): void {
    this.$activeModal.close(true)
  }

  /**
   * Run one change, then reload the list. Unsaved assignment edits are kept across the reload, except for a
   * dashboard that no longer exists.
   */
  private async run(change: () => Promise<void>): Promise<void> {
    this.busy.set(true)
    try {
      await change()
      this.applyOverview(await this.fetchOverview(), false)
    } catch (error) {
      this.showError(error)
    } finally {
      this.busy.set(false)
    }
  }

  private fetchOverview(): Promise<DashboardsOverview> {
    return firstValueFrom(this.io.request('get-dashboards'))
  }

  private applyOverview(overview: DashboardsOverview, resetEdits: boolean): void {
    this.dashboards.set(overview.dashboards)
    const ids = new Set(overview.dashboards.map(d => d.id))
    if (this.newCopyFrom() && !ids.has(this.newCopyFrom())) {
      this.newCopyFrom.set('')
    }
    const pending = resetEdits
      ? {}
      : this.assignments()
    const merged: Record<string, string> = { ...overview.assignments }
    for (const [username, id] of Object.entries(pending)) {
      if (ids.has(id)) {
        merged[username] = id
      }
    }
    // A pending assignment to a deleted dashboard falls back to whatever the server now holds
    for (const username of Object.keys(merged)) {
      if (!ids.has(merged[username])) {
        delete merged[username]
      }
    }
    this.savedAssignments.set({ ...overview.assignments })
    this.assignments.set(merged)
  }

  private showError(error: any): void {
    console.error(error)
    const message = (typeof error?.error === 'string' && error.error)
      || error?.message
      || this.$translate.instant('toast.api_error_generic')
    this.$toastr.error(message, this.$translate.instant('toast.title_error'))
  }
}
