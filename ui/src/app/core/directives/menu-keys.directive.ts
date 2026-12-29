import { AfterContentChecked, contentChildren, Directive, inject } from '@angular/core'
import { NgbDropdownItem, NgbDropdownMenu } from '@ng-bootstrap/ng-bootstrap/dropdown'

/**
 * Makes the arrow keys, Home and End work in the header menus. The dropdown moves between its options itself, but it
 * only knows the ones directly in the menu, and these menus have theirs in sections.
 */
@Directive({
  selector: '.hb-menu[ngbDropdownMenu]',
  standalone: true,
})
export class MenuKeysDirective implements AfterContentChecked {
  private readonly menu = inject(NgbDropdownMenu)
  private readonly items = contentChildren(NgbDropdownItem, { descendants: true })

  // After each check, because the dropdown then has its own list again when the options changed
  public ngAfterContentChecked(): void {
    this.menu.menuItems.reset([
      ...this.items(),
    ])
  }
}
