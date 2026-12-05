import { usePageVisible } from '../../lib/pageVisible'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { explainThemes, getThemeMomentum, getThemeNews, getThemePeers, getThemeWhy } from '../../api/client'
import { stockHref, themeHref } from '../../hooks/useHashRoute'
import { useCardOpen } from '../../hooks/useCardOpen'
import { useAccount } from '../../lib/account'
import { ago } from '../../lib/freshness'
import { rememberThemeName } from '../../lib/themes'
import type { ThemeMomentum, ThemeNewsItem, ThemePeer, ThemeRelevance, ThemeTag, ThemeWhyStatus } from '../../types'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

const REL: Record<ThemeRelevance, { label: string; cls: string; dot: string; tip: string }> = {
  core: { label: 'Core', cls: 'border-brand/50 bg-brand/10 text-brand', dot: 'bg-brand', tip: 'A main driver of the business today' },
  partial: { label: 'Partial', cls: 'border-edge bg-page/60 text-ink-2', dot: 'bg-ink-2', tip: 'A real but secondary business line' },
  loose: { label: 'Loose', cls: 'border-hairline bg-page/40 text-ink-muted', dot: 'bg-ink-muted/60', tip: 'A thin, indirect or dated link' },
}
const RANK: Record<string, number> = { core: 0, partial: 1, loose: 2 }
const PICK_EVENT = 'stock-theme-pick'
const PANEL_ID = 'stock-themes'
// A famous investor's / fund's holdings vs a market list.
const HOLDER = /portfolio|pension|fund/i

const CHIP =
  'shrink-0 cursor-pointer whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] transition-colors md:text-[11.5px]'

/** Profile row: the most relevant themes as chips on ONE line — as many as fit
 *  the width, then a "+N more" chip on the same line (it used to wrap onto a
 *  row of its own). A chip opens that theme in the Themes & Concepts panel;
 *  "+N more" opens the panel on the first hidden one. */
