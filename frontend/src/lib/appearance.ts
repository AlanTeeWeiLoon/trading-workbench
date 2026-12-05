/**
 * App-wide look-and-feel preferences (Preferences → Appearance): theme, text
 * size, the gradient colour layer, animations. Device-local (localStorage) — a phone
 * and a desk monitor usually want different sizes — and applied as classes /
 * a root font size on <html> by <ApplyAppearance/>, so every page follows.
 */
import { useEffect } from 'react'
import { useLocalState } from '../hooks/usePersistentState'

export type TextSize = 'sm' | 'md' | 'lg' | 'xl'
/** Root font size per choice. The whole type scale and spacing are rem-based,
 *  so this scales the app evenly. */
export const TEXT_SIZES: { id: TextSize; label: string; px: number }[] = [
  { id: 'sm', label: 'Small', px: 15 },
  { id: 'md', label: 'Default', px: 16 },
  { id: 'lg', label: 'Large', px: 17 },
  { id: 'xl', label: 'Larger', px: 18 },
]

export type ThemeId = 'teal' | 'amber' | 'champagne' | 'sapphire' | 'amethyst' | 'rose' | 'platinum'
/** The colour themes. Their CSS (brand + tinted greys) lives in index.css
 *  under html[data-theme-accent]; Deep Teal is the default @theme values.
 *  `swatch` = [page, card, brand, brand-2] for the picker. */
export const THEMES: { id: ThemeId; label: string; feel: string; swatch: [string, string, string, string] }[] = [
  { id: 'teal', label: 'Deep Teal', feel: 'Calm and focused', swatch: ['#070c0e', '#0f171a', '#2ec5d3', '#8be6ee'] },
  { id: 'sapphire', label: 'Sapphire', feel: 'Pro terminal', swatch: ['#080b12', '#111622', '#4f8dff', '#8fb8ff'] },
  { id: 'champagne', label: 'Champagne', feel: 'Quiet luxury', swatch: ['#0b0a08', '#171512', '#d6b46f', '#f1dcaa'] },
  { id: 'amethyst', label: 'Amethyst', feel: 'Modern, lively', swatch: ['#0b0910', '#15121d', '#a37cff', '#d2b8ff'] },
  { id: 'rose', label: 'Rose Copper', feel: 'Warm, personal', swatch: ['#0d0a09', '#191412', '#e9967a', '#ffc9b2'] },
  { id: 'platinum', label: 'Platinum', feel: 'Minimal silver', swatch: ['#09090a', '#141416', '#e8eaee', '#ffffff'] },
  { id: 'amber', label: 'Amber Gold', feel: 'The original', swatch: ['#0d0d0d', '#1a1a19', '#fab219', '#ffd36b'] },
]
export const useTheme = () => useLocalState<ThemeId>('ui.theme', 'teal')

export const useTextSize = () => useLocalState<TextSize>('ui.textSize', 'md')
/** The gradient colour layer (index.css) — off = flat fills. */
export const useGradients = () => useLocalState<boolean>('ui.gradients', true)
/** Entrance / hover animations — off = still UI (beyond the OS reduced-motion). */
export const useMotion = () => useLocalState<boolean>('ui.motion', true)

export type ReadTone = 'bright' | 'soft' | 'softer' | 'dim'
/** Brightness of long reading text (notes, summaries, answers) — index.css
 *  html[data-read-tone]. Softer is the default: pure white on the near-black
 *  page glares ("halation") on long reads. `sample` is for the picker. */
export const READ_TONES: { id: ReadTone; label: string; sample: string }[] = [
  { id: 'bright', label: 'Bright', sample: '#d3dfe1' },
  { id: 'soft', label: 'Soft', sample: '#b5c9cd' },
  { id: 'softer', label: 'Softer', sample: '#a3b2b4' },
  { id: 'dim', label: 'Dim', sample: '#91a1a3' },
]
export const useReadTone = () => useLocalState<ReadTone>('ui.readTone', 'softer')
/** Focus Paragraph: dim every section of a long note but the one you're on. */
export const useReadFocus = () => useLocalState<boolean>('ui.readFocus', false)

/** Mount once (App): mirrors the appearance preferences onto <html>. */
export function ApplyAppearance() {
  const [size] = useTextSize()
  const [grad] = useGradients()
  const [motion] = useMotion()
  const [theme] = useTheme()
  const [tone] = useReadTone()
  const [focus] = useReadFocus()
  useEffect(() => {
    const el = document.documentElement
    if (theme === 'teal' || !THEMES.some((t) => t.id === theme)) el.removeAttribute('data-theme-accent')
    else el.setAttribute('data-theme-accent', theme)
    const page = THEMES.find((t) => t.id === theme)?.swatch[0] ?? THEMES[0].swatch[0]
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', page)
  }, [theme])
  useEffect(() => {
    const px = TEXT_SIZES.find((t) => t.id === size)?.px ?? 16
    document.documentElement.style.fontSize = px === 16 ? '' : `${px}px`
  }, [size])
  useEffect(() => {
    document.documentElement.classList.toggle('no-grad', !grad)
  }, [grad])
  useEffect(() => {
    document.documentElement.classList.toggle('still', !motion)
  }, [motion])
  useEffect(() => {
    const el = document.documentElement
    if (tone === 'softer') el.removeAttribute('data-read-tone')
    else el.setAttribute('data-read-tone', tone)
  }, [tone])
  useEffect(() => {
    document.documentElement.classList.toggle('read-focus', focus)
  }, [focus])
  return null
}
