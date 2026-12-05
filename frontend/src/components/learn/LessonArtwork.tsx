// Hand-drawn SVG scene art for the Learn cards — the app-native answer to the
// ValueSource illustration style. One shared backdrop (a gradient sky disc, a
// ground curve and a faint rising-bars "market" motif) with a per-TOPIC
// centrepiece, so the set reads as one system yet every lesson is identifiable
// at a glance. `artForLesson` picks a scene + short label from a lesson's title
// (Chinese or English), then its tags, then its category; everything is inline
// SVG, so it's theme-proof and needs no assets.
import type { Lesson } from '../../types'

export type ArtKind =
  // Mentor Academy's TA course — indicators
  | 'macd'
  | 'rsi'
  | 'bollinger'
  | 'fibonacci'
  | 'volume'
  | 'movingaverage'
  | 'technical'
  // price action
  | 'candlestick'
  | 'levels'
  | 'gap'
  // tooling, risk, psychology
  | 'screener'
  | 'risk'
  | 'plan'
  | 'psychology'
  // market foundations
  | 'scam'
  | 'crash'
  | 'journey'
  | 'money'
  | 'macro'
  | 'methodology'
  // the course author's investing concepts
  | 'quality'
  | 'growth'
  | 'income'
  | 'defensive'
  | 'value'
  | 'mindset'
  | 'insight'

const INK = '#e8e6e0'
const DARK = '#0c0c0b'

// Per-scene: the two sky-gradient stops, the motif accent, and a short label
// shown on the card so the topic reads instantly. Muted, distinct hues so
// topics are told apart without going full rainbow.
const SCENES: Record<ArtKind, { sky: [string, string]; accent: string; label: string }> = {
  macd: { sky: ['#123a34', '#0a1614'], accent: '#3fbf9a', label: 'MACD' },
  rsi: { sky: ['#3b2f6b', '#12101f'], accent: '#8b7bf0', label: 'RSI' },
  bollinger: { sky: ['#243a4a', '#0c1218'], accent: '#57b6c9', label: 'Bollinger' },
  fibonacci: { sky: ['#5a4711', '#171204'], accent: '#fab219', label: 'Fibonacci' },
  volume: { sky: ['#1f3a5c', '#0c141f'], accent: '#5aa0e0', label: 'Volume' },
  movingaverage: { sky: ['#1d4d47', '#0d1a18'], accent: '#46b3a3', label: 'MA / EMA' },
  technical: { sky: ['#153f39', '#0a1a17'], accent: '#3fbf9a', label: 'Technicals' },
  candlestick: { sky: ['#123a34', '#0a1614'], accent: '#3fbf9a', label: 'Candles' },
  levels: { sky: ['#523a2a', '#17100b'], accent: '#e08a5a', label: 'Support / Resistance' },
  gap: { sky: ['#4a2f52', '#160e18'], accent: '#c77bd6', label: 'Gaps' },
  screener: { sky: ['#3a3a2a', '#14140d'], accent: '#d8c24a', label: 'Screener' },
  risk: { sky: ['#4a2626', '#170b0b'], accent: '#e0715a', label: 'Risk' },
  plan: { sky: ['#1d4d47', '#0d1a18'], accent: '#46b3a3', label: 'Trade Plan' },
  psychology: { sky: ['#523a2a', '#17100b'], accent: '#e08a5a', label: 'Psychology' },
  scam: { sky: ['#4a2626', '#170b0b'], accent: '#e0575a', label: 'Scams' },
  crash: { sky: ['#243a4a', '#0c1218'], accent: '#5aa0e0', label: 'Crashes' },
  journey: { sky: ['#2a4a2f', '#0d170f'], accent: '#7bb06a', label: 'Journey' },
  money: { sky: ['#5a4711', '#171204'], accent: '#fab219', label: 'Foundations' },
  macro: { sky: ['#243a4a', '#0c1218'], accent: '#57b6c9', label: 'Macro' },
  methodology: { sky: ['#0f463d', '#08201b'], accent: '#5fd0bb', label: 'The System' },
  quality: { sky: ['#1d4d47', '#0d1a18'], accent: '#46b3a3', label: 'Quality' },
  growth: { sky: ['#3b2f6b', '#12101f'], accent: '#8b7bf0', label: 'Growth' },
  income: { sky: ['#5a4711', '#171204'], accent: '#fab219', label: 'Income' },
  defensive: { sky: ['#1f3a5c', '#0c141f'], accent: '#5aa0e0', label: 'Defense' },
  value: { sky: ['#4a2f52', '#160e18'], accent: '#c77bd6', label: 'Value' },
  mindset: { sky: ['#523a2a', '#17100b'], accent: '#e08a5a', label: 'Mindset' },
  insight: { sky: ['#3a3a2a', '#14140d'], accent: '#d8c24a', label: 'Insight' },
}

