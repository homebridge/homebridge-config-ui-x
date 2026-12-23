import { ChangeDetectionStrategy, Component, inject } from '@angular/core'

import { outletDesignFor } from '@/app/core/accessories/types/outlet-holes/outlet-design'
import { SettingsService } from '@/app/core/ui/settings.service'

/**
 * The holes of an outlet, in the style of the country the browser is set to.
 * Goes inside the 32x32 svg of an outlet tile, which draws the outline.
 */
@Component({
  selector: 'svg:g[appOutletHoles]',
  standalone: true,
  templateUrl: './outlet-holes.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'stroke': '#7f7f7f',
    'stroke-linecap': 'round',
    'stroke-width': '1.5',
    '[attr.data-design]': 'design',
  },
})
export class OutletHolesComponent {
  public readonly design = outletDesignFor(inject(SettingsService).browserLang)
}
