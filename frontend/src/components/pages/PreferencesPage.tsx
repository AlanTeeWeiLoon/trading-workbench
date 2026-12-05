import { useEffect, useMemo, useState } from 'react'
import { PUSH_KINDS, PUSH_KINDS_KEY, type PushKind } from '../dashboard/ActivityWatcher'
import { PhonePush } from '../system/PhonePush'
import { getCandles } from '../../api/client'
import { useCostBasis } from '../../lib/costBasis'
import { useLocalState } from '../../hooks/usePersistentState'
import { READ_TONES, TEXT_SIZES, THEMES, useGradients, useMotion, useReadFocus, useReadTone, useTextSize, useTheme } from '../../lib/appearance'
import { ReadableText } from '../ui/ReadableText'
import { useCurrency } from '../../lib/currency'
import { SECTIONS as DASH_SECTIONS, WIDGETS, useDashboardLayout, type SectionId, type Size, type WidgetId } from '../../lib/dashboardLayout'
import { useEmaPeriods, useIndicatorSettings, useSmaPeriods } from '../../lib/emaPrefs'
import { setHints, useHints } from '../../lib/hints'
import { DEFAULT_INDICATORS, DEFAULT_USER_EMAS, DEFAULT_USER_SMAS, INDICATOR_FIELDS, type IndicatorSettings } from '../../lib/sma'
import { DEFAULT_GROUP_ORDER, STOCK_GROUP_META, STOCK_PANELS, useStockLayout, type StockGroupId } from '../../lib/stockLayout'
import { pushToast } from '../../lib/toast'
import type { Account, CandlePoint } from '../../types'
import { DRAW_COLORS, LINE_STYLES } from '../charts/ChartDrawings'
import { StockPriceChart } from '../charts/Charts'
import { CATEGORY as TASK_CATS, CATEGORY_ORDER as TASK_ORDER } from '../layout/DailyTasks'
import { ICONS, SECTIONS as NAV_SECTIONS } from '../layout/Sidebar'
import { StockCustomize } from '../stock/StockCustomize'
import { useConfirm } from '../ui/ConfirmDialog'
import { PAGE_SIZES } from '../ui/Pager'
import { PageIcon } from '../ui/PageIcon'
import { RealAmountsToggle, useRealShown } from '../../lib/privacy'
import { useAccount } from '../../lib/account'
import { BounceSwitch } from '../strategies/BounceSwitch'
import { BOUNCE_VARIANTS, useStrategyToggles } from '../../lib/strategyToggle'

/* Preferences — every way to shape the app, on one page. Each section pairs
 * its controls with a live preview; every change applies at once and saves on
 * its own (layouts and chart settings to the backend so the PC and phone share
 * them; look-and-feel per device). Nothing here owns a setting — it drives the
 * same hooks the pages read, so a page and its preference can never disagree. */

type CatId = 'appearance' | 'privacy' | 'reading' | 'navigation' | 'dashboard' | 'stock' | 'charts' | 'screener' | 'strategies' | 'review'
const CATS: { id: CatId; label: string; sub: string; icon: string; color: string }[] = [
  { id: 'appearance', label: 'Appearance', sub: 'Theme, text size, colours, motion, currency', icon: 'preferences', color: '#fab219' },
  { id: 'privacy', label: 'Privacy', sub: 'Hide the real account amounts', icon: 'account', color: '#22b8cf' },
  { id: 'reading', label: 'Reading', sub: 'Text brightness and focus for long notes', icon: 'learn', color: '#2ec5d3' },
  { id: 'navigation', label: 'Navigation', sub: 'Sidebar and menu items', icon: 'more', color: '#64748b' },
  { id: 'dashboard', label: 'Dashboard', sub: 'Widgets, sizes and order', icon: 'dashboard', color: '#7c6cf0' },
  { id: 'stock', label: 'Stock Page', sub: 'Groups and panels', icon: 'account', color: '#46b3a3' },
  { id: 'charts', label: 'Charts', sub: 'Averages, indicators, drawing', icon: 'signals', color: '#3987e5' },
  { id: 'screener', label: 'Screener', sub: 'Results defaults', icon: 'screener', color: '#22c55e' },
  { id: 'strategies', label: 'Strategies', sub: 'Which Bounce strategy runs (one at a time)', icon: 'strategies', color: '#199e70' },
  { id: 'review', label: 'Daily Review', sub: 'Which reminders you get', icon: 'alerts', color: '#f0739b' },
]

const catOf = (id: CatId) => CATS.find((c) => c.id === id)!

// ---- small building blocks ----------------------------------------------------