// ---- title / tag / category → scene ------------------------------------------
// Matched most-specific first. Terms are matched case-insensitively against the
// title first (so a descriptive title wins over noisy tags), then title+tags.
const KEYWORDS: [ArtKind, string[]][] = [
  ['methodology', ['methodology', '交易系统', '交易系統']],
  ['macd', ['macd', '黄金交叉', '死亡交叉', '黃金交叉']],
  ['rsi', ['rsi', '相对强弱', '相對強弱', '超买', '超卖']],
  ['bollinger', ['bollinger', '布林', '通道']],
  ['fibonacci', ['fibonacci', 'fib', '斐波那契', '黄金比例', '黃金比例', '回撤']],
  ['volume', ['volume', '成交量', '放量', '缩量', '縮量', '量价', '量能']],
  ['gap', ['gap', '缺口', '跳空']],
  ['levels', ['support', 'resistance', '支撑', '阻力', '支撐']],
  ['movingaverage', ['ema', 'moving average', '均线', '均線', '移动平均', 'ma与ema', 'ma與ema', '顺势', '順勢']],
  ['candlestick', ['candlestick', 'candle', 'k线', 'k線', '阳烛', '阴烛', '陽燭', '陰燭', '早晨之星', '黄昏之星', '黃昏之星', '锤头', '見頂', '见顶', '见底', '見底', '烛']],
  ['screener', ['screener', 'tradingview', '筛选器', '篩選器', '选股', '選股', 'mlt', '虚拟', '虛擬']],
  ['plan', ['trading plan', '交易计划', '交易計劃', '交易計畫']],
  ['risk', ['stop loss', 'stop-loss', '止损', '止盈', '止損', '卖出', '賣出', '怎么卖', '盈亏比', '盈虧比', '风险', '風險', '订单', '訂單', '套牢', '效率']],
  ['scam', ['ponzi', '庞氏', '龐氏', 'money game', '骗局', '騙局', '庄家', '莊家', '玩弄', '大鳄', '大鱷']],
  ['macro', ['美股', '美国股票', '美國股票', 'macro', 'market', '基本面', '筹码面', '籌碼面', '大盘', '大盤']],
  ['crash', ['crash', '风暴', '風暴', '危机', '危機', '暴跌', '崩盘', '崩盤', '新冠', '疫情', '肺炎']],
  ['journey', ['journey', '大学', '大學', '之旅', '第一桶金', '创业', '創業', '电影', '電影']],
  ['money', ['本钱', '本錢', '一桶金', '适合投资', '適合投資', 'capital', '入门', '入門']],
  ['psychology', ['psychology', '心理', '盲点', '盲點', '情绪', '情緒', '逆向', '心态', '心態']],
  ['mindset', ['mindset', 'discipline', 'patience', 'emotion', 'fear', 'greed']],
  ['growth', ['growth', 'momentum', 'breakout', 'multibagger', 'compounding', 'tenbagger', '转势', '轉勢', '板块', '板塊']],
  ['technical', ['technical', '技术分析', '技術分析', '核心功能', 'chart', 'trend', 'indicator', '指标', '指標', '趋势', '趨勢']],
  // the course author's investing-concept vocabulary
  ['income', ['dividend', 'income', 'yield', 'payout', 'cash flow', 'cashflow']],
  ['value', ['value', 'valuation', 'undervalued', 'cheap', 'fair value', 'intrinsic', 'discount']],
  ['defensive', ['defensive', 'recession', 'hedge', 'safe', 'protection', 'downturn']],
  ['quality', ['quality', 'moat', 'compound', 'wide-moat', 'qmi', 'fundamental', 'business', 'wealth']],
]

