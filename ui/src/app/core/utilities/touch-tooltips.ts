/**
 * Keeps the tooltip of a button closed when the button is tapped on a touch screen.
 *
 * After a tap, the browser also sends the mouse events of a click, with no `mouseleave` until the next tap. So the
 * tooltip opened just after the tap, and stayed on top of what the button had opened. Only for buttons: a tap on
 * another element with a tooltip, such as a status icon, does nothing else, and is the only way to read the tooltip.
 *
 * @returns a function that removes the listeners
 */
export function ignoreTapsForButtonTooltips(target: Document): () => void {
  let isTouch = false

  // Comes before the mouse events, and a real mouse sends its own before each `mouseenter`
  const onPointerOver = (event: PointerEvent) => {
    isTouch = event.pointerType === 'touch'
  }
  const onMouseEnter = (event: MouseEvent) => {
    if (isTouch && event.target instanceof HTMLButtonElement) {
      event.stopImmediatePropagation()
    }
  }

  target.addEventListener('pointerover', onPointerOver, true)
  target.addEventListener('mouseenter', onMouseEnter, true)
  return () => {
    target.removeEventListener('pointerover', onPointerOver, true)
    target.removeEventListener('mouseenter', onMouseEnter, true)
  }
}