function Icon({ name, color, className = 'h-4 w-4' }: { name: string; color?: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke={color ?? 'currentColor'} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name] ?? ICONS.more} />
    </svg>
  )
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors ${on ? 'border-brand/60 bg-brand' : 'border-edge bg-page'}`}
    >
      <span className={`absolute left-0 top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
    </button>
  )
}

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg border border-hairline bg-page p-0.5">
      {options.map((o) => {
        const on = o.id === value
        return (
          <button
            key={String(o.id)}
            type="button"
            onClick={() => onChange(o.id)}
            aria-pressed={on}
            className={`cursor-pointer rounded-md px-3 py-1 text-xs font-semibold transition ${on ? 'bg-brand text-on-brand shadow-sm' : 'text-ink-muted hover:text-ink-2'}`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** One setting: label + help on the left, its control on the right. */
function Setting({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline py-3 first:border-t-0 first:pt-0">
      <div className="min-w-[12rem] flex-1">
        <p className="text-[13.5px] font-semibold text-ink">{title}</p>
        {help && <p className="mt-0.5 text-xs leading-snug text-ink-muted">{help}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

function Preview({ children, note }: { children: React.ReactNode; note?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-edge bg-page/60 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-widest text-ink-muted">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-up" />
        Live Preview{note ? <span className="font-normal normal-case tracking-normal"> · {note}</span> : null}
      </p>
      {children}
    </div>
  )
}

function Section({
  cat,
  onReset,
  controls,
  preview,
  wide,
}: {
  cat: (typeof CATS)[number]
  onReset?: () => void
  controls: React.ReactNode
  preview: React.ReactNode
  /** preview under the controls instead of beside them (charts) */
  wide?: boolean
}) {
  return (
    <section id={`pref-${cat.id}`} className="scroll-mt-24 rounded-2xl border border-hairline bg-surface p-4 sm:p-5" style={{ ['--pc' as string]: cat.color }}>
      <header className="mb-4 flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: `linear-gradient(135deg, ${cat.color}33, ${cat.color}0d)`, boxShadow: `inset 0 0 0 1px ${cat.color}55` }}>
          <Icon name={cat.icon} color={cat.color} className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[17px] font-semibold text-ink">{cat.label}</h3>
          <p className="text-xs text-ink-muted">{cat.sub}</p>
        </div>
        {onReset && (
          <button type="button" onClick={onReset} className="shrink-0 cursor-pointer rounded-full border border-hairline px-3 py-1 text-xs font-semibold text-ink-muted hover:border-edge hover:text-ink">
            Reset
          </button>
        )}
      </header>
      <div className={wide ? 'space-y-4' : 'grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]'}>
        <div className="min-w-0">{controls}</div>
        <div className="min-w-0 xl:sticky xl:top-24 xl:self-start">{preview}</div>
      </div>
    </section>
  )
}

// ---- Privacy --------------------------------------------------------------------

/** Real-account amounts: hidden by default, shown with the PIN for this tab
 *  only (lib/privacy.tsx). The preview is a sample card, masked or not. */
function PrivacySection() {
  const shown = useRealShown()
  const { account, realAvailable } = useAccount()
  return (
    <Section
      cat={catOf('privacy')}
      controls={
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-hairline bg-page/40 p-3">
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-semibold text-ink-2">Real Account Amounts</span>
              <span className="block text-xs text-ink-muted">
                {shown ? 'Shown in this browser tab.' : 'Hidden. Showing them asks for your PIN.'}
              </span>
            </span>
            <RealAmountsToggle variant="row" />
          </div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-ink-muted">
            <li>
              <b className="text-ink-2">Hidden By Default</b>: assets, cash, P&amp;L, quantities and costs of the Real account show as ••••
              everywhere. Paper is never hidden.
            </li>
            <li>
              <b className="text-ink-2">This Tab Only</b>: once shown, a refresh keeps them shown; a new tab, window or device starts hidden
              again.
            </li>
            <li>
              <b className="text-ink-2">Tap To Show</b>: tapping a hidden number also asks for the PIN.
            </li>
            {!realAvailable && <li className="text-warn">No live account is attached right now, so there is nothing to hide.</li>}
            {realAvailable && account !== 'real' && <li>You&apos;re on Paper; this applies when you switch to Real.</li>}
          </ul>
        </div>
      }
      preview={
        <Preview note="a Real account card">
          <div className="rounded-xl border border-hairline bg-surface p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Total Assets</p>
            <p className={`text-xl font-bold tabular-nums ${shown ? 'text-ink' : 'tracking-[0.12em] text-ink-muted'}`}>{shown ? '$24,815.20' : '••••'}</p>
            <p className="mt-1 text-xs text-ink-muted">
              Today <span className={`tabular-nums ${shown ? 'text-up' : 'tracking-[0.12em]'}`}>{shown ? '+$312.44' : '••••'}</span>
            </p>
          </div>
        </Preview>
      }
    />
  )
}

// ---- Appearance -----------------------------------------------------------------

/** The colour themes as swatch cards. The whole app is the preview: picking
 *  one repaints every page at once. */
function ThemePicker() {
  const [theme, setTheme] = useTheme()
  return (
    <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Theme">
      {THEMES.map((t) => {
        const on = theme === t.id
        const [page, card, brand, brand2] = t.swatch
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setTheme(t.id)}
            className={`group cursor-pointer rounded-xl border p-2 text-left transition ${on ? '' : 'border-hairline hover:border-edge'}`}
            style={on ? { borderColor: brand, boxShadow: `0 0 0 1px ${brand}, 0 8px 24px -12px ${brand}` } : undefined}
          >
            <span className="flex h-12 overflow-hidden rounded-lg" style={{ background: page }} aria-hidden>
              <span className="m-1.5 flex flex-1 flex-col justify-between rounded-md p-1.5" style={{ background: card }}>
                <span className="h-1 w-1/2 rounded-full" style={{ background: brand }} />
                <span className="flex gap-1">
                  <span className="h-2.5 flex-1 rounded" style={{ background: `linear-gradient(135deg, ${brand2}, ${brand})` }} />
                  <span className="h-2.5 w-3 rounded bg-up" />
                  <span className="h-2.5 w-3 rounded bg-down" />
                </span>
              </span>
            </span>
            <span className="mt-1.5 flex items-center gap-1 text-[12.5px] font-semibold text-ink">
              {t.label}
              {on && <span style={{ color: brand }}>✓</span>}
            </span>
            <span className="block text-[11px] text-ink-muted">{t.feel}</span>
          </button>
        )
      })}
    </div>
  )
}

function AppearanceSection() {
  const [costBasis, setCostBasis] = useCostBasis()
  const [size, setSize] = useTextSize()
  const [grad, setGrad] = useGradients()
  const [motion, setMotion] = useMotion()
  const [, setTheme] = useTheme()
  const hints = useHints()
  const { display, setDisplay, rate } = useCurrency()
  const money = (usd: number) =>
    `${display === 'SGD' ? 'S$' : '$'}${(display === 'SGD' ? usd * rate : usd).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
  return (
    <Section
      cat={catOf('appearance')}
      onReset={() => {
        setTheme('teal')
        setSize('md')
        setGrad(true)
        setMotion(true)
        setHints(true)
      }}
      controls={
        <>
          <div className="pb-3">
            <p className="text-[13.5px] font-semibold text-ink">Theme</p>
            <p className="mb-2 mt-0.5 text-xs leading-snug text-ink-muted">
              The app's main colour, with the page and card greys tinted to match. Green and red always mean profit and loss, amber always means caution. Saved on this device.
            </p>
            <ThemePicker />
          </div>
          <Setting title="Text Size" help="Scales every page evenly. Saved on this device, so the phone and the PC can differ.">
            <Seg value={size} options={TEXT_SIZES.map((t) => ({ id: t.id, label: t.label }))} onChange={setSize} />
          </Setting>
          <Setting title="Gradient Colours" help="Buttons, badges and tinted cards with a soft gradient. Off = flat colour fills.">
            <Switch on={grad} onChange={setGrad} label="Gradient colours" />
          </Setting>
          <Setting title="Animations" help="Cards rising in, hover lifts, the Daily Review tick and confetti. Off = a still interface.">
            <Switch on={motion} onChange={setMotion} label="Animations" />
          </Setting>
          <Setting title="Help Hints" help="The small explanation lines under panels and controls.">
            <Switch on={hints} onChange={setHints} label="Help hints" />
          </Setting>
          <Setting title="Display Currency" help="Account values and P&L shown in US or Singapore dollars.">
            <Seg value={display} options={[{ id: 'USD', label: 'USD' }, { id: 'SGD', label: 'SGD' }]} onChange={setDisplay} />
          </Setting>
          <Setting title="Position Cost" help="Average = what you paid per share for the shares you hold. Diluted = moomoo's default, which also spreads earlier realized profit or loss on the stock over those shares.">
            <Seg value={costBasis} options={[{ id: 'avg', label: 'Average' }, { id: 'diluted', label: 'Diluted' }]} onChange={setCostBasis} />
          </Setting>
        </>
      }
      preview={
        <Preview>
          <div className={`rounded-xl border border-hairline bg-surface p-3 ${motion ? 'ui-rise' : ''}`} key={`${grad}${motion}`}>
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-ink">Portfolio</span>
              <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[10px] font-bold uppercase text-brand">Paper</span>
            </div>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{money(1020688)}</p>
            <p className="text-xs">
              <span className="rounded bg-up/10 px-1.5 py-0.5 font-semibold text-up">+{money(21754)}</span>{' '}
              <span className="text-ink-muted">open P&amp;L</span>
            </p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-edge">
              <div className="h-full w-2/3 rounded-full bg-brand" />
            </div>
            <div className="mt-3 flex gap-2">
              <span className="flex-1 rounded-lg bg-up py-1.5 text-center text-xs font-bold text-black">▲ Buy</span>
              <span className="flex-1 rounded-lg bg-down py-1.5 text-center text-xs font-bold text-white">▼ Sell</span>
            </div>
            {hints && <p className="mt-2 text-[11px] text-ink-muted">Hint: paper orders never touch real money.</p>}
          </div>
        </Preview>
      }
    />
  )
}

// ---- Reading --------------------------------------------------------------------

const SAMPLE_NOTE = `On Oct. 13, Apple unveiled a suite of smart home devices, highlighted by the HomeView smart speaker with display. Apple also updated its HomePod Mini and its Apple TV 4K hardware.
Why it matters: This is Apple's first full-fledged push into smart home, and we like the lineup. The biggest selling point is integration into Apple's software ecosystem.
The bottom line: We maintain our $290 fair value estimate for wide-moat Apple. The shares remain moderately overvalued to us. Home accessories are about 1% of revenue; iPhone gross margin should hold within 100 basis points year on year.`

function ReadingSection() {
  const [tone, setTone] = useReadTone()
  const [focus, setFocus] = useReadFocus()
  return (
    <Section
      cat={catOf('reading')}
      onReset={() => {
        setTone('softer')
        setFocus(false)
      }}
      controls={
        <>
          <Setting
            title="Text Brightness"
            help="How bright long text is: analyst notes, Insight summaries, news, lessons and answers. Pure white on a dark page glares on a long read; Softer is the default. Saved on this device."
          >
            <div className="inline-flex flex-wrap gap-1 rounded-full border border-hairline bg-page/40 p-0.5" role="radiogroup" aria-label="Text brightness">
              {READ_TONES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={tone === t.id}
                  onClick={() => setTone(t.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    tone === t.id ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                  }`}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.sample }} aria-hidden />
                  {t.label}
                </button>
              ))}
            </div>
          </Setting>
          <Setting title="Focus Paragraph" help="While you read a long note, the other sections dim so the eye stays on one. Hover, or tap a section on the phone.">
            <Switch on={focus} onChange={setFocus} label="Focus paragraph" />
          </Setting>
        </>
      }
      preview={
        <Preview note="a Morningstar note">
          <div className="rounded-xl border border-hairline bg-surface p-3">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Latest Analyst Note</p>
            <p className="mb-2 text-[13.5px] font-semibold text-read-strong">Apple: Is the Walled Garden Now Also the Walled Living Room?</p>
            <ReadableText text={SAMPLE_NOTE} variant="note" size="text-[13px]" />
          </div>
        </Preview>
      }
    />
  )
}

