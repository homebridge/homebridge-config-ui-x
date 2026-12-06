import { expect } from 'vitest'

/**
 * Check that a page's title row keeps its buttons on one line.
 *
 * The buttons on the right are sized to fit and never wrap onto a second line.
 * The title on the left takes the space that is left, and is cut short with
 * "..." when it does not fit. The `page-header-buttons` class gives the
 * buttons their tighter padding.
 * @param root - the page's host element
 */
export function expectOneLineHeader(root: HTMLElement): void {
  const title = root.querySelector('h3.primary-text')
  expect(title, 'the page title').not.toBeNull()
  expect([...title!.classList]).toContain('text-truncate')

  const titleColumn = title!.parentElement!
  expect([...titleColumn.classList]).toEqual(expect.arrayContaining(['col', 'text-truncate']))

  const buttonColumn = titleColumn.nextElementSibling
  expect(buttonColumn, 'the button column').not.toBeNull()
  expect([...buttonColumn!.classList]).toEqual(expect.arrayContaining(['col-auto', 'text-nowrap', 'page-header-buttons']))
}
