// Learn → Financial Terms: every money / stock term in the app explained with
// the Corner Bakery story, a worked formula, a picture, a "how to read it"
// table and the catch — in English, Chinese or both (lib/terms holds the content).
import { useMemo, useRef, type ReactNode } from 'react'
import { useReadingTracker } from '../../lib/lessonProgress'
import { CardProgress, ProgressStrip, TabReadCount } from './ReadProgress'
import { useLocalState } from '../../hooks/usePersistentState'
import { useScrollMemory } from '../../hooks/useScrollMemory'
import { previousPage } from '../../hooks/useHashRoute'
import { groupOf, L, searchTerms, termByKey, TERM_GROUPS, TERMS, termsInGroup, type Term, type Tone } from '../../lib/terms'
import { BackLink } from '../ui/BackLink'
import { ErrorNote } from '../ui/ErrorNote'
import { FilterPills } from '../ui/FilterPills'
import { Lb, T, TermLangContext, TermVisualView, TONE, type TermLang } from './TermVisuals'
import { GoLink } from '../ui/GoLink'
import { InfoTip } from '../ui/Tooltip'
import { LearnSearchBox } from './SearchBox'

const ACCENT = '#46b3a3' // the Learn module's identity colour

function useLang() {
  return useLocalState<TermLang>('learn.terms.lang', 'both')
}

