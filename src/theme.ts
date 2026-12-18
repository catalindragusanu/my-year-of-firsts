/**
 * Canvas exports cannot use CSS variables directly, so this reads the same design tokens
 * from tokens.css at draw time. Fallbacks match tokens.css for environments without CSS.
 */
const fallback = {
  'ink-950': '#100f0f', 'ink-900': '#15171c', 'ink-800': '#211913', 'ink-700': '#30261f',
  'copper-700': '#754321', 'copper-600': '#805e41', 'copper-500': '#b88e62',
  'champagne-200': '#f4d3a8', 'champagne-50': '#fff0da', 'gold-300': '#ffd293', 'gold-400': '#ffbc69',
  'steel-600': '#31485f', 'text-muted': '#dbc8b3',
  'font-sans': "'Plus Jakarta Sans Variable', 'Segoe UI', system-ui, sans-serif",
  'font-display': "'Plus Jakarta Sans Variable', 'Segoe UI', system-ui, sans-serif",
}
export type Token = keyof typeof fallback
export type Theme = Record<Token, string>

export function readTheme(): Theme {
  const css = getComputedStyle(document.documentElement)
  const theme = {} as Theme
  for (const key of Object.keys(fallback) as Token[]) theme[key] = css.getPropertyValue('--' + key).trim() || fallback[key]
  return theme
}

/** A token colour at `opacity` (0–1), for canvas gradients and fills. */
export function withAlpha(color: string, opacity: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1]
  if (!hex) return color // a non-hex token is drawn opaque rather than wrongly
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16))
  return `rgba(${r},${g},${b},${opacity})`
}

/**
 * Waits until the bundled font faces used by exports are ready, so the first PNG is not
 * drawn in a fallback font. Gives up after `timeout` ms and draws with the fallback stack.
 */
export async function fontsReady(theme: Theme, timeout = 3000): Promise<void> {
  if (!('fonts' in document)) return
  const loads = [`500 32px ${theme['font-sans']}`, `700 32px ${theme['font-sans']}`, `italic 800 32px ${theme['font-display']}`]
    .map(font => document.fonts.load(font, '2027 Aa'))
  await Promise.race([Promise.allSettled(loads), new Promise(resolve => setTimeout(resolve, timeout))])
}
