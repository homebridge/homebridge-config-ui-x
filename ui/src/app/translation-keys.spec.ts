/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'

/**
 * A translation key used in the UI but missing from en.json shows on screen as
 * the key itself, such as `accessories.bridge`, in every language. `npm run
 * lang-sync` copies English strings out to the other languages, but never checks
 * this direction, so this reads every template and code file for quoted keys.
 * Keys built from pieces at run time (such as a category name) are not seen here.
 */
const english = import.meta.glob<string>('/src/i18n/en.json', { query: '?raw', import: 'default', eager: true })

const sources = import.meta.glob<string>(['/src/app/**/*.ts', '/src/app/**/*.html', '!/src/app/**/*.spec.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

// Messages that a plugin's own settings screen sends to the UI. They look like
// keys but are never translated
const NOT_KEYS = new Set([
  'config.get',
  'config.save',
  'config.update',
  'config.schema',
  'form.create',
  'form.end',
  'toast.success',
  'toast.error',
  'toast.warning',
  'toast.info',
])

const languages = import.meta.glob<string>('/src/i18n/*.json', { query: '?raw', import: 'default', eager: true })

describe('translation keys', () => {
  it('names the limits of a port by their places in every language, so a text cannot say another number than the check', () => {
    const wrong = Object.entries(languages).filter(([, source]) => {
      const text: string = JSON.parse(source)['settings.matter.port_desc']
      return !text.includes('{{min}}') || !text.includes('{{max}}') || /\d/.test(text)
    })

    expect(Object.keys(languages).length).toBeGreaterThanOrEqual(29)
    expect(wrong.map(([path]) => path)).toEqual([])
  })

  it('has an english string for every key the ui uses', () => {
    const keys = new Set(Object.keys(JSON.parse(english['/src/i18n/en.json'])))
    // Only strings that start like a real key are checked, so paths and other dotted text are not
    const areas = new Set([...keys].map(key => key.split('.')[0]))

    const missing: string[] = []
    for (const [path, source] of Object.entries(sources)) {
      for (const match of source.matchAll(/['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_-]+)+)['"`]/g)) {
        const key = match[1]
        // A file name, such as config.json, is not a key
        const isFileName = /\.(?:json|ts|js|html|scss|css|png|svg|webp|jpg|sh)$/.test(key)
        if (areas.has(key.split('.')[0]) && !keys.has(key) && !NOT_KEYS.has(key) && !isFileName) {
          missing.push(`${key} (${path})`)
        }
      }
    }

    expect(Object.keys(sources).length).toBeGreaterThan(400)
    expect(missing).toEqual([])
  })

  it('has no english left in labels that were once written straight into the page', () => {
    // Each was translated once. A screen reader reads the image descriptions aloud
    const once = [
      /<span class="text-start">Bridge<\/span>/,
      />Child Bridge<\/span>/,
      /<div>(Step|Min|Max): \{\{/,
      /^\s*(Valid|Value):\s*$/m,
      /alt="(Plugin Icon|Homebridge Logo|Current Wallpaper)"/,
      /aria-label="Close"/,
      /'Port 5353, 8080, and 8443/,
      /originally created by\s*<a/,
    ]

    const found = Object.entries(sources)
      .flatMap(([path, source]) => once.filter(pattern => pattern.test(source)).map(pattern => `${pattern} (${path})`))
    expect(found).toEqual([])
  })
})
