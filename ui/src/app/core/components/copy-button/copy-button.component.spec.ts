import { ComponentFixture, TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyButtonComponent } from '@/app/core/components/copy-button/copy-button.component'
import { provideTestTranslate } from '@/testing/providers'

describe('CopyButtonComponent', () => {
  let fixture: ComponentFixture<CopyButtonComponent>
  let writeText: ReturnType<typeof vi.fn>

  const button = () => fixture.nativeElement.querySelector('button') as HTMLButtonElement
  const hasTick = () => fixture.nativeElement.querySelector('.fa-check') !== null
  const setClipboard = (value: unknown) => Object.defineProperty(window.navigator, 'clipboard', { value, configurable: true })
  const click = async () => {
    button().click()
    await vi.advanceTimersByTimeAsync(0)
    fixture.detectChanges()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    writeText = vi.fn(async () => undefined)
    setClipboard({ writeText })
    TestBed.configureTestingModule({
      providers: [
        ...provideTestTranslate(),
      ],
    })
    fixture = TestBed.createComponent(CopyButtonComponent)
    fixture.componentRef.setInput('text', 'sudo command')
    fixture.detectChanges()
    document.body.appendChild(fixture.nativeElement)
  })

  afterEach(() => {
    vi.useRealTimers()
    setClipboard(undefined)
    delete (document as any).execCommand
  })

  it('copies the text, and shows a tick for three seconds', async () => {
    expect(hasTick()).toBe(false)

    await click()
    expect(writeText).toHaveBeenCalledWith('sudo command')
    expect(hasTick()).toBe(true)
    expect(fixture.nativeElement.textContent).toContain('common.a11y.copied')

    // A second copy starts the three seconds again
    await vi.advanceTimersByTimeAsync(2000)
    await click()
    await vi.advanceTimersByTimeAsync(2000)
    fixture.detectChanges()
    expect(hasTick()).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)
    fixture.detectChanges()
    expect(hasTick()).toBe(false)
  })

  // On http there is no clipboard at all
  it('copies in the older way when the browser has no clipboard', async () => {
    setClipboard(undefined)
    let selected = ''
    ;(document as any).execCommand = vi.fn(() => {
      selected = (document.activeElement as HTMLTextAreaElement).value
      return true
    })
    button().focus()

    await click()

    expect(selected).toBe('sudo command')
    expect(hasTick()).toBe(true)
    expect(document.querySelectorAll('textarea')).toHaveLength(0)
    expect(document.activeElement).toBe(button())
  })

  it('shows no tick when nothing was copied', async () => {
    setClipboard(undefined)
    ;(document as any).execCommand = vi.fn(() => false)

    await click()

    expect(hasTick()).toBe(false)
    expect(document.querySelectorAll('textarea')).toHaveLength(0)
  })
})