const CATEGORY_KIND: Record<string, ArtKind> = {
  Methodology: 'methodology',
  Indicators: 'technical',
  'Price Action & Candlesticks': 'candlestick',
  'Risk & Trade Management': 'risk',
  'Psychology & Mindset': 'psychology',
  'Tools & Screeners': 'screener',
  'Case Studies': 'growth',
  'Market Foundations': 'macro',
}

function matchKind(hay: string): ArtKind | null {
  for (const [kind, words] of KEYWORDS) {
    if (words.some((w) => hay.includes(w))) return kind
  }
  return null
}

export function kindForLesson(lesson: Lesson): ArtKind {
  const title = lesson.title.toLowerCase()
  const all = [title, ...(lesson.content.tags ?? [])].join(' ').toLowerCase()
  const cat = lesson.content.category ?? ''
  return matchKind(title) ?? matchKind(all) ?? CATEGORY_KIND[cat] ?? 'insight'
}

export function artForLesson(lesson: Lesson): { kind: ArtKind; label: string } {
  const kind = kindForLesson(lesson)
  return { kind, label: SCENES[kind].label }
}

// Legacy Course Author motifs already drawn near the banner's visible centre — they
// must NOT get the downward nudge the newer, higher-drawn motifs need.
const CENTERED_MOTIFS = new Set<ArtKind>([
  'quality',
  'growth',
  'income',
  'defensive',
  'value',
  'mindset',
  'macro',
])

// ---- the component -----------------------------------------------------------
export function LessonArtwork({ kind, className }: { kind: ArtKind; className?: string }) {
  const { sky, accent } = SCENES[kind]
  const gid = `sky-${kind}`
  return (
    <svg
      viewBox="0 0 320 132"
      className={className}
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={`${SCENES[kind].label} illustration`}
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sky[0]} />
          <stop offset="1" stopColor={sky[1]} />
        </linearGradient>
        <radialGradient id={`${gid}-glow`} cx="0.5" cy="0.5" r="0.6">
          <stop offset="0" stopColor={accent} stopOpacity="0.28" />
          <stop offset="1" stopColor={accent} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* sky + soft accent glow behind the subject */}
      <rect x="0" y="0" width="320" height="132" fill={`url(#${gid})`} />
      <rect x="0" y="0" width="320" height="132" fill={`url(#${gid}-glow)`} />

      {/* ground curve */}
      <path d="M0 108 Q160 88 320 108 L320 132 L0 132 Z" fill={DARK} opacity="0.55" />
      <path d="M0 108 Q160 88 320 108" fill="none" stroke={accent} strokeOpacity="0.4" strokeWidth="1" />

      {/* faint rising bars — the shared 'market' motif in the lower-right */}
      <g opacity="0.5" fill={accent} fillOpacity="0.35">
        <rect x="250" y="92" width="8" height="12" rx="1.5" />
        <rect x="264" y="84" width="8" height="20" rx="1.5" />
        <rect x="278" y="74" width="8" height="30" rx="1.5" />
        <rect x="292" y="62" width="8" height="42" rx="1.5" />
      </g>
      <path d="M254 98 L268 90 L282 80 L298 66" fill="none" stroke={INK} strokeOpacity="0.5" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />

      {/* per-topic centrepiece. The short, wide banner crops the SVG around
          viewBox mid (y≈66) via preserveAspectRatio slice. The legacy Course Author
          motifs are already drawn around that centre; the newer topic motifs are
          drawn higher, so only those get nudged down to sit centred (nudging the
          legacy ones too would push them off the bottom). */}
      <g transform={`translate(0 ${CENTERED_MOTIFS.has(kind) ? 0 : 11})`}>
        <Motif kind={kind} accent={accent} />
      </g>
    </svg>
  )
}