// ---- Navigation -----------------------------------------------------------------

function NavigationSection() {
  const [pinned, setPinned] = useLocalState('nav.pinned', true)
  const [hidden, setHidden] = useLocalState<string[]>('nav.hidden', [])
  const toggle = (view: string) => setHidden((h) => (h.includes(view) ? h.filter((x) => x !== view) : [...h, view]))
  return (
    <Section
      cat={catOf('navigation')}
      onReset={() => {
        setPinned(true)
        setHidden([])
      }}
      controls={
        <>
          <Setting title="Sidebar" help="Always open, or tucked into an icon rail that opens when you rest the pointer on it.">
            <Seg value={pinned ? 'open' : 'auto'} options={[{ id: 'open', label: 'Always Open' }, { id: 'auto', label: 'Auto-Hide' }]} onChange={(v) => setPinned(v === 'open')} />
          </Setting>
          <div className="border-t border-hairline pt-3">
            <p className="text-[13.5px] font-semibold text-ink">Menu Items</p>
            <p className="mt-0.5 text-xs text-ink-muted">Hide pages you don&apos;t use from the sidebar and the phone&apos;s More menu. Links elsewhere still open them.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {NAV_SECTIONS.map((s) => (
                <div key={s.title}>
                  <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-widest text-ink-muted">{s.title}</p>
                  <ul className="space-y-1">
                    {s.links.map((l) => {
                      const off = hidden.includes(l.view)
                      const locked = l.view === 'home'
                      return (
                        <li key={l.view} className={`flex items-center gap-2 rounded-lg border border-hairline px-2.5 py-1.5 ${off ? 'opacity-55' : ''}`}>
                          <span className="text-ink-muted">
                            <Icon name={l.icon} />
                          </span>
                          <span className="flex-1 text-[13px] text-ink-2">{l.label}</span>
                          {locked ? (
                            <span className="text-[10.5px] text-ink-muted">always</span>
                          ) : (
                            <Switch on={!off} onChange={() => toggle(l.view)} label={`Show ${l.label}`} />
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </>
      }
      preview={
        <Preview note={pinned ? 'always open' : 'auto-hide rail'}>
          <div className={`rounded-xl border border-hairline bg-surface py-2 transition-[width] ${pinned ? 'w-48' : 'w-12'}`}>
            {NAV_SECTIONS.map((s, si) => {
              const links = s.links.filter((l) => !hidden.includes(l.view))
              if (!links.length) return null
              return (
                <div key={s.title} className={si ? 'mt-2' : ''}>
                  {pinned ? <p className="px-3 text-[9.5px] font-semibold uppercase tracking-widest text-ink-muted">{s.title}</p> : si > 0 && <div className="mx-3 mb-1 border-t border-hairline" />}
                  {links.map((l) => (
                    <p key={l.view} className="flex items-center gap-2 px-3 py-0.5 text-[12px] text-ink-2">
                      <span className="text-ink-muted">
                        <Icon name={l.icon} className="h-3.5 w-3.5" />
                      </span>
                      {pinned && l.label}
                    </p>
                  ))}
                </div>
              )
            })}
          </div>
        </Preview>
      }
    />
  )
}

// ---- Dashboard ------------------------------------------------------------------

const SPAN: Record<Size, string> = { third: 'col-span-2', half: 'col-span-3', full: 'col-span-6' }
const SIZE_LABEL: Record<Size, string> = { third: '⅓', half: '½', full: 'Full' }

function DashboardSection() {
  const { layout, ops, sizeOf, widgetsIn } = useDashboardLayout()
  const sections = layout.sections as Exclude<SectionId, 'favorites'>[]
  const move = (s: SectionId, id: WidgetId, dir: -1 | 1) => {
    const ids = [...layout.order[s]]
    const i = ids.indexOf(id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    ops.reorder(s, ids)
  }
  const btn = 'grid h-7 w-7 cursor-pointer place-items-center rounded-md border border-hairline text-ink-muted hover:border-edge hover:text-ink disabled:opacity-30'
  return (
    <Section
      cat={catOf('dashboard')}
      onReset={ops.reset}
      controls={
        <div className="space-y-4">
          {sections.map((s, si) => (
            <div key={s}>
              <div className="mb-1.5 flex items-center gap-2">
                <span className="h-3 w-1 rounded-full" style={{ background: DASH_SECTIONS[s].accent }} />
                <p className="flex-1 text-[13px] font-semibold text-ink">{DASH_SECTIONS[s].title}</p>
                <button type="button" className={btn} disabled={si === 0} onClick={() => ops.moveSection(s, -1)} aria-label={`Move ${DASH_SECTIONS[s].title} section up`}>
                  ↑
                </button>
                <button type="button" className={btn} disabled={si === sections.length - 1} onClick={() => ops.moveSection(s, 1)} aria-label={`Move ${DASH_SECTIONS[s].title} section down`}>
                  ↓
                </button>
              </div>
              <ul className="space-y-1">
                {layout.order[s].map((id, i) => {
                  const w = WIDGETS[id]
                  const off = layout.hidden.includes(id)
                  const fav = layout.favorites.includes(id)
                  return (
                    <li key={id} className={`flex flex-wrap items-center gap-2 rounded-lg border border-hairline px-2.5 py-1.5 ${off ? 'opacity-55' : ''}`}>
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ background: `${w.accent}22` }}>
                        <Icon name={w.icon} color={w.accent} className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-[8rem] flex-1">
                        <span className="block text-[13px] font-medium text-ink-2">{w.title}</span>
                        <span className="block truncate text-[11px] text-ink-muted">{w.blurb}</span>
                      </span>
                      <span className="flex items-center gap-1">
                        {w.sizes.length > 1 && (
                          <Seg value={sizeOf(id)} options={w.sizes.map((z) => ({ id: z, label: SIZE_LABEL[z] }))} onChange={(z) => ops.setSize(id, z)} />
                        )}
                        <button
                          type="button"
                          onClick={() => ops.toggleFavorite(id)}
                          aria-pressed={fav}
                          title={fav ? 'In Favorites (top of the board)' : 'Add to Favorites'}
                          className={`${btn} ${fav ? 'text-brand' : ''}`}
                        >
                          ★
                        </button>
                        <button type="button" className={btn} disabled={i === 0} onClick={() => move(s, id, -1)} aria-label={`Move ${w.title} up`}>
                          ↑
                        </button>
                        <button type="button" className={btn} disabled={i === layout.order[s].length - 1} onClick={() => move(s, id, 1)} aria-label={`Move ${w.title} down`}>
                          ↓
                        </button>
                        <Switch on={!off} onChange={() => ops.toggleHidden(id)} label={`Show ${w.title}`} />
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
          <p className="text-[11px] text-ink-muted">Tip: on the Dashboard, Arrange lets you drag widgets straight on the board too.</p>
        </div>
      }
      preview={
        <Preview note="the board, top to bottom">
          <div className="space-y-2">
            {(['favorites', ...sections] as SectionId[]).map((s) => {
              const ids = widgetsIn(s)
              if (!ids.length) return null
              return (
                <div key={s}>
                  <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-widest text-ink-muted">{DASH_SECTIONS[s].title}</p>
                  <div className="grid grid-cols-6 gap-1">
                    {ids.map((id) => (
                      <div
                        key={id}
                        className={`${SPAN[sizeOf(id)]} truncate rounded-md px-1.5 py-2 text-[9.5px] font-semibold text-ink ${WIDGETS[id].tall ? 'row-span-2' : ''}`}
                        style={{ background: `linear-gradient(135deg, ${WIDGETS[id].accent}40, ${WIDGETS[id].accent}14)`, boxShadow: `inset 0 0 0 1px ${WIDGETS[id].accent}55` }}
                        title={WIDGETS[id].title}
                      >
                        {WIDGETS[id].title}
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </Preview>
      }
    />
  )
}

// ---- Stock page -------------------------------------------------------------------

function StockSection() {
  const { layout, ops, isDefault } = useStockLayout()
  const available = useMemo(() => new Set<string>([...DEFAULT_GROUP_ORDER, ...Object.values(STOCK_PANELS).flat().map((p) => p.id)]), [])
  return (
    <Section
      cat={catOf('stock')}
      controls={<StockCustomize layout={layout} ops={ops} groups={STOCK_GROUP_META} available={available} isDefault={isDefault} />}
      preview={
        <Preview note="any stock's page">
          <div className="space-y-1.5">
            {layout.order
              .filter((g) => !layout.hidden.includes(g))
              .map((g: StockGroupId) => {
                const m = STOCK_GROUP_META[g]
                const folded = layout.collapsed.includes(g)
                const panels = layout.panels[g].filter((p) => !layout.hidden.includes(p))
                if (!panels.length) return null
                return (
                  <div key={g} className="rounded-lg border px-2 py-1.5" style={{ borderColor: `${m.color}55`, background: `linear-gradient(135deg, ${m.color}24, transparent 70%)` }}>
                    <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
                      <Icon name={m.icon} color={m.color} className="h-3.5 w-3.5" />
                      {m.title}
                      {folded && <span className="ml-auto text-[10px] font-normal text-ink-muted">folded</span>}
                    </p>
                    {!folded && (
                      <div className="mt-1 space-y-0.5 pl-5">
                        {panels.map((p) => (
                          <p key={p} className="flex items-center gap-1.5 text-[10.5px] text-ink-muted">
                            <span className="h-2.5 w-0.5 rounded-full" style={{ background: m.color }} />
                            {STOCK_PANELS[g].find((x) => x.id === p)?.label}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
          </div>
        </Preview>
      }
    />
  )
}

// ---- Charts -----------------------------------------------------------------------

function PeriodEditor({ value, onChange, defaults, label }: { value: number[]; onChange: (v: number[]) => void; defaults: number[]; label: string }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const n = Math.round(Number(draft))
    if (!Number.isFinite(n) || n < 2 || n > 400) return pushToast('Use a whole number from 2 to 400', { tone: 'error' })
    if (value.includes(n)) return setDraft('')
    onChange([...value, n].sort((a, b) => a - b))
    setDraft('')
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((n) => (
        <span key={n} className="inline-flex items-center gap-1 rounded-full border border-edge bg-page py-0.5 pl-2.5 pr-1 text-xs font-semibold tabular-nums text-ink-2">
          {label}
          {n}
          <button
            type="button"
            onClick={() => value.length > 1 && onChange(value.filter((x) => x !== n))}
            disabled={value.length <= 1}
            className="cursor-pointer rounded-full px-1 text-ink-muted hover:text-down disabled:opacity-30"
            aria-label={`Remove ${label}${n}`}
          >
            ×
          </button>
        </span>
      ))}
      {value.length < 6 && (
        <span className="inline-flex items-center gap-1">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            placeholder="add"
            inputMode="numeric"
            className="w-14 rounded-full border border-hairline bg-page px-2 py-0.5 text-xs focus:border-edge focus:outline-none"
          />
          <button type="button" onClick={add} className="cursor-pointer rounded-full border border-hairline px-2 py-0.5 text-xs font-semibold text-ink-2 hover:text-ink">
            +
          </button>
        </span>
      )}
      {JSON.stringify(value) !== JSON.stringify(defaults) && (
        <button type="button" onClick={() => onChange(defaults)} className="cursor-pointer text-[11px] text-ink-muted underline hover:text-ink-2">
          default
        </button>
      )}
    </div>
  )
}

const IND_NAMES: Record<keyof IndicatorSettings, string> = { bb: 'Bollinger Bands', macd: 'MACD', rsi: 'RSI', stoch: 'Stochastic' }

function ChartsSection() {
  const [smas, setSmas] = useSmaPeriods()
  const [emas, setEmas] = useEmaPeriods()
  const [ind, setInd] = useIndicatorSettings()
  const [pen, setPen] = useLocalState('chart.draw.color', DRAW_COLORS[0].hex)
  const [penStyle, setPenStyle] = useLocalState('chart.draw.style', 'dashed')
  const [risk, setRisk] = useLocalState<number>('chart.posRisk', 500)
  const [fair, setFair] = useLocalState('chart.fairvalue.show', true)
  const [msFair, setMsFair] = useLocalState('chart.msfair.show', true)
  const [candles, setCandles] = useState<CandlePoint[] | null>(null)
  useEffect(() => {
    getCandles('US.SPY', 400).then(setCandles).catch(() => setCandles([]))
  }, [])
  const setField = (g: keyof IndicatorSettings, k: string, raw: string) => {
    const n = Number(raw)
    if (!Number.isFinite(n)) return
    const next = JSON.parse(JSON.stringify(ind)) as IndicatorSettings
    ;(next[g] as Record<string, number>)[k] = n
    setInd(next)
  }
  return (
    <Section
      cat={catOf('charts')}
      wide
      onReset={() => {
        setSmas(DEFAULT_USER_SMAS)
        setEmas(DEFAULT_USER_EMAS)
        setInd(DEFAULT_INDICATORS)
        setPen(DRAW_COLORS[0].hex)
        setPenStyle('dashed')
        setRisk(500)
        setFair(true)
        setMsFair(true)
      }}
      controls={
        <div className="grid gap-x-8 lg:grid-cols-2">
          <div>
            <Setting title="SMA Periods" help="Up to 6. Each becomes a chip you can switch on over price.">
              <PeriodEditor value={smas} onChange={setSmas} defaults={DEFAULT_USER_SMAS} label="SMA" />
            </Setting>
            <Setting title="EMA Periods" help="Up to 6 — the strategies watch 18, 30, 50, 100, 150 and 200.">
              <PeriodEditor value={emas} onChange={setEmas} defaults={DEFAULT_USER_EMAS} label="EMA" />
            </Setting>
            <Setting title="Fair-Value Lines" help="ValueSource and Morningstar fair value as dashed lines on the stock chart.">
              <span className="flex items-center gap-1.5 text-xs text-ink-2">
                ValueSource <Switch on={fair} onChange={setFair} label="ValueSource fair value line" />
              </span>
              <span className="flex items-center gap-1.5 text-xs text-ink-2">
                Morningstar <Switch on={msFair} onChange={setMsFair} label="Morningstar fair value line" />
              </span>
            </Setting>
          </div>
          <div>
            <Setting title="Indicator Settings" help="The parameters each indicator pane uses.">
              <div className="grid w-full gap-2 sm:grid-cols-2">
                {(Object.keys(IND_NAMES) as (keyof IndicatorSettings)[]).map((g) => (
                  <div key={g} className="rounded-lg border border-hairline px-2.5 py-2">
                    <p className="text-[11.5px] font-semibold text-ink-2">{IND_NAMES[g]}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {INDICATOR_FIELDS.filter((f) => f.group === g).map((f) => (
                        <label key={f.key} className="flex items-center gap-1 text-[11px] text-ink-muted">
                          {f.label}
                          <input
                            type="number"
                            min={f.min}
                            max={f.max}
                            step={f.step}
                            value={(ind[g] as Record<string, number>)[f.key]}
                            onChange={(e) => setField(g, f.key, e.target.value)}
                            className="w-14 rounded border border-hairline bg-page px-1.5 py-0.5 text-xs tabular-nums text-ink focus:border-edge focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Setting>
            <Setting title="Drawing Pen" help="The colour and line style new drawings start with.">
              <span className="flex gap-1">
                {DRAW_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setPen(c.hex)}
                    aria-pressed={pen === c.hex}
                    title={c.name}
                    className={`h-6 w-6 cursor-pointer rounded-full border-2 transition ${pen === c.hex ? 'scale-110 border-white' : 'border-transparent'}`}
                    style={{ background: c.hex }}
                  />
                ))}
              </span>
              <Seg value={penStyle} options={LINE_STYLES.map((s) => ({ id: s.key, label: s.label }))} onChange={setPenStyle} />
              <svg viewBox="0 0 80 10" className="h-3 w-20" aria-hidden>
                <line x1="2" y1="5" x2="78" y2="5" stroke={pen} strokeWidth="2" strokeDasharray={LINE_STYLES.find((s) => s.key === penStyle)?.dash} strokeLinecap="round" />
              </svg>
            </Setting>
            <Setting title="Position Tool Risk" help="Dollars you risk per trade — the ⇅ Position tool sizes shares from it.">
              <span className="flex items-center gap-1 text-sm text-ink-2">
                $
                <input
                  type="number"
                  min={10}
                  step={50}
                  value={risk}
                  onChange={(e) => setRisk(Math.max(0, Number(e.target.value) || 0))}
                  className="w-24 rounded-lg border border-hairline bg-page px-2 py-1 text-sm tabular-nums text-ink focus:border-edge focus:outline-none"
                />
              </span>
            </Setting>
          </div>
        </div>
      }
      preview={
        <Preview note="SPY with your settings — switch averages and indicators on from its control panel">
          <StockPriceChart candles={candles} fills={[]} loading={candles === null} title="SPY" timeframe="DAY" zoomable fitInitial heightClass="h-[24rem]" />
        </Preview>
      }
    />
  )
}

// ---- Screener ---------------------------------------------------------------------

// ---- Strategies -------------------------------------------------------------------

/** One Bounce variant on at a time (lib/strategyToggle). A variant that's off
 *  is not scanned, tracked or shown anywhere; its history stays saved. */
function StrategiesSection() {
  const { active } = useStrategyToggles()
  const name = BOUNCE_VARIANTS.find((v) => v.id === active)?.label
  const where = ['Signals and the Signal Summary', 'Activity and Daily Review', 'Chart signal markers', 'Strategies, Backtest and the win-rate boards', 'Screener setup checks and watchlist suggestions']
  return (
    <Section
      cat={catOf('strategies')}
      controls={<BounceSwitch />}
      preview={
        <div className="space-y-2 rounded-xl border border-hairline bg-page/40 p-3">
          <p className="text-[13px] font-semibold text-ink">{name ? `${name} runs everywhere:` : 'No Bounce strategy runs.'}</p>
          <ul className="space-y-1">
            {where.map((w) => (
              <li key={w} className="flex gap-2 text-xs text-ink-2">
                <span className={name ? 'text-up' : 'text-ink-muted'}>{name ? '✓' : '–'}</span>
                {w}
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-ink-muted">The other Bounce strategies are hidden and not checked. Their saved history is kept.</p>
        </div>
      }
    />
  )
}

function ScreenerSection() {
  const [hideOtc, setHideOtc] = useLocalState('screener.hideOtc', true)
  const [rows, setRows] = useLocalState<number>('pager.screener', PAGE_SIZES[0])
  const sample = [
    { t: 'RGC', p: '8.19', c: '+14.87%' },
    { t: 'FPRUY', p: '6.89', c: '+11.20%', otc: true },
    { t: 'EFXT', p: '27.54', c: '+14.37%' },
    { t: 'PARR', p: '89.88', c: '+8.13%' },
  ]
  return (
    <Section
      cat={catOf('screener')}
      onReset={() => {
        setHideOtc(true)
        setRows(PAGE_SIZES[0])
      }}
      controls={
        <>
          <Setting title="Hide OTC Tickers" help="Thinly traded over-the-counter ADRs (5-letter tickers ending in Y or F). You can still show them per screen.">
            <Switch on={hideOtc} onChange={setHideOtc} label="Hide OTC tickers" />
          </Setting>
          <Setting title="Rows Per Page" help="How many results each page of a screen shows.">
            <Seg value={rows} options={PAGE_SIZES.map((n) => ({ id: n, label: String(n) }))} onChange={setRows} />
          </Setting>
        </>
      }
      preview={
        <Preview note={`${rows} per page`}>
          <ul className="divide-y divide-hairline rounded-lg border border-hairline bg-surface text-xs">
            {sample
              .filter((r) => !hideOtc || !r.otc)
              .map((r) => (
                <li key={r.t} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="font-semibold text-ink">{r.t}</span>
                  {r.otc && <span className="rounded bg-page px-1 text-[9.5px] text-ink-muted">OTC</span>}
                  <span className="ml-auto tabular-nums text-ink-2">{r.p}</span>
                  <span className="w-16 text-right tabular-nums text-up">{r.c}</span>
                </li>
              ))}
          </ul>
          {hideOtc && <p className="mt-1.5 text-[11px] text-ink-muted">1 OTC ticker hidden</p>}
        </Preview>
      }
    />
  )
}

// ---- Daily Review -----------------------------------------------------------------

function ReviewSection() {
  const [hidden, setHidden] = useLocalState<string[]>('dailyReview.hiddenCats', [])
  const toggle = (c: string) => setHidden((h) => (h.includes(c) ? h.filter((x) => x !== c) : [...h, c]))
  const [push, setPush] = useLocalState<PushKind[]>(PUSH_KINDS_KEY, PUSH_KINDS.map((k) => k[0]))
  const togglePush = (k: PushKind) => setPush((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]))
  // 2026-11-06: Position Analyzer notes start ON for devices saved before it existed
  useEffect(() => {
    try {
      if (localStorage.getItem('activity.pushKinds.position')) return
      localStorage.setItem('activity.pushKinds.position', '1')
    } catch {
      return
    }
    setPush((p) => (p.includes('position') ? p : [...p, 'position']))
  }, [setPush])
  return (
    <Section
      cat={catOf('review')}
      onReset={() => {
        setHidden([])
        setPush(PUSH_KINDS.map((k) => k[0]))
      }}
      controls={
        <>
          <p className="mb-2 text-xs text-ink-muted">Choose which reminders reach the Daily Review drawer and its count. Turned-off ones don&apos;t show or count.</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {TASK_ORDER.map((c) => {
              const m = TASK_CATS[c]
              const off = hidden.includes(c)
              return (
                <div key={c} className={`flex items-center gap-2 rounded-lg border border-hairline px-2.5 py-1.5 ${off ? 'opacity-55' : ''}`}>
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ background: `${m.color}22` }}>
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke={m.color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d={m.icon} />
                    </svg>
                  </span>
                  <span className="flex-1 text-[13px] text-ink-2">{m.label}</span>
                  <span className="text-[10.5px] text-ink-muted">{m.act ? 'Decide' : 'Read'}</span>
                  <Switch on={!off} onChange={() => toggle(c)} label={`Show ${m.label} reminders`} />
                </div>
              )
            })}
          </div>
          <p className="mb-2 mt-4 text-xs text-ink-muted">
            <b className="text-ink-2">Activity On Your Names</b>: which happenings on a watched or held stock raise the day&apos;s Activity
            reminder (checked every 30 minutes while the app is open).
          </p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {PUSH_KINDS.map(([k, label, help]) => (
              <div key={k} className={`flex items-center gap-2 rounded-lg border border-hairline px-2.5 py-1.5 ${push.includes(k) ? '' : 'opacity-55'}`} title={help}>
                <span className="flex-1 text-[13px] text-ink-2">{label}</span>
                <Switch on={push.includes(k)} onChange={() => togglePush(k)} label={`Remind me: ${label}`} />
              </div>
            ))}
          </div>
          <PhonePush kinds={push} />
        </>
      }
      preview={
        <Preview note="the drawer's category chips">
          <div className="flex flex-wrap gap-1.5">
            {TASK_ORDER.filter((c) => !hidden.includes(c)).map((c) => (
              <span key={c} className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-ink-2">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke={TASK_CATS[c].color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={TASK_CATS[c].icon} />
                </svg>
                {TASK_CATS[c].label}
              </span>
            ))}
            {hidden.length === TASK_ORDER.length && <p className="text-xs text-ink-muted">No reminders — the drawer stays empty.</p>}
          </div>
        </Preview>
      }
    />
  )
}

// ---- page -------------------------------------------------------------------------

const LOCAL_KEYS = [
  'ui.textSize', 'ui.gradients', 'ui.motion', 'nav.pinned', 'nav.hidden', 'screener.hideOtc', 'pager.screener',
  'dailyReview.hiddenCats', 'activity.pushKinds', 'chart.draw.color', 'chart.draw.style', 'chart.posRisk', 'chart.fairvalue.show', 'chart.msfair.show',
]

export function PreferencesPage({ account: _account }: { account: Account }) {
  const confirm = useConfirm()
  const [active, setActive] = useState<CatId>('appearance')
  // scroll-spy: light the category being read
  useEffect(() => {
    const onScroll = () => {
      let cur: CatId = CATS[0].id
      for (const c of CATS) {
        const el = document.getElementById(`pref-${c.id}`)
        if (el && el.getBoundingClientRect().top < 160) cur = c.id
      }
      setActive(cur)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  const go = (id: CatId) => document.getElementById(`pref-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const resetAll = async () => {
    const ok = await confirm({
      title: 'Reset every preference?',
      message: 'Look and feel, menu, chart pen and screener defaults go back to the defaults on this device. Use each section’s Reset for the Dashboard, Stock Page and chart averages.',
      confirmLabel: 'Reset',
      cancelLabel: 'Keep',
      tone: 'danger',
    })
    if (!ok) return
    for (const k of LOCAL_KEYS) {
      try {
        localStorage.removeItem(k)
      } catch {
        /* ignore */
      }
    }
    window.location.reload()
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <PageIcon name="preferences" size="sm" />
            Preferences
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">Make the app yours. Every change applies straight away and saves on its own.</p>
        </div>
        <button type="button" onClick={resetAll} className="cursor-pointer rounded-full border border-hairline px-3 py-1.5 text-xs font-semibold text-ink-muted hover:border-edge hover:text-ink">
          Reset Everything
        </button>
      </div>

      <div className="lg:grid lg:grid-cols-[12.5rem_minmax(0,1fr)] lg:gap-5">
        {/* categories: a sticky list on wide screens, a sliding pill row on a phone */}
        <nav aria-label="Preference categories" className="sticky top-16 z-10 -mx-4 mb-4 bg-page/95 px-4 py-2 backdrop-blur lg:top-24 lg:mx-0 lg:mb-0 lg:self-start lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
          <ul className="flex gap-1.5 overflow-x-auto lg:flex-col lg:gap-1 lg:overflow-visible" style={{ scrollbarWidth: 'none' }}>
            {CATS.map((c) => {
              const on = c.id === active
              return (
                <li key={c.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => go(c.id)}
                    aria-current={on ? 'true' : undefined}
                    className={`flex w-full cursor-pointer items-center gap-2.5 rounded-full border px-3 py-1.5 text-left transition lg:rounded-xl lg:px-2.5 lg:py-2 ${
                      on ? 'border-transparent text-ink' : 'border-hairline text-ink-muted hover:text-ink-2 lg:border-transparent'
                    }`}
                    style={on ? { background: `linear-gradient(90deg, ${c.color}2e, ${c.color}0a)`, boxShadow: `inset 0 0 0 1px ${c.color}55` } : undefined}
                  >
                    <Icon name={c.icon} color={on ? c.color : undefined} />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold">{c.label}</span>
                      <span className="hidden truncate text-[10.5px] text-ink-muted lg:block">{c.sub}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className="min-w-0 space-y-5">
          <AppearanceSection />
          <PrivacySection />
          <ReadingSection />
          <NavigationSection />
          <DashboardSection />
          <StockSection />
          <ChartsSection />
          <ScreenerSection />
          <StrategiesSection />
          <ReviewSection />
        </div>
      </div>
    </div>
  )
}
