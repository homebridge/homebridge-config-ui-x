import type { ResolvedBindEntry } from '@/app/modules/settings/settings.interfaces'

import { DatePipe } from '@angular/common'
import { HttpClient, HttpParams } from '@angular/common/http'
import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTypeahead } from '@ng-bootstrap/ng-bootstrap/typeahead'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { Observable, of } from 'rxjs'
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  switchMap,
  tap,
} from 'rxjs/operators'

import { AuthService } from '@/app/core/auth/auth.service'
import { ApiService } from '@/app/core/communication/api.service'
import { WIDGET_CONTROL_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SettingsService } from '@/app/core/ui/settings.service'
import { comesInPackage } from '@/app/core/utilities/bundled-updates'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { Widget } from '@/app/modules/status/widgets/widgets.interfaces'
import { environment } from '@/environments/environment'

@Component({
  selector: 'app-widget-control',
  imports: [
    FormsModule,
    NgbTypeahead,
    DatePipe,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './widget-control.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WidgetControlComponent implements OnInit {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $api = inject(ApiService)
  private $auth = inject(AuthService)
  private $errors = inject(HttpErrorService)
  private $http = inject(HttpClient)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private modalData = inject(WIDGET_CONTROL_MODAL_DATA)

  // Public properties for component use
  public widget = this.modalData.widget
  // Not part of the widget: Update All follows it too, so it is saved in the config of the UI
  public readonly canShowBundledUpdates = comesInPackage(this.$settings.env) && this.$auth.user.admin
  public showBundledUpdates = Boolean(this.$settings.env.showBundledUpdates)

  // Signals
  public readonly searching = signal<boolean>(false)
  public readonly networkInterfaces = signal<string[]>([])
  public readonly isLightMode = signal<boolean>(false)
  public readonly saving = signal<boolean>(false)

  // Other properties
  private originalWidget!: Widget
  public currentDate = new Date()
  public timeFormats = [
    'h:mm a',
    'h:mm:ss a',
    'H:mm',
    'H:mm:ss',
  ]

  public dateFormats = [
    'yyyy-MM-dd',
    'dd/MM/yy',
    'dd/MM/yyyy',
    'M/d/yy',
    'M/dd/yyyy',
    'dd.MM.yyyy',
    'MMM d',
    'MMM d, y',
    'MMMM d, y',
    'd MMMM y',
    'EEEE, MMMM d, y',
    'EEEE, d MMMM y',
    'EEE, MMM d',
    'EEEE',
    'EEEE, MMM d',
  ]

  get hasChanges(): boolean {
    if (!this.originalWidget) {
      return false
    }
    const w = this.widget
    const o = this.originalWidget
    return w.showNpmVersion !== o.showNpmVersion
      || w.location?.id !== o.location?.id
      || w.timeFormat !== o.timeFormat
      || w.dateFormat !== o.dateFormat
      || w.refreshInterval !== o.refreshInterval
      || w.historyItems !== o.historyItems
      || w.networkInterface !== o.networkInterface
      || w.showToolbar !== o.showToolbar
      || this.showBundledUpdatesChanged
  }

  private get showBundledUpdatesChanged(): boolean {
    return this.showBundledUpdates !== Boolean(this.$settings.env.showBundledUpdates)
  }

  public searchCountryCodes = (text$: Observable<string>): Observable<any[]> => text$.pipe(
    debounceTime(300),
    distinctUntilChanged(),
    tap(() => this.searching.set(true)),
    switchMap((term: string) => term.length < 3
      ? of([])
      : this.findOpenWeatherMapCity(term).pipe(
          catchError(() => {
            this.searching.set(false)
            return of([])
          }),
        ),
    ),
    tap(() => this.searching.set(false)),
  )

  public searchCountryCodeFormatter = (result: any) => `${result.name}, ${result.country}`

  public ngOnInit(): void {
    const widget = this.widget
    if (!widget) {
      return
    }

    // Store original reference and create a working copy to avoid mutating during editing
    this.originalWidget = widget
    this.widget = { ...widget }

    this.isLightMode.set(this.$settings.actualLightingMode === 'light')

    if (this.widget.component === 'NetworkWidgetComponent') {
      // Get a list of active network interfaces from the settings
      void this.loadNetworkInterfaces()
    }
  }

  private async loadNetworkInterfaces(): Promise<void> {
    // The widget needs adapter names, and bridge.bind may hold an IP address in place of one,
    // so an address is swapped for the adapter that has it (and left out if none does)
    const entries = await this.$api.get<ResolvedBindEntry[]>('/server/network-interfaces/bridge/resolved')
    const names = (entries ?? [])
      .map(({ entry, iface, isAddress }) => isAddress ? iface : entry)
      .filter((name): name is string => !!name)
    this.networkInterfaces.set([
      ...new Set(names),
    ])
  }

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  public async closeModal(): Promise<void> {
    const widget = this.widget
    if (!widget) {
      return
    }
    if (this.showBundledUpdatesChanged) {
      this.saving.set(true)
      try {
        await this.$api.patch('/config-editor/ui', { showBundledUpdates: this.showBundledUpdates })
        this.$settings.setEnvItem('showBundledUpdates', this.showBundledUpdates)
      } catch (error) {
        console.error(error)
        this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
        return
      } finally {
        this.saving.set(false)
      }
    }

    // Copy changes from working copy back to original widget
    Object.assign(this.originalWidget, widget)
    this.$activeModal.close()
  }

  private findOpenWeatherMapCity(query: string): Observable<any> {
    return this.$http
      .get('https://api.openweathermap.org/data/2.5/find', {
        params: new HttpParams({
          fromObject: {
            q: query,
            type: 'like',
            sort: 'population',
            cnt: '30',
            appid: environment.owm.appid,
            lang: this.$translate.getCurrentLang() ?? 'en',
          },
        }),
      })
      .pipe(
        map((response: any) => response.list.map((item: any) => ({
          id: item.id,
          name: item.name,
          country: item.sys.country,
          coord: item.coord,
        }))),
      )
  }
}
