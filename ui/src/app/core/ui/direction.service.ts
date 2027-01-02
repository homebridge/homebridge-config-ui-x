import { DOCUMENT, inject, Injectable, signal } from '@angular/core'

// The main style file of the app as the build names it: `styles.css` from the dev server, `styles-<hash>.css`
// in a release build
const RE_MAIN_STYLES = /(?:^|\/)styles(?:-[\w-]+)?\.css(?:$|\?)/

// The mirrored copy of it that the build writes next to it (see `ui/rtl-styles.postcss.cjs`)
const RTL_STYLES = 'styles.rtl.css'

/**
 * Marks the `<link>` of the mirrored copy. A plugin's own settings page is given the style files of this page:
 * it must keep getting the normal copy and never this one, as it is written left to right.
 */
export const RTL_STYLES_MARK = 'data-rtl-styles'

/**
 * Lays the page out from right to left for a language such as Hebrew, and back again, without a reload.
 *
 * The build makes two copies of the global styles: the normal one, and one in which every left and right is
 * swapped (margins, paddings, positions, rounded corners, all of Bootstrap). A right-to-left page uses the second
 * copy in place of the first. Only then is it fetched, so the other languages download nothing more and keep
 * the exact styles they had.
 *
 * The two never apply together, or each would undo half of the other. The normal copy stays on until the
 * mirrored one has arrived, so the page is never without styles.
 */
@Injectable({
  providedIn: 'root',
})
export class DirectionService {
  private readonly document = inject(DOCUMENT)
  private rtlLink: HTMLLinkElement | null = null

  /** True while the page is laid out from right to left. */
  public readonly rtl = signal(false)

  public set(rtl: boolean): void {
    if (rtl) {
      this.turnRightToLeft()
    } else {
      this.turnLeftToRight()
    }
  }

  private mainStyles(): HTMLLinkElement | undefined {
    return Array.from(this.document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
      .find(link => RE_MAIN_STYLES.test(link.getAttribute('href') ?? ''))
  }

  private turnRightToLeft(): void {
    if (this.rtlLink) {
      return
    }
    const main = this.mainStyles()
    if (!main) {
      // Nothing to mirror. Text in a right-to-left page with left-to-right margins is worse than the page as it
      // was, so leave it
      console.error('Could not find the main style file, so the page stays left to right.')
      return
    }

    const link = this.document.createElement('link')
    link.rel = 'stylesheet'
    link.setAttribute(RTL_STYLES_MARK, '')
    // Send the same credentials as for the main file, or a UI behind a login proxy is refused
    if (main.crossOrigin !== null) {
      link.crossOrigin = main.crossOrigin
    }
    // Next to the main file, wherever the UI is served from
    link.href = new URL(RTL_STYLES, main.href).href
    link.addEventListener('load', () => {
      // The language may have changed again while the file was on its way
      if (this.rtlLink !== link) {
        return
      }
      main.disabled = true
      this.document.documentElement.dir = 'rtl'
      this.rtl.set(true)
    })
    link.addEventListener('error', () => {
      if (this.rtlLink !== link) {
        return
      }
      console.error('Could not load the right-to-left styles, so the page stays left to right.')
      link.remove()
      this.rtlLink = null
    })

    this.rtlLink = link
    // Directly after the main file: the styles of the components are added to the page below it, and must keep
    // winning over the global ones as they do now
    main.after(link)
  }

  private turnLeftToRight(): void {
    // Exactly the page as it is for every left-to-right language: the normal styles, and no `dir` at all
    const main = this.mainStyles()
    if (main) {
      main.disabled = false
    }
    this.rtlLink?.remove()
    this.rtlLink = null
    this.document.documentElement.removeAttribute('dir')
    this.rtl.set(false)
  }
}
