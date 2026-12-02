import { describe, expect, it } from 'vitest'

import { hideXtermInputFromScreenReader } from '@/app/core/utilities/terminal-a11y'

describe('hiding the xterm input from screen readers', () => {
  function withHelperTextarea() {
    const element = document.createElement('div')
    const textarea = document.createElement('textarea')
    textarea.className = 'xterm-helper-textarea'
    element.appendChild(textarea)
    document.body.appendChild(element)
    return { element, textarea }
  }

  it('takes the textarea out of the tab order and the accessibility tree', async () => {
    const { element, textarea } = withHelperTextarea()

    hideXtermInputFromScreenReader(element)

    expect(textarea.getAttribute('aria-hidden')).toBe('true')
    expect(textarea.getAttribute('tabindex')).toBe('-1')
    // Read-only is xterm's own doing, from `disableStdin`
    expect(textarea.getAttribute('readonly')).toBeNull()
    element.remove()
  })

  it('leaves the textarea focusable, or copy stops working', async () => {
    // xterm copies a selection by focusing this textarea so the browser's
    // `copy` event reaches its handler - disabling or blurring it silently
    // breaks Ctrl+C on every read-only view
    const { element, textarea } = withHelperTextarea()

    hideXtermInputFromScreenReader(element)

    expect(textarea.disabled).toBe(false)
    textarea.focus()
    expect(document.activeElement).toBe(textarea)
    element.remove()
  })

  it('does nothing to a host that holds no terminal yet', () => {
    const element = document.createElement('div')

    expect(() => hideXtermInputFromScreenReader(element)).not.toThrow()
  })
})