export function ThemeChips({ themes }: { themes: ThemeTag[] }) {
  const row = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(themes.length)
  useLayoutEffect(() => {
    const el = row.current
    const r = ruler.current
    if (!el || !r) return
    const calc = () => {
      // widths come from an invisible copy of every chip, so hiding some
      // never changes the measurement
      const widths = Array.from(r.children).map((c) => (c as HTMLElement).offsetWidth)
      const more = (r.lastElementChild as HTMLElement | null)?.offsetWidth ?? 70
      const gap = 4
      const room = el.clientWidth
      let used = 0
      let n = 0
      for (let i = 0; i < themes.length; i++) {
        const w = widths[i] + (i ? gap : 0)
        const left = themes.length - (i + 1)
        if (used + w + (left ? gap + more : 0) > room) break
        used += w
        n++
      }
      setFit(Math.max(1, n))
    }
    calc()
    const ro = new ResizeObserver(calc)
    ro.observe(el)
    return () => ro.disconnect()
  }, [themes])

  const pick = (code: string) => {
    window.dispatchEvent(new CustomEvent(PICK_EVENT, { detail: code }))
    document.getElementById(PANEL_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const hidden = themes.slice(fit)
  return (
    <div ref={row} className="relative flex min-w-0 gap-1 overflow-hidden">
      {themes.slice(0, fit).map((t) => (
        <button
          key={t.code}
          type="button"
          onClick={() => pick(t.code)}
          title={t.why ?? `${t.name}${t.size != null ? ` · ${t.size} stocks` : ''} — tap for why`}
          className={`${CHIP} border-hairline bg-page/40 text-ink-2 hover:border-brand/50 hover:text-brand`}
        >
          {t.name}
        </button>
      ))}
      {hidden.length > 0 && (
        <button
          type="button"
          onClick={() => pick(hidden[0].code)}
          title={`${hidden.length} more: ${hidden.map((t) => t.name).join(', ')}`}
          className={`${CHIP} border-dashed border-brand/50 bg-brand/10 font-semibold text-brand hover:bg-brand/20`}
        >
          +{hidden.length} more
        </button>
      )}
      {/* the ruler: every chip + a "+NN more", measured, never seen */}
      <div ref={ruler} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 flex gap-1">
        {themes.map((t) => (
          <span key={t.code} className={`${CHIP} border-hairline`}>
            {t.name}
          </span>
        ))}
        <span className={`${CHIP} font-semibold`}>+{themes.length} more</span>
      </div>
    </div>
  )
}

/** The Themes & Concepts panel: every theme (most relevant first) beside the
 *  picked one's story — why the stock is in it (AI-written on demand, one run
 *  explains them all), headlines that name the stock, the way to the full
 *  theme — then who holds it and which lists it's on. */
export function ThemesPanel({
  code,
  companyName,
  themes,
  baskets,
}: {
  code: string
  companyName: string | null
  themes: ThemeTag[]
  baskets: ThemeTag[]
}) {
  const [why, setWhy] = useState<ThemeWhyStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [moves, setMoves] = useState<Map<string, { m: ThemeMomentum; rank: number; of: number }>>(new Map())
  const [peers, setPeers] = useState<ThemePeer[] | null>(null)
  const { account } = useAccount()
  // Folded by default (a summary in the header); remembered. A chip in the
  // profile opens it.
  const [open, setOpen] = useCardOpen('stock.themes.open', false)

  useEffect(() => {
    let live = true
    getThemeWhy(code).then((w) => live && setWhy(w)).catch(() => {})
    getThemePeers(code).then((p) => live && setPeers(p)).catch(() => live && setPeers([]))
    getThemeMomentum()
      .then((rows) => {
        if (!live) return
        const ranked = rows.filter((r) => r.kind === 'theme' && r.change_pct != null)
        setMoves(new Map(ranked.map((m, i) => [m.code, { m, rank: i + 1, of: ranked.length }])))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [code])
  const pageVisible = usePageVisible() // paused on a kept-but-hidden page
  useEffect(() => {
    if (why?.state !== 'running' || !pageVisible) return
    const t = window.setInterval(() => getThemeWhy(code).then(setWhy).catch(() => {}), 4000)
    return () => window.clearInterval(t)
  }, [why?.state, code, pageVisible])
  useEffect(() => {
    const on = (e: Event) => {
      setPicked((e as CustomEvent<string>).detail)
      setOpen(true)
    }
    window.addEventListener(PICK_EVENT, on)
    return () => window.removeEventListener(PICK_EVENT, on)
  }, [])

  const byCode = useMemo(() => new Map((why?.items ?? []).map((i) => [i.plate_code, i])), [why])
  const ordered = useMemo(() => {
    const merged = themes.map((t, i) => {
      const w = byCode.get(t.code)
      return { t: w ? { ...t, why: w.why, relevance: w.relevance } : t, i }
    })
    merged.sort((a, b) => (RANK[a.t.relevance ?? ''] ?? 1) - (RANK[b.t.relevance ?? ''] ?? 1) || a.i - b.i)
    return merged.map((x) => x.t)
  }, [themes, byCode])
  const holders = baskets.filter((b) => HOLDER.test(b.name)).map((b) => ({ ...b, why: byCode.get(b.code)?.why ?? b.why }))
  const lists = baskets.filter((b) => !HOLDER.test(b.name)).map((b) => ({ ...b, why: byCode.get(b.code)?.why ?? b.why }))
  const sel = ordered.find((t) => t.code === picked) ?? ordered[0] ?? null
  const core = ordered.filter((t) => t.relevance === 'core').length

  const explain = async () => {
    setBusy(true)
    setErr(null)
    try {
      setWhy(await explainThemes(code))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const running = why?.state === 'running' || busy
  const explained = why?.state === 'done' || (why?.items.length ?? 0) > 0

  return (
    <section id={PANEL_ID} className="@container/themes rounded-xl border border-hairline bg-surface" style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>
      {/* header: the fold toggle + summary, and the AI control */}
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 pr-3 ${open ? 'border-b border-hairline' : ''}`}>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="group flex min-w-0 basis-full cursor-pointer items-center gap-x-2.5 px-3 py-2.5 text-left sm:basis-auto sm:flex-1"
        >
          <h3
            data-toc="Themes & Concepts"
            className="whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-ink-muted group-hover:text-ink-2"
            style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}
          >
            Themes &amp; Concepts
          </h3>
          <span className="ml-auto flex min-w-0 items-center gap-x-3 whitespace-nowrap text-[11.5px] text-ink-muted">
            <span>
              <b className="font-semibold text-ink-2">{ordered.length}</b> themes
              {explained && core > 0 && (
                <>
                  {' · '}
                  <b className="font-semibold text-brand">{core}</b> core
                </>
              )}
            </span>
            {!open && ordered.length > 0 && (
              <span className="hidden max-w-[22rem] truncate sm:inline">{ordered.slice(0, 3).map((t) => t.name).join(' · ')}</span>
            )}
          </span>
          <ExpandIcon open={open} />
        </button>
        {/* the way to every theme (the Themes page isn't in the menu) */}
        <GoLink href="#/themes" className={`ml-8 sm:ml-0 ${open ? '' : 'mb-2.5 sm:mb-0'}`} title="Browse every theme and its stocks">
          All Themes
        </GoLink>
        {open && (
          <div className="ml-auto flex items-center gap-2 pb-2.5 text-[11.5px] sm:ml-0 sm:pb-0">
            {(err || why?.state === 'error') && <span className="text-down">{err ?? why?.error}</span>}
            {explained && !running ? (
              <span className="text-ink-muted">
                AI-explained {ago(why?.created_at) ?? ''} ·{' '}
                <button type="button" onClick={explain} className="cursor-pointer font-semibold text-ink-2 hover:text-brand hover:underline">
                  Refresh
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={explain}
                disabled={running || why == null}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-brand px-3 py-1 font-semibold text-on-brand hover:brightness-110 disabled:cursor-wait disabled:opacity-80"
                title="One Claude run on your subscription explains every theme from the company's own description and revenue segments (about a minute)"
              >
                {running ? (
                  <>
                    <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-on-brand border-t-transparent" />
                    Explaining… about a minute
                  </>
                ) : (
                  <>✦ Explain Why</>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      <Collapse open={open}>
      <>
      {/* list | detail — side by side when the panel is wide, stacked on a phone */}
      <div className="grid @2xl/themes:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
        {/* phone: one swipeable row of chips; wide: a scrolling list */}
        <ul
          className="flex gap-1.5 overflow-x-auto border-b border-hairline px-3 py-2 @2xl/themes:block @2xl/themes:max-h-[26rem] @2xl/themes:overflow-y-auto @2xl/themes:border-b-0 @2xl/themes:border-r @2xl/themes:p-1.5"
          style={{ scrollbarWidth: 'none' }}
        >
          {ordered.map((t) => {
            const on = sel?.code === t.code
            const r = t.relevance ? REL[t.relevance] : null
            return (
              <li key={t.code} className="shrink-0">
                <button
                  type="button"
                  onClick={() => setPicked(t.code)}
                  aria-pressed={on}
                  className={`flex w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border px-2.5 py-1 text-left transition-colors @2xl/themes:rounded-md @2xl/themes:border-0 @2xl/themes:py-1.5 ${
                    on ? 'border-brand/50 bg-brand/12 ring-inset ring-brand/40 @2xl/themes:ring-1' : 'border-hairline hover:bg-page/60'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${r ? r.dot : 'bg-edge'}`} title={r?.tip} />
                  <span className={`min-w-0 flex-1 text-[12.5px] @2xl/themes:truncate ${on ? 'font-semibold text-ink' : r?.label === 'Loose' ? 'text-ink-muted' : 'text-ink-2'}`}>
                    {t.name}
                  </span>
                  {r && <span className={`hidden shrink-0 text-[9.5px] font-bold uppercase tracking-wide @2xl/themes:inline ${r.label === 'Core' ? 'text-brand' : 'text-ink-muted'}`}>{r.label}</span>}
                  {t.size != null && <span className="hidden w-6 shrink-0 text-right text-[10.5px] tabular-nums text-ink-muted @2xl/themes:inline">{t.size}</span>}
                </button>
              </li>
            )
          })}
        </ul>
        <div className="min-w-0 p-3 @2xl/themes:p-4">{sel && <ThemeDetail key={sel.code} code={code} companyName={companyName} tag={sel} explained={explained} running={running} move={moves.get(sel.code)} />}</div>
      </div>

      {(holders.length > 0 || lists.length > 0 || (peers?.length ?? 0) > 0) && (
        <div className="space-y-2 border-t border-hairline px-4 py-3">
          {peers && peers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 w-16 shrink-0 text-[10.5px] font-semibold uppercase leading-tight tracking-wider text-ink-muted" title="The stocks that share the most themes with this one">
                Peers
              </span>
              {peers.map((p) => (
                <a
                  key={p.code}
                  href={stockHref(p.code, account)}
                  title={`${p.name ?? p.code} — shares ${p.count} themes: ${p.shared.join(', ')}`}
                  className="inline-flex items-center gap-1 rounded-full border border-hairline bg-page/40 px-2.5 py-0.5 text-[11.5px] text-ink-2 transition-colors hover:border-brand/50 ticker-link"
                >
                  <b className="font-semibold">{p.code.split('.').pop()}</b>
                  <span className="text-[10.5px] text-ink-muted">{p.count} shared</span>
                </a>
              ))}
            </div>
          )}
          {holders.length > 0 && <BasketRow label="Held By" icon="holder" items={holders} />}
          {lists.length > 0 && <BasketRow label="On Lists" icon="list" items={lists} />}
        </div>
      )}
      </>
</Collapse>
    </section>
  )
}

function ThemeDetail({
  code,
  companyName,
  tag,
  explained,
  running,
  move,
}: {
  code: string
  companyName: string | null
  tag: ThemeTag
  explained: boolean
  running: boolean
  move?: { m: ThemeMomentum; rank: number; of: number }
}) {
  const [news, setNews] = useState<ThemeNewsItem[] | null>(null)
  const [newsErr, setNewsErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    getThemeNews(code, tag.name, companyName)
      .then((n) => live && setNews(n))
      .catch((e) => live && setNewsErr(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [code, tag.name, companyName])
  const sym = code.split('.').pop()
  const rel = tag.relevance ? REL[tag.relevance] : null
  // Only headlines that name the stock — a theme search also returns other
  // companies' press releases, which say nothing about this one.
  const named = (news ?? []).filter((n) => n.mentions)

  return (
    <div className="ui-rise">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[15px] font-semibold text-ink">{tag.name}</h4>
        {rel && (
          <span className={`rounded-full border px-2 py-px text-[10px] font-bold uppercase tracking-wide ${rel.cls}`} title={rel.tip}>
            {rel.label}
          </span>
        )}
        <GoLink href={themeHref(tag.code)} onClick={() => rememberThemeName(tag.code, tag.name)} className="ml-auto">
          All {tag.size ?? ''} Stocks
        </GoLink>
      </div>

      {move && (
        <p className="mt-1 text-[11.5px] text-ink-muted">
          Theme today{' '}
          <b className={`font-semibold tabular-nums ${(move.m.change_pct ?? 0) >= 0 ? 'text-up' : 'text-down'}`}>
            {(move.m.change_pct ?? 0) > 0 ? '+' : ''}
            {(move.m.change_pct ?? 0).toFixed(2)}%
          </b>{' '}
          · #{move.rank} of {move.of} themes
          {move.m.week_pct != null && (
            <>
              {' '}· this week{' '}
              <b className={`font-semibold tabular-nums ${move.m.week_pct >= 0 ? 'text-up' : 'text-down'}`}>
                {move.m.week_pct > 0 ? '+' : ''}
                {move.m.week_pct.toFixed(1)}%
              </b>
            </>
          )}
          {' '}· {move.m.up} up / {move.m.down} down
        </p>
      )}

      <div className="mt-3 rounded-lg border border-hairline bg-page/40 px-3 py-2.5">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Why {sym} Is Here</p>
        {tag.why ? (
          <p className="mt-1 text-[13px] read-body">{tag.why}</p>
        ) : (
          <p className="mt-1 text-[12.5px] text-ink-muted">
            {running ? 'Explaining…' : explained ? 'No explanation for this theme — try Refresh.' : 'Press ✦ Explain Why above for the business line behind each theme.'}
          </p>
        )}
        {tag.why && (
          <p className="mt-1.5 text-[10.5px] text-ink-muted" title="Written by Claude from the company's own description and revenue segments">
            AI-written from the company&apos;s description — check before relying on it
          </p>
        )}
      </div>

      <p className="mt-4 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Headlines Naming {sym}</p>
      {newsErr ? (
        <p className="mt-1 text-[12px] text-down">{newsErr}</p>
      ) : news == null ? (
        <div className="mt-1.5 space-y-1.5">
          <div className="h-3.5 w-11/12 animate-pulse rounded bg-edge/60" />
          <div className="h-3.5 w-3/4 animate-pulse rounded bg-edge/60" />
        </div>
      ) : named.length === 0 ? (
        <p className="mt-1 text-[12px] text-ink-muted">No recent headlines name {sym} in this theme.</p>
      ) : (
        <ul className="mt-1.5 divide-y divide-hairline/60">
          {named.slice(0, 4).map((n) => (
            <li key={n.title} className="py-1.5">
              <a href={n.url ?? undefined} target="_blank" rel="noreferrer" className="text-[12.5px] leading-snug text-ink-2 hover:text-ink hover:underline">
                {n.title}
              </a>
              <p className="mt-0.5 text-[10.5px] text-ink-muted">{[n.source, n.date].filter(Boolean).join(' · ')}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function BasketRow({ label, icon, items }: { label: string; icon: 'holder' | 'list'; items: ThemeTag[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 w-16 shrink-0 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{label}</span>
      {items.map((b) => (
        <a
          key={b.code}
          href={themeHref(b.code)}
          onClick={() => rememberThemeName(b.code, b.name)}
          title={b.why ?? `See every stock ${icon === 'holder' ? 'in this portfolio' : 'on this list'}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-page/40 px-2.5 py-0.5 text-[11.5px] text-ink-2 transition-colors hover:border-edge hover:text-ink"
        >
          <svg viewBox="0 0 24 24" className="h-3 w-3 text-ink-muted" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            {icon === 'holder' ? (
              <>
                <circle cx="12" cy="8" r="3.5" />
                <path d="M5 20a7 7 0 0114 0" />
              </>
            ) : (
              <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
            )}
          </svg>
          {b.name.replace(/ Portfolio$/, '')}
        </a>
      ))}
    </div>
  )
}
