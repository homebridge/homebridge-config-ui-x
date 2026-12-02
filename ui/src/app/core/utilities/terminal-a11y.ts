/**
 * xterm.js always renders a hidden <textarea class="xterm-helper-textarea"> to
 * capture keyboard input. With `disableStdin: true` xterm marks it read-only
 * itself, but it stays in the DOM and the tab order, and screen readers find
 * it as a "Terminal input" form field, although on read-only views (install
 * progress, restore output) there's nothing to type into it.
 *
 * xterm creates the textarea once, in `open()`, so the patch runs once, straight
 * after the caller opens the terminal on the host.
 */
export function hideXtermInputFromScreenReader(host: HTMLElement): void {
  const ta = host.querySelector('.xterm-helper-textarea') as HTMLTextAreaElement | null
  if (!ta) {
    return
  }
  // Hide from the AX tree and the tab order, but DO NOT set `disabled` and
  // DO NOT blur it. xterm focuses this textarea on every mouse down, so the
  // `copy` event the browser fires for Ctrl+C/Cmd+C starts at the textarea
  // and bubbles up to xterm's copy handler on the terminal element. A
  // disabled textarea can't take focus and a blurred one no longer holds it,
  // either of which silently breaks copy on every read-only view that uses
  // this helper.
  // `aria-hidden` + `tabindex="-1"` keep it off the screen reader and out of
  // the tab order, while leaving click/programmatic focus intact.
  ta.setAttribute('aria-hidden', 'true')
  ta.setAttribute('tabindex', '-1')
}