function LangToggle({ lang, setLang }: { lang: TermLang; setLang: (l: TermLang) => void }) {
  const opts: [TermLang, string][] = [['en', 'EN'], ['zh', '中文'], ['both', 'EN + 中文']]
  return (
    <div className="inline-flex shrink-0 rounded-full border border-hairline bg-surface p-0.5" role="group" aria-label="Language">
      {opts.map(([k, label]) => (
        <button
          key={k}
          type="button"
          aria-pressed={lang === k}
          onClick={() => setLang(k)}
          className={`cursor-pointer rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
            lang === k ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

const H = {
  oneLine: L('In One Sentence', '一句话解释'),
  story: L('The Bakery Story', '面包店故事'),
  formula: L('The Formula', '计算公式'),
  example: L('Corner Bakery’s numbers', '街角面包店的数字'),
  meaning: L('What It Tells You', '它告诉你什么'),
  rules: L('How To Read It', '怎么看这个数字'),
  range: L('Range', '范围'),
  read: L('What It Means', '代表什么'),
  catch: L('The Catch', '要注意的陷阱'),
  where: L('Where You See It In This App', '在本应用哪里看到'),
  related: L('Related Terms', '相关术语'),
  picture: L('In A Picture', '图解'),
}

// ---- library tab ---------------------------------------------------------------

// [short chip label, full label (the chip's tooltip), value]
const BAKERY_FACTS: [L, L, string][] = [
  [L('Equity', '股东权益'), L('Owners’ money (equity)', '股东的钱（股东权益）'), '$10,000'],
  [L('Debt', '负债'), L('Bank loan (debt)', '银行贷款（负债）'), '$10,000'],
  [L('Revenue', '营收'), L('Sales a year (revenue)', '年销售额（营收）'), '$40,000'],
  [L('Gross Profit', '毛利'), L('Gross profit (after ingredients)', '毛利（扣原料后）'), '$24,000'],
  [L('Operating Profit', '营业利润'), L('Operating profit (after rent, staff)', '营业利润（扣房租、员工后）'), '$4,000'],
  [L('Net Profit', '净利润'), L('Net profit (after interest, tax)', '净利润（扣利息、税后）'), '$2,000'],
  [L('Shares', '总股数'), L('Shares', '总股数'), '1,000'],
  [L('Share Price', '股价'), L('Share price', '股价'), '$20'],
]

export function TermGrid() {
  useScrollMemory('learn:terms')
  const [lang, setLang] = useLang()
  const [q, setQ] = useLocalState('learn.terms.q', '')
  const [group, setGroup] = useLocalState<string>('learn.terms.group', 'all')
  const hits = useMemo(() => (q.trim() ? searchTerms(q) : null), [q])
  const groups = TERM_GROUPS.filter((g) => group === 'all' || g.key === group)
  return (
    <TermLangContext.Provider value={lang}>
      <div className="space-y-5">
        {/* the running example, its own panel: figures as chips, the story under them */}
        <div className="space-y-2 rounded-xl border px-3 py-2.5" style={{ borderColor: `${ACCENT}44`, backgroundColor: `${ACCENT}0c` }}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="flex w-full shrink-0 items-center gap-1.5 text-[12.5px] font-semibold sm:inline-flex sm:w-auto" style={{ color: ACCENT }}>
              <span aria-hidden>🥐</span>
              <Lb l={L('Corner Bakery', '街角面包店')} />
              <InfoTip
                content={lang === 'zh'
                  ? `本应用出现的每一个财务和股票术语——共 ${TERMS.length} 个——用没有金融背景也能懂的方式解释。\n每个术语都用同一家小店「街角面包店」举例，数字前后连贯。`
                  : `Every money and stock term this app shows - ${TERMS.length} of them - explained for someone with no finance background.\nEach one uses the same small business, Corner Bakery, so the numbers connect from term to term.`}
              />
            </span>
            <dl className="flex min-w-0 flex-1 basis-full flex-wrap gap-1.5 sm:basis-0">
              {BAKERY_FACTS.map(([short, full, val]) => (
                <div key={short.en} title={`${full.en} · ${full.zh}`} className="inline-flex items-baseline gap-1.5 rounded-md bg-surface/80 px-2 py-0.5">
                  <dt className="text-[11px] text-ink-muted">
                    <Lb l={short} />
                  </dt>
                  <dd className="text-[12.5px] font-bold tabular-nums text-ink">{val}</dd>
                </div>
              ))}
            </dl>
          </div>
          <p className="text-[12px] leading-relaxed text-ink-2">
            <T l={L(
              'Imagine you’re thinking of buying a share of a neighbourhood bakery. A share of Apple works exactly the same way — just with bigger numbers. These are the bakery’s yearly figures used throughout. (Market-trading examples like volume and short selling use Corner Bakery Inc. — the bakery grown up and listed, with 1,000,000 shares.)',
              '想象你正在考虑买下社区面包店的一部分股份。买苹果公司的股票道理完全一样——只是数字更大。下面是贯穿全文的面包店年度数据。（成交量、卖空等市场交易的例子用「街角面包店公司」——长大并上市的面包店，共 1,000,000 股。）',
            )} />
          </p>
        </div>

        {/* the same row as Video Lessons: search from the left, then the filter
            and the language; the read count lives in the Learn tab bar */}
        <TabReadCount ids={TERMS.map((x) => `term:${x.key}`)} />
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
            <LearnSearchBox value={q} onChange={setQ} count={hits ? hits.length : null} placeholder="Search terms: ROE, 市盈率, dividend…" label="Search terms" />
          </div>
          {!hits && (
            <FilterPills
              label="Group"
              value={group}
              onChange={setGroup}
              dropdown
              options={[{ value: 'all', label: 'All Groups', count: TERMS.length }, ...TERM_GROUPS.map((g) => ({ value: g.key, label: g.label.en, count: termsInGroup(g.key).length }))]}
            />
          )}
          <LangToggle lang={lang} setLang={setLang} />
        </div>

        {hits ? (
          hits.length ? (
            <CardGrid terms={hits} />
          ) : (
            <p className="py-10 text-center text-sm text-ink-muted">No term matches “{q}”.</p>
          )
        ) : (
          groups.map((g) => (
            <section key={g.key} className="space-y-3">
              <header className="flex items-baseline gap-2">
                <span aria-hidden className="text-lg">{g.icon}</span>
                <h3 className="text-[15px] font-semibold text-ink">
                  <Lb l={g.label} />
                </h3>
                <span className="hidden text-[12px] text-ink-muted sm:inline">
                  <Lb l={g.blurb} />
                </span>
              </header>
              <CardGrid terms={termsInGroup(g.key)} />
            </section>
          ))
        )}
      </div>
    </TermLangContext.Provider>
  )
}

function CardGrid({ terms }: { terms: Term[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {terms.map((t) => (
        <TermCard key={t.key} t={t} />
      ))}
    </div>
  )
}

function TermCard({ t }: { t: Term }) {
  const g = groupOf(t.group)
  return (
    <a href={`#/learn/terms/${t.key}`} className="ui-lift group flex min-w-0 flex-col gap-2 rounded-xl border border-hairline bg-surface p-3.5 hover:border-edge">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg" style={{ backgroundColor: `${g.color}1f` }}>
          {t.icon}
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-[14px] font-semibold text-ink">{t.abbr && t.abbr !== t.name ? `${t.abbr} · ${t.name}` : t.name}</h4>
          <p className="truncate text-[12px] text-ink-muted">{t.zh}</p>
        </div>
        <span aria-hidden className="text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-ink">→</span>
      </div>
      <p className="text-[12.5px] leading-relaxed text-ink-2">
        <T l={t.oneLine} />
      </p>
      <CardProgress id={`term:${t.key}`} />
    </a>
  )
}

// ---- one term ------------------------------------------------------------------

function Card({ icon, title, tone, children }: { icon: string; title: L; tone?: string; children: ReactNode }) {
  return (
    <section
      className="space-y-2.5 rounded-xl border border-hairline bg-surface p-4"
      style={tone ? { borderColor: `color-mix(in srgb, ${tone} 40%, transparent)`, background: `color-mix(in srgb, ${tone} 7%, var(--color-surface))` } : undefined}
    >
      <h3 className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
        <span aria-hidden className="text-base">{icon}</span>
        <Lb l={title} />
      </h3>
      {children}
    </section>
  )
}

const toneDot = (tone: Tone) => <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: TONE[tone] }} />

export function TermDetail({ termKey }: { termKey: string }) {
  const [lang, setLang] = useLang()
  const t = termByKey(termKey)
  const back = previousPage()
  const box = useRef<HTMLDivElement>(null)
  const progress = useReadingTracker(`term:${termKey}`, box, null)
  if (!t)
    return (
      <div className="space-y-4">
        <BackLink onClick={() => (window.location.hash = '#/learn/terms')} label="Financial Terms" />
        <ErrorNote>Unknown term “{termKey}”.</ErrorNote>
      </div>
    )
  const g = groupOf(t.group)
  const i = TERMS.indexOf(t)
  const prev = TERMS[i - 1]
  const next = TERMS[i + 1]
  return (
    <TermLangContext.Provider value={lang}>
      <div ref={box} className="page-enter mx-auto max-w-5xl space-y-5 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <BackLink onClick={back.go} label={back.label} title={t.abbr ?? t.name} />
          <LangToggle lang={lang} setLang={setLang} />
        </div>
        <ProgressStrip p={progress} />

        <header className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <a href="#/learn/terms" className="rounded-full px-2 py-0.5 font-semibold" style={{ backgroundColor: `${g.color}22`, color: g.color }}>
              {g.icon} <Lb l={g.label} />
            </a>
            {t.abbr && <span className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[11px] text-ink-2">{t.abbr}</span>}
          </div>
          <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-bold leading-tight text-ink text-balance sm:text-3xl">
            <span aria-hidden className="flex h-11 w-11 items-center justify-center rounded-xl text-2xl" style={{ backgroundColor: `${g.color}1f` }}>
              {t.icon}
            </span>
            {t.name} <span className="text-ink-muted">· {t.zh}</span>
          </h1>
        </header>

        <TermBody t={t} />

        <nav className="flex flex-wrap justify-between gap-3 border-t border-hairline pt-4 text-[13px]">
          {prev ? (
            <GoLink href={`#/learn/terms/${prev.key}`} back size="md">{prev.abbr ?? prev.name} <span className="font-normal opacity-70">{prev.zh}</span></GoLink>
          ) : <span />}
          {next && (
            <GoLink href={`#/learn/terms/${next.key}`} size="md">{next.abbr ?? next.name} <span className="font-normal opacity-70">{next.zh}</span></GoLink>
          )}
        </nav>
      </div>
    </TermLangContext.Provider>
  )
}

/** One term's content — the page and the slide-out drawer both render it
 *  (compact = a single column for the narrow drawer). */
export function TermBody({ t, compact = false }: { t: Term; compact?: boolean }) {
  return (
    <>
      {/* the whole idea, big */}
      <div className="rounded-xl border-l-4 bg-surface px-4 py-3" style={{ borderColor: ACCENT }}>
        <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: ACCENT }}>
          <Lb l={H.oneLine} />
        </p>
        <p className="mt-1 text-[16px] font-semibold leading-snug text-ink">
          <T l={t.oneLine} />
        </p>
      </div>

      <div className={`grid grid-cols-1 gap-4 ${compact ? '' : 'lg:grid-cols-2'}`}>
        <div className="space-y-4">
          <Card icon="🥐" title={H.story} tone={ACCENT}>
            <p className="text-[13.5px] leading-relaxed text-ink-2">
              <T l={t.story} />
            </p>
          </Card>
          {t.formula && (
            <Card icon="🧮" title={H.formula}>
              <p className="text-[13.5px] font-semibold text-ink">
                <T l={t.formula.text} />
              </p>
              <div className="rounded-lg bg-page/60 px-3 py-2">
                <p className="text-[11px] text-ink-muted">
                  <Lb l={H.example} />
                </p>
                <p className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-ink">
                  <T l={t.formula.example} />
                </p>
              </div>
            </Card>
          )}
          <Card icon="💡" title={H.meaning}>
            <p className="text-[13.5px] leading-relaxed text-ink-2">
              <T l={t.meaning} />
            </p>
          </Card>
        </div>

        <div className="space-y-4">
          {t.visual && (
            <Card icon="🖼️" title={H.picture}>
              <TermVisualView v={t.visual} />
            </Card>
          )}
          {t.rules && t.rules.length > 0 && (
            <Card icon="📋" title={H.rules}>
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-ink-muted">
                    <th className="w-[36%] pb-1.5 font-semibold"><Lb l={H.range} /></th>
                    <th className="pb-1.5 font-semibold"><Lb l={H.read} /></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {t.rules.map((r) => (
                    <tr key={r.range} className="align-top">
                      <td className="py-2 pr-2">
                        <span className="flex items-start gap-2 font-semibold tabular-nums" style={{ color: TONE[r.tone] }}>
                          {toneDot(r.tone)}
                          {r.range}
                        </span>
                      </td>
                      <td className="py-2 text-ink-2">
                        <T l={r.read} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] leading-snug text-ink-muted">
                <Lb l={L('Rough rules of thumb — what counts as good differs by industry, so compare with similar companies.', '只是大致的经验法则——不同行业的好坏标准不同，要和同类公司比较。')} />
              </p>
            </Card>
          )}
          {t.catch && (
            <Card icon="⚠️" title={H.catch} tone="var(--color-warn)">
              <p className="text-[13.5px] leading-relaxed text-ink-2">
                <T l={t.catch} />
              </p>
            </Card>
          )}
        </div>
      </div>

      {(t.where?.length || t.related?.length) && (
        <div className={`grid grid-cols-1 gap-4 ${compact ? '' : 'lg:grid-cols-2'}`}>
          {t.where && t.where.length > 0 && (
            <Card icon="📍" title={H.where}>
              <ul className="space-y-1.5">
                {t.where.map((w) => (
                  <li key={w.en} className="flex gap-2 text-[13px] text-ink-2">
                    <span aria-hidden style={{ color: ACCENT }}>▸</span>
                    <Lb l={w} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {t.related && t.related.length > 0 && (
            <Card icon="🔗" title={H.related}>
              <div className="flex flex-wrap gap-2">
                {t.related.map((k) => {
                  const r = termByKey(k)
                  if (!r) return null
                  return (
                    <a key={k} href={`#/learn/terms/${k}`} className="inline-flex items-center gap-1.5 rounded-full border border-hairline px-2.5 py-1 text-[12.5px] text-ink-2 hover:border-edge hover:text-ink">
                      <span aria-hidden>{r.icon}</span>
                      {r.abbr ?? r.name}
                      <span className="text-ink-muted">{r.zh}</span>
                    </a>
                  )
                })}
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  )
}

/** The drawer's header: group, name and the language switch. */
export function TermHeader({ t }: { t: Term }) {
  const g = groupOf(t.group)
  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="rounded-full px-2 py-0.5 font-semibold" style={{ backgroundColor: `${g.color}22`, color: g.color }}>
          {g.icon} <Lb l={g.label} />
        </span>
        {t.abbr && <span className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[11px] text-ink-2">{t.abbr}</span>}
      </div>
      <h2 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xl font-bold leading-tight text-ink text-balance">
        <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-lg text-xl" style={{ backgroundColor: `${g.color}1f` }}>
          {t.icon}
        </span>
        {t.name} <span className="text-ink-muted">· {t.zh}</span>
      </h2>
    </header>
  )
}

export { LangToggle, useLang }
