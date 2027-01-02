/// <reference types="vite/client" />
import { compileString } from 'sass'
import { describe, expect, it } from 'vitest'

/**
 * Text has to stand out from what is behind it: the accessibility rule (WCAG AA) asks for 4.5 to 1. A theme colour
 * that is light (orange, cyan) fails that as text on a white page, and a dark one (deep purple, indigo) fails it on a
 * dark page, so the themes draw text in a shade of the colour that can be read.
 *
 * This reads the real style files, works out the colours of every theme, light and dark, and checks each text
 * against what it is drawn on. A new theme is checked too, as the list of themes comes from the style files.
 */
const sources = import.meta.glob<string>(
  [
    '/src/scss/themes/*.scss',
    '/src/scss/components/toastr.scss',
    '/src/scss/components/json-schema-form.scss',
    '/src/app/shared/layout/sidebar/sidebar.component.scss',
  ],
  { query: '?raw', import: 'default', eager: true },
)

const NEEDED = 4.5

// A shape that is not text (the ring of a radio button, an icon) needs 3 to 1 (WCAG 1.4.11)
const NEEDED_FOR_A_SHAPE = 3

type Rgb = readonly [number, number, number]
type Rules = Map<string, Map<string, string>>

/** The style file as the browser gets it. The helper file of the themes is found, anything else that is loaded is empty */
function compile(path: string): string {
  return compileString(sources[path], {
    importers: [
      {
        canonicalize: url => new URL(url.endsWith('contrast')
          ? 'memory:contrast'
          : 'memory:nothing'),
        load: url => ({
          contents: url.pathname === 'contrast'
            ? sources['/src/scss/themes/_contrast.scss']
            : '',
          syntax: 'scss',
        }),
      },
    ],
    silenceDeprecations: ['import'],
  }).css
}

/** Each selector with its declarations. A rule inside `@media` counts like any other, and a later value replaces an earlier one */
function parse(css: string): Rules {
  const rules: Rules = new Map()
  for (const [, selectors, body] of css.replaceAll(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const selector of selectors.split(',').map(one => one.trim().replaceAll(/\s+/g, ' '))) {
      const declarations = rules.get(selector) ?? new Map<string, string>()
      for (const declaration of body.split(';')) {
        const colon = declaration.indexOf(':')
        if (colon > 0) {
          declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).replace('!important', '').trim())
        }
      }
      rules.set(selector, declarations)
    }
  }
  return rules
}

function rgb(value: string): Rgb {
  const named: Record<string, string> = { white: '#ffffff', black: '#000000' }
  const text = named[value] ?? value
  const hex = /^#([0-9a-f]{6})$/i.exec(text)
  if (hex) {
    return [0, 2, 4].map(at => Number.parseInt(hex[1].slice(at, at + 2), 16)) as unknown as Rgb
  }
  const parts = /^rgb\(([^)]+)\)$/.exec(text)?.[1].split(',').map(part => part.trim())
  if (parts?.length !== 3) {
    throw new Error(`Not a plain colour: ${value}`)
  }
  return parts.map(part => Math.round(part.endsWith('%')
    ? Number.parseFloat(part) * 2.55
    : Number(part))) as unknown as Rgb
}

