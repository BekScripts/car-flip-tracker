import { describe, expect, it } from 'vitest'
import { COLOR_TOKENS, TYPE_SIZES } from './dev/tokens.ts'

const stylesheets = import.meta.glob<string>('./**/*.css', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const indexCss = stylesheets['./index.css'] ?? ''

/** The custom properties a stylesheet declares. */
function declared(css: string) {
  return [...css.matchAll(/(--[\w-]+)\s*:/g)].flatMap((match) => match[1] ?? [])
}

describe('stylesheets', () => {
  it('take every color from index.css', () => {
    expect(indexCss).toContain('--surface:')
    expect(stylesheets['./cars/cars.css']).toContain('.chip')
    const written = Object.entries(stylesheets)
      .filter(([path]) => path !== './index.css')
      .flatMap(([path, css]) =>
        [...css.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|light-dark)\(/gi)].map(
          (match) => `${path}: ${match[0]}`,
        ),
      )
    expect(written).toEqual([])
  })

  it('only use custom properties that are declared', () => {
    const known = new Set(Object.values(stylesheets).flatMap(declared))
    const unknown = Object.entries(stylesheets).flatMap(([path, css]) =>
      [...css.matchAll(/var\((--[\w-]+)/g)]
        .flatMap((match) => match[1] ?? [])
        .filter((name) => !known.has(name))
        .map((name) => `${path}: ${name}`),
    )
    expect(unknown).toEqual([])
  })

  it('show every color and type size of index.css on the component page', () => {
    const colors = [...indexCss.matchAll(/--([\w-]+):\s*(?:#|rgb\()/g)].flatMap(
      (match) => match[1] ?? [],
    )
    const sizes = declared(indexCss).filter((name) => name.startsWith('--font-size-'))
    expect(new Set(colors)).toEqual(new Set(COLOR_TOKENS))
    expect(new Set(sizes)).toEqual(new Set(TYPE_SIZES.map(({ token }) => `--${token}`)))
  })

  it('leave room for the focus ring above and below what scrolls into view, at every width', () => {
    const css = stylesheets['./AppShell.css'] ?? ''
    const rules = [...css.matchAll(/html:has\(\.tab-bar\) \{([^}]*)\}/g)].map((match) => match[1])
    const besideTheBar = 'calc\\(var\\(--tab-bar-height\\) .*\\+ 1rem\\)'
    // On a phone the tab bar is at the bottom, from 48rem on at the top, and from 64rem on at the side.
    expect(rules).toHaveLength(3)
    expect(rules[0]).toMatch(/scroll-padding-top: 1rem;/)
    expect(rules[0]).toMatch(new RegExp(`scroll-padding-bottom: ${besideTheBar};`))
    expect(rules[1]).toMatch(new RegExp(`scroll-padding-top: ${besideTheBar};`))
    expect(rules[1]).toMatch(/scroll-padding-bottom: 1rem;/)
    expect(rules[2]).toMatch(/scroll-padding-top: 1rem;/)
    expect(rules[2]).toMatch(/scroll-padding-bottom: 1rem;/)
  })

  it('only measure the page beside the side menu, so that a phone never gets the rules for it', () => {
    const css = stylesheets['./AppShell.css'] ?? ''
    const [before = '', beside = '', ...more] = css.split('@media (min-width: 64rem) {')
    expect(more).toEqual([])
    expect(before).not.toContain('container')
    expect(beside).toContain('container: page / inline-size;')
    expect(beside).toContain('@container page (width < 45rem)')
    // The name is used nowhere else.
    const named = Object.entries(stylesheets).filter(([, each]) => /@container page\b/.test(each))
    expect(named.map(([path]) => path)).toEqual(['./AppShell.css'])
  })

  it('keep the scrolling in the side menu only while it scrolls', () => {
    const rules = (stylesheets['./AppShell.css'] ?? '').match(/[^{}]+\{[^{}]*overscroll-behavior[^{}]*\}/g)
    expect(rules).toHaveLength(1)
    expect(rules?.[0]).toMatch(/\.tab-bar--longer \{\s*overscroll-behavior: contain;\s*\}/)
  })

  it('keep a button beside the title as wide as its words, also inside something else', () => {
    // At full width, two buttons in a row share the room and break their words.
    expect(stylesheets['./components/PageBand.css']).toMatch(
      /\.page-band--beside \.page-band__actions \.button \{\s*width: auto;\s*\}/,
    )
  })

  it('fix nothing to the window but the tab bar, sheets and toasts, which are not in the page', () => {
    const fixed = Object.entries(stylesheets).filter(([, css]) => /position:\s*fixed/.test(css))
    expect(fixed.map(([path]) => path).sort()).toEqual([
      './AppShell.css',
      './components/Sheet.css',
      './components/Toast.css',
    ])
  })
})