function Motif({ kind, accent }: { kind: ArtKind; accent: string }) {
  // No `fill` here — each shape sets its own (accent fill or "none"), so the
  // spread never collides with an explicit fill prop.
  const stroke = { stroke: INK, strokeWidth: 2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const }
  switch (kind) {
    case 'macd': // zero line, diverging histogram, two crossing lines
      return (
        <g transform="translate(112 30)">
          <line x1="0" y1="34" x2="96" y2="34" stroke={INK} strokeOpacity="0.35" strokeWidth="1" />
          {([[6, -6], [18, -12], [30, -4], [42, 6], [54, 13], [66, 18], [78, 10]] as [number, number][]).map(([x, h], i) => (
            <rect key={i} x={x} y={h < 0 ? 34 + h : 34} width="8" height={Math.abs(h)} rx="1" fill={accent} fillOpacity="0.4" />
          ))}
          <path d="M2 28 L20 30 L38 22 L56 16 L74 10 L92 14" fill="none" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
          <path d="M2 20 L20 22 L38 26 L56 20 L74 16 L92 12" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
          <circle cx="56" cy="18" r="3.5" fill={accent} stroke={INK} strokeWidth="1.5" />
        </g>
      )
    case 'rsi': // framed oscillator with 70/30 bands + a wave dipping oversold
      return (
        <g transform="translate(110 24)">
          <rect x="0" y="0" width="100" height="60" rx="3" fill={accent} fillOpacity="0.08" {...stroke} />
          <line x1="0" y1="14" x2="100" y2="14" stroke={accent} strokeOpacity="0.55" strokeWidth="1" strokeDasharray="4 3" />
          <line x1="0" y1="46" x2="100" y2="46" stroke={accent} strokeOpacity="0.55" strokeWidth="1" strokeDasharray="4 3" />
          <path d="M2 40 C16 8 26 8 40 30 C52 48 64 50 78 18 C86 6 94 12 98 20" fill="none" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="78" cy="18" r="3" fill={INK} />
        </g>
      )
    case 'bollinger': // upper/lower envelope with a price line weaving inside
      return (
        <g transform="translate(108 26)">
          <path d="M0 8 Q50 0 100 12 L100 52 Q50 40 0 48 Z" fill={accent} fillOpacity="0.1" />
          <path d="M0 8 Q50 0 100 12" fill="none" stroke={accent} strokeOpacity="0.65" strokeWidth="1.5" />
          <path d="M0 48 Q50 40 100 52" fill="none" stroke={accent} strokeOpacity="0.65" strokeWidth="1.5" />
          <path d="M0 28 Q50 20 100 32" fill="none" stroke={INK} strokeOpacity="0.4" strokeWidth="1" strokeDasharray="3 3" />
          <path d="M2 30 L14 20 L26 34 L38 18 L50 30 L62 40 L74 24 L86 34 L98 26" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )
    case 'fibonacci': // horizontal ratio levels crossed by a rise-then-retrace
      return (
        <g transform="translate(108 24)">
          {[0, 14, 28, 42, 56].map((y, i) => (
            <line key={i} x1="0" y1={y + 4} x2="100" y2={y + 4} stroke={accent} strokeOpacity={0.25 + i * 0.12} strokeWidth="1" />
          ))}
          <path d="M2 58 L46 8 L70 40 L98 22" fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="46" cy="8" r="3" fill={accent} stroke={INK} strokeWidth="1.5" />
          <circle cx="70" cy="40" r="3" fill={accent} stroke={INK} strokeWidth="1.5" />
        </g>
      )
    case 'volume': // volume bars with one climax bar + a price line above
      return (
        <g transform="translate(110 20)">
          <path d="M2 14 L18 10 L34 18 L50 8 L66 14 L82 6 L98 12" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          {([[2, 44], [14, 38], [26, 50], [38, 32], [50, 46], [62, 26], [74, 40], [86, 20]] as [number, number][]).map(([x, y], i) => (
            <rect key={i} x={x} y={y} width="9" height={64 - y} rx="1" fill={accent} fillOpacity={i === 5 ? 0.6 : 0.3} stroke={i === 5 ? INK : 'none'} strokeWidth="1" />
          ))}
        </g>
      )
    case 'movingaverage': // jagged price with a smooth MA riding through it
      return (
        <g transform="translate(108 26)">
          <path d="M2 44 L14 30 L26 40 L38 20 L50 34 L62 16 L74 28 L86 12 L98 22" fill="none" stroke={INK} strokeOpacity="0.55" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M2 42 Q26 34 50 28 T98 18" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" />
        </g>
      )
    case 'technical': // a rising line chart on an axis — TA foundations
      return (
        <g transform="translate(112 26)">
          <line x1="0" y1="0" x2="0" y2="58" stroke={INK} strokeOpacity="0.4" strokeWidth="1.5" />
          <line x1="0" y1="58" x2="96" y2="58" stroke={INK} strokeOpacity="0.4" strokeWidth="1.5" />
          <path d="M4 50 L24 40 L44 46 L64 24 L84 12" fill="none" stroke={accent} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M4 58 L4 50 M24 58 L24 40 M44 58 L44 46 M64 58 L64 24 M84 58 L84 12" stroke={accent} strokeOpacity="0.2" strokeWidth="1" />
          <circle cx="84" cy="12" r="3.5" fill={accent} stroke={INK} strokeWidth="1.5" />
        </g>
      )
    case 'candlestick': // candlesticks with a trendline
      return (
        <g transform="translate(120 26)">
          {([[6, 30, 10, 44, 18], [24, 20, 8, 48, 12], [42, 26, 6, 40, 16], [60, 12, 8, 34, 6]] as number[][]).map(
            ([x, bt, , bb, wt], i) => (
              <g key={i} stroke={INK} strokeWidth="2" strokeLinecap="round">
                <line x1={x + 4} y1={bt} x2={x + 4} y2={bb} />
                <rect x={x} y={Math.min(bt, wt) + 8} width="9" height="16" rx="1.5" fill={accent} fillOpacity={i % 2 ? 0.15 : 0.3} />
              </g>
            ),
          )}
          <path d="M4 58 L66 20" stroke={accent} strokeWidth="2" strokeDasharray="4 3" strokeLinecap="round" />
        </g>
      )
    case 'levels': // support & resistance rails with price bouncing between
      return (
        <g transform="translate(108 24)">
          <line x1="0" y1="10" x2="100" y2="10" stroke={accent} strokeWidth="2" strokeDasharray="5 3" />
          <line x1="0" y1="52" x2="100" y2="52" stroke={accent} strokeWidth="2" strokeDasharray="5 3" />
          <path d="M4 52 L22 12 L40 50 L58 14 L76 50 L94 20" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          {([[22, 12], [58, 14], [40, 50], [76, 50]] as [number, number][]).map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="2.6" fill={accent} />
          ))}
        </g>
      )
    case 'gap': // low candles, a dashed gap band, then a jump to high candles
      return (
        <g transform="translate(108 22)">
          <g stroke={INK} strokeWidth="2" strokeLinecap="round">
            <line x1="10" y1="40" x2="10" y2="58" />
            <rect x="6" y="44" width="9" height="10" fill={accent} fillOpacity="0.3" />
            <line x1="26" y1="38" x2="26" y2="56" />
            <rect x="22" y="42" width="9" height="10" fill={accent} fillOpacity="0.3" />
          </g>
          <rect x="34" y="24" width="20" height="14" fill={accent} fillOpacity="0.12" stroke={accent} strokeDasharray="3 3" strokeWidth="1" />
          <g stroke={INK} strokeWidth="2" strokeLinecap="round">
            <line x1="66" y1="8" x2="66" y2="26" />
            <rect x="62" y="12" width="9" height="10" fill={accent} fillOpacity="0.45" />
            <line x1="82" y1="6" x2="82" y2="24" />
            <rect x="78" y="10" width="9" height="10" fill={accent} fillOpacity="0.45" />
          </g>
          <path d="M44 22 L44 12 M40 16 L44 12 L48 16" stroke={accent} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )
    case 'screener': // a funnel filtering many candidates down to a few
      return (
        <g transform="translate(120 22)">
          <path d="M4 6 L60 6 L38 30 L38 52 L26 52 L26 30 Z" fill={accent} fillOpacity="0.15" {...stroke} />
          {([14, 32, 50] as number[]).map((cx, i) => (
            <circle key={i} cx={cx} cy="14" r="2.6" fill={accent} />
          ))}
          <circle cx="32" cy="60" r="3.2" fill={accent} stroke={INK} strokeWidth="1.2" />
        </g>
      )
    case 'risk': // a shield-check + a falling price breaking a dashed stop line
      return (
        <g transform="translate(104 20)">
          <path d="M14 2 L26 6 C26 20 21 28 14 32 C7 28 2 20 2 6 Z" fill={accent} fillOpacity="0.2" {...stroke} />
          <path d="M8 15 L12 20 L20 10" stroke={accent} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="34" y1="46" x2="104" y2="46" stroke={accent} strokeWidth="2" strokeDasharray="5 3" />
          <path d="M36 12 L52 24 L64 18 L78 34 L90 30 L102 44" fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M97 44 L107 44 L102 52 Z" fill={accent} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
        </g>
      )
    case 'plan': // a clipboard with a ticked checklist
      return (
        <g transform="translate(126 22)">
          <rect x="6" y="6" width="58" height="62" rx="4" fill={accent} fillOpacity="0.12" {...stroke} />
          <rect x="25" y="1" width="20" height="10" rx="2" fill={accent} fillOpacity="0.4" {...stroke} />
          {[20, 34, 48].map((y, i) => (
            <g key={i}>
              <path d={`M14 ${y} l4 4 l6 -8`} stroke={accent} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              <line x1="30" y1={y} x2="56" y2={y} stroke={INK} strokeWidth="2" strokeLinecap="round" />
            </g>
          ))}
        </g>
      )
    case 'psychology': // a head with a brain squiggle — the trader's mind
      return (
        <g transform="translate(126 22)">
          <circle cx="30" cy="30" r="24" fill={accent} fillOpacity="0.15" {...stroke} />
          <path d="M20 22 Q24 15 30 19 Q36 15 40 22 Q47 26 40 32 Q45 38 36 40 Q30 46 24 40 Q15 38 20 32 Q15 26 20 22 Z" fill="none" stroke={accent} strokeWidth="1.8" strokeLinejoin="round" />
          <line x1="30" y1="19" x2="30" y2="40" stroke={accent} strokeOpacity="0.6" strokeWidth="1.2" />
        </g>
      )
    case 'scam': // a cracked pyramid + a warning triangle — Ponzi / manipulation
      return (
        <g transform="translate(112 22)">
          <path d="M32 4 L60 56 L4 56 Z" fill={accent} fillOpacity="0.15" {...stroke} />
          <line x1="18" y1="30" x2="46" y2="30" stroke={INK} strokeOpacity="0.5" strokeWidth="1.5" />
          <line x1="11" y1="44" x2="53" y2="44" stroke={INK} strokeOpacity="0.5" strokeWidth="1.5" />
          <path d="M32 4 L28 30 L36 44 L30 56" stroke={accent} strokeWidth="2" fill="none" strokeLinejoin="round" />
          <path d="M78 22 L96 54 L60 54 Z" fill={accent} fillOpacity="0.28" {...stroke} />
          <line x1="78" y1="34" x2="78" y2="44" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="78" cy="49" r="1.7" fill={INK} />
        </g>
      )
    case 'crash': // a steep breakdown with a down arrow
      return (
        <g transform="translate(110 22)">
          <path d="M4 8 L24 22 L38 14 L54 34 L70 28 L92 54" fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M92 54 L80 52 M92 54 L90 42" stroke={accent} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="4" cy="8" r="3" fill={accent} />
        </g>
      )
    case 'journey': // a winding path to a summit flag, sun overhead
      return (
        <g transform="translate(108 20)">
          <circle cx="18" cy="14" r="9" fill={accent} fillOpacity="0.3" {...stroke} />
          <path d="M6 58 C34 52 24 34 48 30 C72 26 64 14 88 14" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeDasharray="1 6" />
          <path d="M88 14 L88 2 L98 5 L88 8" fill={accent} {...stroke} />
          <circle cx="6" cy="58" r="3" fill={INK} />
        </g>
      )
    case 'money': // ascending coin stacks with a growth sprout — small capital
      return (
        <g transform="translate(120 24)">
          {([[4, 3], [24, 5], [44, 7]] as [number, number][]).map(([x, n], ci) =>
            Array.from({ length: n }).map((_, i) => (
              <ellipse key={`${ci}-${i}`} cx={x + 8} cy={56 - i * 6} rx="10" ry="4" fill={accent} fillOpacity="0.25" {...stroke} />
            )),
          )}
          <line x1="52" y1="16" x2="52" y2="26" stroke={accent} strokeWidth="2" strokeLinecap="round" />
          <path d="M52 18 Q44 16 40 8 Q50 8 52 18 M52 16 Q60 12 66 6 Q56 6 52 16" fill={accent} fillOpacity="0.35" stroke={accent} strokeWidth="1.4" strokeLinejoin="round" />
        </g>
      )
    case 'macro': // a globe with a market orbit
      return (
        <g transform="translate(132 30)">
          <circle cx="28" cy="34" r="26" fill={accent} fillOpacity="0.15" {...stroke} />
          <ellipse cx="28" cy="34" rx="10" ry="26" fill="none" {...stroke} />
          <line x1="2" y1="34" x2="54" y2="34" {...stroke} />
          <path d="M8 20 Q28 26 48 20 M8 48 Q28 42 48 48" fill="none" {...stroke} />
        </g>
      )
    case 'methodology': // interconnected nodes + a star — the whole system
      return (
        <g transform="translate(112 22)">
          <path d="M16 48 L48 16 L80 48" fill="none" stroke={accent} strokeOpacity="0.55" strokeWidth="1.5" />
          <line x1="16" y1="48" x2="80" y2="48" stroke={accent} strokeOpacity="0.55" strokeWidth="1.5" />
          <circle cx="16" cy="48" r="8" fill={accent} fillOpacity="0.25" {...stroke} />
          <circle cx="80" cy="48" r="8" fill={accent} fillOpacity="0.25" {...stroke} />
          <circle cx="48" cy="16" r="11" fill={accent} fillOpacity="0.3" {...stroke} />
          <path d="M48 9 l2 4.2 4.6 0.5 -3.4 3.1 0.9 4.5 -4.1 -2.2 -4.1 2.2 0.9 -4.5 -3.4 -3.1 4.6 -0.5 z" fill={accent} stroke={INK} strokeWidth="0.8" strokeLinejoin="round" />
        </g>
      )
    case 'quality': // a fortress on the hill — wide-moat quality
      return (
        <g transform="translate(123 34)">
          <rect x="6" y="26" width="60" height="34" rx="2" fill={accent} fillOpacity="0.2" {...stroke} />
          {[6, 20, 34, 48, 60].map((x) => (
            <rect key={x} x={x} y="18" width="8" height="10" fill={accent} fillOpacity="0.2" {...stroke} />
          ))}
          <rect x="30" y="40" width="12" height="20" fill="none" {...stroke} />
          <rect x="14" y="34" width="9" height="9" fill="none" {...stroke} />
          <rect x="49" y="34" width="9" height="9" fill="none" {...stroke} />
          <path d="M36 18 L36 6 L50 10 L36 14" fill={accent} {...stroke} />
        </g>
      )
    case 'growth': // a rocket climbing
      return (
        <g transform="translate(132 30)">
          <path d="M28 6 C40 14 42 34 34 54 L22 54 C14 34 16 14 28 6 Z" fill={accent} fillOpacity="0.2" {...stroke} />
          <circle cx="28" cy="26" r="6" fill="none" {...stroke} />
          <path d="M22 50 L12 62 L22 58 Z M34 50 L44 62 L34 58 Z" fill={accent} fillOpacity="0.3" {...stroke} />
          <path d="M28 58 C26 66 30 66 28 74" stroke={accent} strokeWidth="2.5" fill="none" strokeLinecap="round" />
        </g>
      )
    case 'income': // a crown over falling coins
      return (
        <g transform="translate(120 40)">
          <path d="M8 26 L4 8 L20 20 L32 4 L44 20 L60 8 L56 26 Z" fill={accent} fillOpacity="0.25" {...stroke} />
          <line x1="8" y1="32" x2="56" y2="32" {...stroke} />
          {([[18, 52], [34, 60], [50, 54]] as [number, number][]).map(([cx, cy], i) => (
            <ellipse key={i} cx={cx} cy={cy} rx="8" ry="4.5" fill={accent} fillOpacity="0.2" {...stroke} />
          ))}
        </g>
      )
    case 'defensive': // a shield
      return (
        <g transform="translate(134 34)">
          <path d="M26 4 L48 12 C48 40 38 56 26 64 C14 56 4 40 4 12 Z" fill={accent} fillOpacity="0.2" {...stroke} />
          <path d="M16 30 L24 40 L38 20" fill="none" stroke={accent} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )
    case 'value': // a magnifier over a price tag
      return (
        <g transform="translate(126 34)">
          <rect x="4" y="16" width="34" height="24" rx="3" transform="rotate(-8 21 28)" fill={accent} fillOpacity="0.18" {...stroke} />
          <circle cx="12" cy="22" r="2.5" fill={INK} />
          <circle cx="46" cy="34" r="15" fill="none" {...stroke} />
          <line x1="57" y1="45" x2="70" y2="58" strokeWidth="3.5" stroke={INK} strokeLinecap="round" />
          <path d="M40 34 h12 M46 28 v12" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
        </g>
      )
    case 'mindset': // a summit with a flag + rising sun
      return (
        <g transform="translate(120 30)">
          <circle cx="52" cy="20" r="12" fill={accent} fillOpacity="0.25" {...stroke} />
          <path d="M2 66 L26 22 L40 46 L54 30 L78 66 Z" fill={accent} fillOpacity="0.15" {...stroke} />
          <path d="M26 22 L26 8 L38 12 L26 16" fill={accent} {...stroke} />
        </g>
      )
    default: // insight — a lightbulb
      return (
        <g transform="translate(138 28)">
          <path d="M22 2 C36 2 44 12 44 24 C44 34 36 38 34 46 L10 46 C8 38 0 34 0 24 C0 12 8 2 22 2 Z" fill={accent} fillOpacity="0.2" {...stroke} />
          <line x1="12" y1="52" x2="32" y2="52" {...stroke} />
          <line x1="15" y1="58" x2="29" y2="58" {...stroke} />
          <path d="M22 20 L22 40 M14 28 L22 34 L30 28" fill="none" stroke={INK} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.7" />
        </g>
      )
  }
}