function luminance(colour: Rgb): number {
  const [red, green, blue] = colour.map((channel) => {
    const value = channel / 255
    return value <= 0.04045
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function ratio(one: string, other: string): number {
  const [light, dark] = [
    luminance(rgb(one)),
    luminance(rgb(other)),
  ].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

const light = parse(compile('/src/scss/themes/themes-light.scss'))
const dark = parse(compile('/src/scss/themes/themes-dark.scss'))
const toasts = parse(compile('/src/scss/components/toastr.scss'))
const pluginForm = parse(compile('/src/scss/components/json-schema-form.scss'))
const menu = parse(compile('/src/app/shared/layout/sidebar/sidebar.component.scss'))

/** The names of the themes of a style file: orange, red and so on */
function themesOf(rules: Rules, prefix: string): string[] {
  const names = new Set<string>()
  for (const selector of rules.keys()) {
    const name = new RegExp(`^\\.${prefix}([a-z-]+?)(?=[ .:]|$)`).exec(selector)?.[1]
    if (name) {
      names.add(name)
    }
  }
  return [...names].sort()
}

const LIGHT_THEMES = themesOf(light, 'config-ui-x-')
const DARK_THEMES = themesOf(dark, 'config-ui-x-dark-mode-')

/** What one check compares: a text, as a selector of the theme or a colour, and each thing it is drawn on */
interface Check {
  readonly what: string
  readonly text: string
  readonly on: readonly string[]
}

const WHITE = '#ffffff'

// The light themes: the page is #f4f4f4, a card is white, an alert is #eeeeee and an accessory tile is #e0e0e0.
// #ebe9f1 is the card of the login page at its darkest, which a field in focus lets through
const LIGHT_HOVERS = [
  'a.card-link:hover',
  '.card-link-title:hover',
  '.icon-button:hover',
  '.icon-button-reset:hover',
  '.widget-control-button:hover',
  '.widget-toolbar-button:hover',
  '.search-bar-clear:hover',
]
const LIGHT_CHECKS: readonly Check[] = [
  {
    what: 'a title in the theme colour',
    text: '.primary-text',
    on: ['#f4f4f4', WHITE],
  },
  {
    what: 'a title on the black logs page',
    text: '.bg-black .primary-text',
    on: ['#000000'],
  },
  {
    what: 'a link in an alert',
    text: '.alert a',
    on: ['.alert'],
  },
  ...LIGHT_HOVERS.map(hover => ({
    what: `${hover} under the mouse`,
    text: hover,
    on: ['#f4f4f4', WHITE],
  })),
  {
    what: 'the text of a button',
    text: '.btn-primary|color',
    on: ['.btn-primary', '.btn-primary:hover'],
  },
  {
    what: 'the text of a badge',
    text: WHITE,
    on: ['.badge-primary', '.badge-beta'],
  },
  {
    what: 'a label of the menu',
    text: '.sidebar .link-wrapper .link .link-row .title',
    on: ['.sidebar', '.sidebar .header'],
  },
  {
    what: 'the name in the header on a phone',
    text: WHITE,
    on: ['.m-header'],
  },
  {
    what: 'the hint in an empty field',
    text: '.form-control::placeholder',
    on: [WHITE, '#ebe9f1'],
  },
  {
    what: 'grey text',
    text: '.grey-text',
    on: [WHITE],
  },
  {
    what: 'grey text on an accessory tile',
    text: '.accessory-box .grey-text',
    on: ['#e0e0e0', WHITE],
  },
  {
    what: 'red text on an accessory tile',
    text: '.accessory-box .red-text',
    on: ['#e0e0e0', WHITE],
  },
  {
    what: 'a small grey note',
    text: '.text-secondary',
    on: ['#f4f4f4', WHITE],
  },
]

// The dark themes: the page is black, a card is #2b2b2b, a dialog is #242424, a menu is #222222 and a field is #333333
const DARK_HOVERS = [...LIGHT_HOVERS, '.table-hover tbody tr:hover']
const DARK_CHECKS: readonly Check[] = [
  {
    what: 'a title in the theme colour',
    text: '.primary-text',
    on: ['#000000', '#2b2b2b', '#242424'],
  },
  {
    what: 'a link',
    text: 'a',
    on: ['#000000', '#2b2b2b', '#242424'],
  },
  {
    what: 'a link that looks like a button',
    text: '.btn-link.primary-text',
    on: ['#2b2b2b'],
  },
  {
    what: 'a link in an alert',
    text: '.alert a',
    on: ['.alert'],
  },
  {
    what: 'the title of a dialog',
    text: '.modal-title',
    on: ['.modal-header'],
  },
  ...DARK_HOVERS.map(hover => ({
    what: `${hover} under the mouse`,
    text: hover,
    on: ['#000000', '#2b2b2b'],
  })),
  {
    what: 'the text of a button',
    text: '.btn-primary|color',
    on: ['.btn-primary', '.btn-primary:hover'],
  },
  {
    what: 'the text of a badge in a list',
    text: '.list-group-item .badge-primary|color',
    on: ['.list-group-item .badge-primary'],
  },
  {
    what: 'the text of a beta badge',
    text: '.badge-beta|color',
    on: ['.badge-beta'],
  },
  {
    what: 'a label of the menu',
    text: '.sidebar .link-wrapper .link .link-row .title',
    on: ['.sidebar'],
  },
  {
    what: 'the hint in an empty field',
    text: '.form-control::placeholder',
    on: ['#333333', '#242424'],
  },
  {
    what: 'code',
    text: 'code',
    on: ['#2b2b2b'],
  },
  {
    what: 'the star of a field that must be filled in',
    text: 'app-required-indicator',
    on: ['#2b2b2b', '#242424'],
  },
  {
    what: 'red text',
    text: '.red-text',
    on: ['#2b2b2b'],
  },
  {
    what: 'grey text on a tile that is on',
    text: '.accessory-on .grey-text',
    on: [WHITE],
  },
  {
    what: 'red text on a tile that is on',
    text: '.accessory-on .red-text',
    on: [WHITE],
  },
  {
    what: 'a small grey note',
    text: '.text-secondary',
    on: ['#000000', '#2b2b2b', '#222222'],
  },
]

/**
 * The colour a check names. `.selector` is the text colour of that rule of the theme, or, as something to draw on,
 * its background. `.selector|color` is the text colour, and white where the theme leaves it as Bootstrap has it.
 */
function colour(rules: Rules, theme: string, name: string, role: 'text' | 'background'): string {
  if (name.startsWith('#')) {
    return name
  }
  const [selector, fallback] = name.split('|')
  const joined = selector.startsWith('.bg-black')
    ? `${theme}${selector}`
    : `${theme} ${selector}`
  const declarations = rules.get(joined)
  const value = role === 'text'
    ? declarations?.get('color')
    : declarations?.get('background-color') ?? declarations?.get('background')
  if (value === undefined && fallback && role === 'text') {
    return WHITE
  }
  if (value === undefined) {
    throw new Error(`The theme has no ${role} colour for "${joined}"`)
  }
  return value
}

/** Each text of a theme that cannot be read, as "what: colour on colour = ratio". Empty when all can */
function unreadable(rules: Rules, theme: string, checks: readonly Check[]): string[] {
  const found: string[] = []
  for (const check of checks) {
    const text = colour(rules, theme, check.text, 'text')
    for (const name of check.on) {
      const behind = colour(rules, theme, name, 'background')
      const value = ratio(text, behind)
      if (value < NEEDED) {
        found.push(`${check.what}: ${text} on ${behind} = ${value.toFixed(2)}`)
      }
    }
  }
  return found
}

describe('the contrast of the themes', () => {
  it('works out contrast as the accessibility rule does', () => {
    expect(ratio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(ratio('#ffffff', '#ffffff')).toBe(1)
    // The two examples of the review: the default purple as a link on a dark card, and white on the orange button
    expect(ratio('#673ab7', '#2b2b2b')).toBeCloseTo(1.93, 2)
    expect(ratio('#ffffff', '#ff9800')).toBeCloseTo(2.16, 2)
  })

  it('finds the themes in the style files, the same ones light and dark', () => {
    expect(LIGHT_THEMES.length).toBeGreaterThanOrEqual(13)
    expect(LIGHT_THEMES).toContain('deep-purple')
    expect(LIGHT_THEMES).toContain('orange')
    expect(DARK_THEMES).toEqual(LIGHT_THEMES)
  })

  it.each(LIGHT_THEMES)('can be read in the light %s theme', (theme) => {
    expect(unreadable(light, `.config-ui-x-${theme}`, LIGHT_CHECKS)).toEqual([])
  })

  it.each(DARK_THEMES)('can be read in the dark %s theme', (theme) => {
    expect(unreadable(dark, `.config-ui-x-dark-mode-${theme}`, DARK_CHECKS)).toEqual([])
  })

  it.each(['success', 'error', 'info', 'warning'])('can be read on a %s toast', (kind) => {
    const fill = toasts.get(`.toast-${kind}`)?.get('background-color')

    expect(fill).toBeDefined()
    expect(ratio(WHITE, fill!)).toBeGreaterThanOrEqual(NEEDED)
  })

  it('keeps a theme colour that can already be read as it is', () => {
    // The default theme in a light page, and orange in a dark page, are readable as they are
    expect(rgb(colour(light, '.config-ui-x-deep-purple', '.primary-text', 'text'))).toEqual(rgb('#673ab7'))
    expect(rgb(colour(light, '.config-ui-x-deep-purple', '.btn-primary', 'background'))).toEqual(rgb('#673ab7'))
    expect(rgb(colour(dark, '.config-ui-x-dark-mode-orange', '.primary-text', 'text'))).toEqual(rgb('#ffa000'))
  })

  it('changes a theme colour that cannot be read no more than it has to', () => {
    // One step back towards the theme colour and the text could not be read any more
    const shade = rgb(colour(dark, '.config-ui-x-dark-mode-deep-purple', '.primary-text', 'text'))
    const step = ([0x67, 0x3A, 0xB7] as const).map((from, at) => shade[at] - Math.ceil((255 - from) / 100))
    const closer = `rgb(${step.join(', ')})`

    expect(ratio(`rgb(${shade.join(', ')})`, '#2b2b2b')).toBeGreaterThanOrEqual(NEEDED)
    expect(ratio(closer, '#2b2b2b')).toBeLessThan(NEEDED)
  })

  describe('the menu', () => {
    const ROW = '.sidebar .link-wrapper .link .link-row'

    it.each(LIGHT_THEMES)('shows the icon of the open page in the light %s theme', (theme) => {
      const icon = colour(light, `.config-ui-x-${theme}`, `${ROW}.active i`, 'text')
      const bar = colour(light, `.config-ui-x-${theme}`, '.sidebar', 'background')

      expect(ratio(icon, bar)).toBeGreaterThanOrEqual(NEEDED_FOR_A_SHAPE)
    })

    it('keeps the theme colour of the open page icon, only as much lighter as it has to be', () => {
      // One step back towards the theme colour and the icon would not stand out from the menu any more
      const bar = colour(light, '.config-ui-x-deep-purple', '.sidebar', 'background')
      const shade = rgb(colour(light, '.config-ui-x-deep-purple', `${ROW}.active i`, 'text'))
      const step = ([0x67, 0x3A, 0xB7] as const).map((from, at) => shade[at] - Math.ceil((255 - from) / 100))

      expect(ratio(`rgb(${step.join(', ')})`, bar)).toBeLessThan(NEEDED_FOR_A_SHAPE)
    })

    /**
     * How strong a selector is: the number of its classes, attributes and states. Angular adds one attribute to
     * each part of a selector of a component, which makes a rule of the menu component stronger than it looks.
     */
    const strength = (selector: string, ofComponent = false) => (selector.match(/\.[\w-]+|:[\w-]+|\[[^\]]+\]/g) ?? []).length
      + (ofComponent
        ? selector.trim().split(/\s+/).length
        : 0)

    it('colours the row under the mouse: the themes win over the plain button look of the menu component', () => {
      // A row is a button, and the menu component takes the grey of a button away. That rule must stay the weaker one
      const plain = [
        ...menu.entries(),
      ]
        .filter(([selector, declarations]) => selector.endsWith('.link-row') && declarations.has('background'))
        .map(([selector]) => selector)
      const themes = [
        ...LIGHT_THEMES.map(theme => [light, `.config-ui-x-${theme} ${ROW}:hover`] as const),
        ...DARK_THEMES.map(theme => [dark, `.config-ui-x-dark-mode-${theme} ${ROW}:hover`] as const),
      ]

      expect(plain).toHaveLength(1)
      expect(themes).toHaveLength(LIGHT_THEMES.length + DARK_THEMES.length)
      for (const [rules, hover] of themes) {
        expect(rules.get(hover)?.get('background')).toBeDefined()
        expect(strength(plain[0], true)).toBeLessThan(strength(hover))
      }
    })
  })

  describe('a radio button in the settings of a plugin', () => {
    // In a dark theme the dialog is #242424 and the card of the form is #2b2b2b
    it.each(DARK_THEMES)('shows its ring, and its dot when it is chosen, in the dark %s theme', (theme) => {
      const radio = `.config-ui-x-dark-mode-${theme} .modal-body input[type=radio]`
      const ring = dark.get(radio)?.get('border-color')
      const fill = dark.get(`${radio}:checked`)?.get('background-color')
      const dot = /fill='%23([0-9a-f]{3})'/.exec(dark.get(`${radio}:checked`)?.get('--bs-form-check-bg-image') ?? '')?.[1]

      expect(ring).toBeDefined()
      expect(fill).toBeDefined()
      expect(dot).toBeDefined()
      for (const behind of ['#242424', '#2b2b2b']) {
        expect(ratio(ring!, behind)).toBeGreaterThanOrEqual(NEEDED_FOR_A_SHAPE)
      }
      expect(ratio(`#${dot!.replaceAll(/(.)/g, '$1$1')}`, fill!)).toBeGreaterThanOrEqual(NEEDED_FOR_A_SHAPE)
    })

    it('has space between the button and its text', () => {
      const space = pluginForm.get('json-schema-form input[type=radio].form-check-input')?.get('margin-right')

      expect(Number.parseFloat(space ?? '0')).toBeGreaterThan(0)
    })
  })
})
