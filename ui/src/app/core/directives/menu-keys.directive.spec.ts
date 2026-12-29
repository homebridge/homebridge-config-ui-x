import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { NgbDropdown, NgbDropdownButtonItem, NgbDropdownItem, NgbDropdownMenu, NgbDropdownToggle } from '@ng-bootstrap/ng-bootstrap/dropdown'
import { describe, expect, it } from 'vitest'

import { MenuKeysDirective } from '@/app/core/directives/menu-keys.directive'
import { expectMenuKeys } from '@/testing'

@Component({
  selector: 'app-menu-keys-host',
  imports: [
    MenuKeysDirective,
    NgbDropdown,
    NgbDropdownButtonItem,
    NgbDropdownItem,
    NgbDropdownMenu,
    NgbDropdownToggle,
  ],
  templateUrl: './menu-keys.directive.spec.html',
})
class HostComponent {
  public readonly sections = signal([
    ['a', 'b'],
    ['c'],
  ])

  public readonly disabled = signal('')
}

describe('the keys of a header menu', () => {
  function open() {
    const fixture = TestBed.createComponent(HostComponent)
    fixture.detectChanges()
    const page = fixture.nativeElement as HTMLElement
    const toggle = page.querySelector<HTMLElement>('#toggle')!
    toggle.click()
    fixture.detectChanges()
    const press = (key: string) => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      return document.activeElement!.textContent!.trim()
    }
    return {
      fixture,
      toggle,
      press,
      menu: page.querySelector<HTMLElement>('.hb-menu')!,
    }
  }

  it('move from one section to the next', () => {
    expectMenuKeys(open().menu)
  })

  it('go from the button into the menu', () => {
    const { toggle, press } = open()
    toggle.focus()
    expect(press('ArrowDown')).toBe('a')
  })

  it('know the options that come and go while the menu is open', () => {
    const { fixture, menu } = open()
    fixture.componentInstance.sections.set([
      ['a'],
      ['c', 'd'],
      ['e', 'f'],
    ])
    fixture.detectChanges()
    expect(menu.querySelectorAll('.hb-menu-option')).toHaveLength(5)
    expectMenuKeys(menu)

    fixture.componentInstance.sections.set([
      ['e'],
      ['a'],
    ])
    fixture.detectChanges()
    expectMenuKeys(menu)
  })

  it('leave out an option that is disabled', () => {
    const { fixture, toggle, press } = open()
    fixture.componentInstance.disabled.set('b')
    fixture.detectChanges()
    toggle.focus()
    expect(press('ArrowDown')).toBe('a')
    expect(press('ArrowDown')).toBe('c')
  })
})
