import { useMemo, useState } from 'react'
import { getPositions, getTheme, getThemes } from '../../api/client'
import { previousPage, themeHref } from '../../hooks/useHashRoute'
import { usePolling } from '../../hooks/usePolling'
import { useSortBy } from '../../hooks/useSortBy'
import { displayCode, money } from '../../lib/format'
import { rememberThemeName, rememberedThemeName } from '../../lib/themes'
import { bucketColor, bucketLabel } from '../../lib/valuation'
import type { Account, ThemeMember, ThemeTag } from '../../types'
import { BackLink } from '../ui/BackLink'
import { ErrorNote } from '../ui/ErrorNote'
import { FilterPills } from '../ui/FilterPills'
import { PageIcon } from '../ui/PageIcon'
import { SkeletonBar, SkeletonRows } from '../ui/Skeleton'
import { SortTh } from '../ui/SortTh'
import { TickerLink } from '../ui/TickerLink'
import { TickerLogo } from '../ui/TickerLogo'
import { InfoTip } from '../ui/Tooltip'
import { ReadMoreButton } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

const big = (v: number | null | undefined) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  if (a >= 1e12) return `$${(v / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`
  if (a >= 1e6) return `$${(v / 1e6).toFixed(0)}M`
  return `$${Math.round(v)}`
}
const signed = (v: number | null | undefined, d = 2) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
const tone = (v: number | null | undefined) => (v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2')
const symOf = (code: string) => (code.split('.').pop() ?? code).toUpperCase()

export function ThemesPage({ account, themeCode }: { account: Account; themeCode?: string }) {
  return themeCode ? <ThemeDetailView key={themeCode} account={account} code={themeCode} /> : <ThemeIndex />
}

/* ------------------------------------------------------------------ index */

function ThemeIndex() {
  const list = usePolling<ThemeTag[]>(getThemes, 3_600_000, [])
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<'all' | 'theme' | 'basket'>('all')
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase()
    return (list.data ?? []).filter((t) => (kind === 'all' || t.kind === kind) && (!n || t.name.toLowerCase().includes(n)))
  }, [list.data, q, kind])

  return (
    <div className="page-enter space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PageIcon name="themes" />
        <div>
          <h2 className="text-xl font-semibold">Themes</h2>
          <p className="text-xs text-ink-muted">
            The stories stocks trade on, as moomoo groups them. Pick one to see every stock in it.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search themes… e.g. robotics, nuclear"
          aria-label="Search themes"
          className="w-full rounded-full border border-hairline bg-surface px-3 py-1.5 text-sm placeholder:text-ink-muted focus:border-edge focus:outline-none sm:w-72"
        />
        <FilterPills
          value={kind}
          label="Show"
          dropdown={false}
          onChange={(v) => setKind(v as typeof kind)}
          options={[
            { value: 'all', label: 'All' },
            { value: 'theme', label: 'Themes' },
            { value: 'basket', label: 'Portfolios & Lists' },
          ]}
        />
      </div>

      {list.error && <ErrorNote onRetry={list.refresh}>{list.error}</ErrorNote>}
      {list.data == null && !list.error ? (
        <SkeletonBar className="h-64 w-full" />
      ) : shown.length === 0 ? (
        <p className="text-sm text-ink-muted">No theme matches “{q}”.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((t) => (
            <a
              key={t.code}
              href={themeHref(t.code)}
              onClick={() => rememberThemeName(t.code, t.name)}
              className="ui-lift group rounded-lg border border-hairline bg-surface px-3 py-2.5 hover:border-edge"
            >
              <p className="truncate text-[13px] font-semibold text-ink group-hover:text-brand" title={t.name}>
                {t.name}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                {t.kind === 'basket' ? 'Portfolio / List' : 'Theme'}
                {t.size != null && ` · ${t.size} stocks`}
              </p>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

/* ----------------------------------------------------------------- detail */

type Col = 'name' | 'price' | 'change' | 'cap' | 'pe' | 'range' | 'ytd' | 'fair'

function ThemeDetailView({ account, code }: { account: Account; code: string }) {
  const back = previousPage()
  const detail = usePolling(() => getTheme(code, rememberedThemeName(code)), 60_000, [code])
  const positions = usePolling(() => getPositions(account), 120_000, [account])
  const held = useMemo(() => new Set((positions.data ?? []).filter((p) => p.qty > 0).map((p) => p.code)), [positions.data])
  const d = detail.data
  const sort = useSortBy<ThemeMember, Col>(
    d?.members ?? [],
    {
      name: (r) => symOf(r.code),
      price: (r) => r.price,
      change: (r) => r.change_pct,
      cap: (r) => r.market_val,
      pe: (r) => (r.pe_ttm != null && r.pe_ttm > 0 ? r.pe_ttm : null),
      range: (r) => r.range52_pos,
      ytd: (r) => r.perf_ytd,
      fair: (r) => r.fair_discount,
    },
    'cap',
  )
  const youHold = d ? d.members.filter((m) => held.has(m.code)) : []
  const total = d ? d.up + d.down : 0

  return (
    <div className="page-enter space-y-4">
      <BackLink onClick={back.go} label={back.label} />
      <div className="flex flex-wrap items-center gap-3">
        <PageIcon name="themes" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Theme</p>
          <h2 className="text-xl font-semibold">{d?.name ?? rememberedThemeName(code) ?? '…'}</h2>
        </div>
        <GoLink href={`#/screener/theme/${code}`} size="md" className="ml-auto" title="Open the Screener on this theme's stocks to add your own conditions">
          Screen This Theme
        </GoLink>
      </div>

      {detail.error && <ErrorNote onRetry={detail.refresh}>{detail.error}</ErrorNote>}
      {!d && !detail.error && <SkeletonBar className="h-20 w-full" />}

      {d?.description && <About text={d.description} />}

      {d && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Tile label="Stocks" value={String(d.size)} />
          <Tile
            label="Avg Move Today"
            value={signed(d.avg_change_pct)}
            cls={tone(d.avg_change_pct)}
            tip="The plain average of every member's move today."
          />
          <Tile
            label="This Week"
            value={d.week_pct != null ? signed(d.week_pct) : 'Building…'}
            cls={d.week_pct != null ? tone(d.week_pct) : 'text-ink-muted'}
            tip={
              (d.rank != null ? `Today it ranks #${d.rank} of ${d.rank_of} themes by move. ` : '') +
              "moomoo's theme index vs the level the app saved a week ago — it fills in once a week of levels is saved."
            }
          />
          <div className="rounded-lg border border-hairline bg-surface px-3 py-2">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">Up / Down</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums">
              <span className="text-up">{d.up}</span>
              <span className="text-ink-muted"> / </span>
              <span className="text-down">{d.down}</span>
            </p>
            {total > 0 && (
              <div className="mt-1.5 flex h-1.5 gap-[2px] overflow-hidden rounded-full">
                <span className="rounded-l-full bg-up" style={{ width: `${(d.up / total) * 100}%` }} />
                <span className="rounded-r-full bg-down" style={{ width: `${(d.down / total) * 100}%` }} />
              </div>
            )}
          </div>
          <div className="rounded-lg border border-hairline bg-surface px-3 py-2">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">You Hold</p>
            <p className="mt-0.5 text-sm font-semibold">{youHold.length ? `${youHold.length} of ${d.size}` : 'None'}</p>
            {youHold.length > 0 && (
              <p className="mt-0.5 truncate text-[11px] text-ink-muted">{youHold.map((m) => symOf(m.code)).join(' · ')}</p>
            )}
          </div>
        </div>
      )}

      {d && (
        <section className="rounded-xl border border-hairline bg-surface">
          {/* Phone: one sort picker + cards. */}
          <div className="flex items-center gap-2 border-b border-hairline px-3 py-2 md:hidden">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Sort</span>
            <select
              value={sort.key ?? 'cap'}
              onChange={(e) => sort.set(e.target.value as Col, e.target.value === 'name' ? 'asc' : 'desc')}
              className="rounded-md border border-hairline bg-page px-2 py-1 text-xs"
            >
              <option value="cap">Market Cap</option>
              <option value="change">Today</option>
              <option value="ytd">YTD</option>
              <option value="fair">vs Fair Value</option>
              <option value="range">52-Week Position</option>
              <option value="pe">P/E</option>
              <option value="name">Ticker</option>
            </select>
          </div>
          <ul className="divide-y divide-hairline/60 md:hidden">
            {sort.sorted.map((m) => (
              <li key={m.code} className="flex items-center gap-2.5 px-3 py-2">
                <TickerLogo symbol={symOf(m.code)} size={26} />
                <div className="min-w-0 flex-1">
                  <TickerLink code={m.code} account={account} className="text-sm font-semibold">
                    {displayCode(m.code)}
                  </TickerLink>
                  {held.has(m.code) && <HeldChip />}
                  <p className="truncate text-[11px] text-ink-muted">{m.name}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold tabular-nums">{m.price != null ? money(m.price) : '—'}</p>
                  <p className={`text-[11px] font-semibold tabular-nums ${tone(m.change_pct)}`}>{signed(m.change_pct)}</p>
                  {m.fair_bucket && <FairTag m={m} />}
                </div>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-ink-muted">
                  <SortTh label="Stock" k="name" sort={sort} className="px-3 py-2 text-left" />
                  <SortTh label="Price" k="price" sort={sort} align="right" className="px-3 py-2 text-right" />
                  <SortTh label="Today" k="change" sort={sort} align="right" className="px-3 py-2 text-right" />
                  <SortTh label="Market Cap" k="cap" sort={sort} align="right" className="px-3 py-2 text-right" />
                  <SortTh label="P/E" k="pe" sort={sort} align="right" className="px-3 py-2 text-right" />
                  <SortTh
                    label="52-Week"
                    k="range"
                    sort={sort}
                    className="px-3 py-2 text-left"
                    title="Where the price sits between its 52-week low (left) and high (right)"
                  />
                  <SortTh
                    label="YTD"
                    k="ytd"
                    sort={sort}
                    align="right"
                    className="px-3 py-2 text-right"
                    title="Year to date, from the weekly fair-value import — S&P 500 names only"
                  />
                  <SortTh
                    label="Fair Value"
                    k="fair"
                    sort={sort}
                    className="px-3 py-2 text-left"
                    title="ValueSource's rating and the price vs its fair value — S&P 500 names only"
                  />
                </tr>
              </thead>
              <tbody>
                {sort.sorted.map((m) => (
                  <tr key={m.code} className={`border-t border-hairline/50 hover:bg-page/40 ${held.has(m.code) ? 'bg-brand/[0.05]' : ''}`}>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <TickerLogo symbol={symOf(m.code)} size={24} />
                        <div className="min-w-0">
                          <TickerLink code={m.code} account={account} className="font-semibold">
                            {displayCode(m.code)}
                          </TickerLink>
                          {held.has(m.code) && <HeldChip />}
                          <p className="max-w-[16rem] truncate text-[11px] text-ink-muted">{m.name}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">{m.price != null ? money(m.price) : '—'}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${tone(m.change_pct)}`}>{signed(m.change_pct)}</td>
                    <td className="px-3 py-2 text-right text-ink-2">{big(m.market_val)}</td>
                    <td className="px-3 py-2 text-right text-ink-2">{m.pe_ttm != null && m.pe_ttm > 0 ? m.pe_ttm.toFixed(1) : '—'}</td>
                    <td className="px-3 py-2">
                      {m.range52_pos != null ? (
                        <div className="relative h-1.5 w-24 rounded-full bg-edge" title={`${Math.round(m.range52_pos * 100)}% of the way from the 52-week low to the high`}>
                          <span className="absolute -top-1 h-3.5 w-1 rounded-full bg-ink" style={{ left: `calc(${(m.range52_pos * 100).toFixed(0)}% - 2px)` }} />
                        </div>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>
                    <td className={`px-3 py-2 text-right ${tone(m.perf_ytd)}`}>{signed(m.perf_ytd, 1)}</td>
                    <td className="px-3 py-2">{m.fair_bucket ? <FairTag m={m} /> : <span className="text-ink-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.members.length === 0 && <p className="px-3 py-4 text-sm text-ink-muted">moomoo lists no stocks in this theme.</p>}
        </section>
      )}
      {!d && !detail.error && <SkeletonRows cols={6} rows={8} />}
    </div>
  )
}

function About({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 260
  return (
    <div className="rounded-lg border border-hairline bg-surface px-4 py-3">
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">About This Theme</p>
      <p className={`mt-1 whitespace-pre-line text-[13px] read-body ${!open && long ? 'line-clamp-3' : ''}`}>{text}</p>
      {long && (
        <ReadMoreButton open={open} onToggle={() => setOpen(!open)} className="mt-1" />
      )}
      <p className="mt-1 text-[10.5px] text-ink-muted">moomoo&apos;s description</p>
    </div>
  )
}

function Tile({ label, value, cls = '', tip }: { label: string; value: string; cls?: string; tip?: string }) {
  return (
    <div className="rounded-lg border border-hairline bg-surface px-3 py-2">
      <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
        {label}
        {tip && <InfoTip content={tip} />}
      </p>
      <p className={`mt-0.5 text-sm font-semibold tabular-nums ${cls}`}>{value}</p>
    </div>
  )
}

function HeldChip() {
  return (
    <span className="ml-1.5 rounded-full bg-brand/15 px-1.5 py-px align-middle text-[9.5px] font-bold uppercase tracking-wide text-brand">
      You Hold
    </span>
  )
}

function FairTag({ m }: { m: ThemeMember }) {
  const c = bucketColor(m.fair_bucket)
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11.5px]" title={m.fair_value != null ? `Fair value ${money(m.fair_value)}` : undefined}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c }} />
      <span className="font-semibold" style={{ color: c }}>
        {bucketLabel(m.fair_bucket)}
      </span>
      {m.fair_discount != null && <span className="text-ink-muted">{signed(m.fair_discount, 0)}</span>}
    </span>
  )
}
