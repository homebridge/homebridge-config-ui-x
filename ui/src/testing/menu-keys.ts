import { expect } from 'vitest'

/**
 * Check that the arrow keys, Home and End move through all options of a header menu.
 * @param menu - the open menu
 */
export function expectMenuKeys(menu: HTMLElement): void {
  const options = [
    ...menu.querySelectorAll<HTMLElement>('.hb-menu-option'),
  ]
  expect(options.length).toBeGreaterThan(1)
  const last = options.length - 1
  const press = (key: string) => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    return options.indexOf(document.activeElement as HTMLElement)
  }

  options[0].focus()
  expect(options.slice(1).map(() => press('ArrowDown'))).toEqual(options.slice(1).map((_, i) => i + 1))
  expect(press('ArrowUp')).toBe(last - 1)
  expect(press('Home')).toBe(0)
  expect(press('End')).toBe(last)
  // It stops at the end, and does not start again at the top
  expect(press('ArrowDown')).toBe(last)
}
