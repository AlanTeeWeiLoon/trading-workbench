// Educational reference content for the five chart indicators the app can
// overlay (Volume · MACD · RSI · Stochastic · Bollinger Bands). Rendered by the
// Learn → Indicators tab (IndicatorsPage). The parameters here MIRROR the ones
// the live chart actually computes with (see Charts.tsx: BB 20/2, MACD 12/26/9,
// RSI 14, Stochastic 14/3/3), so the reference and the chart never disagree.
//
// Content is a blend of the trader's own study notes (translated from the
// Chinese trading notes) and cross-checked against public references
// (StockCharts, Fidelity, TradingView, bollingerbands.com). The demo charts in
// IndicatorDemo.tsx compute these indicators from a synthetic price series with
// the SAME math the chart uses — the pictures are real output, not hand-drawn.

export type IndicatorKey = 'volume' | 'macd' | 'rsi' | 'stochastic' | 'bollinger'

export interface IndicatorSignal {
  kind: 'bull' | 'bear' | 'neutral'
  title: string
  detail: string
}

export interface IndicatorGuide {
  key: IndicatorKey
  name: string
  nameZh: string
  /** Short form shown on the chart's indicator toggle (BB, MACD…). */
  abbr: string
  icon: string
  /** Identity colour — echoes the line colour used on the live chart. */
  color: string
  /** Where it draws: on the price pane, or in a stacked sub-pane below it. */
  placement: 'overlay' | 'subpane'
  /** What family of thing it measures — a one-word category chip. */
  measures: string
  /** The exact settings the app computes it with. */
  params: string
  /** One line for the grid card. */
  tagline: string
  /** Hero paragraph on the detail page. */
  summary: string
  /** How it is built / the mechanic behind it. */
  how: string[]
  /** How to read it on a chart. */
  read: string[]
  signals: IndicatorSignal[]
  pitfalls: string[]
  /** How professional/experienced traders actually get an edge with it —
   *  distilled from public pro-trader writeups. Highlighted on the page. */
  proTips: string[]
  /** A distilled insight lifted from the personal trading notes (translated). */
  note: string
  sources: { label: string; url: string }[]
}

/** The cross-indicator workflow pros lean on — shown once on the landing page.
 *  No single indicator is an edge; the edge is in how they filter each other. */
export const PRO_WORKFLOW: { title: string; detail: string }[] = [
  {
    title: 'Combine tools that solve DIFFERENT problems',
    detail:
      'The classic pro pairing is a trend/momentum tool (MACD) with a mean-reversion tool (RSI or Stochastic). A bullish MACD cross while RSI is already 80 is a trap — the combined read filters that trade out before you take it. Agreement filters noise; each alone generates false signals.',
  },
  {
    title: 'Trade in the direction of the higher timeframe',
    detail:
      'Multi-timeframe alignment is the workflow most prop traders use: the daily sets the BIAS, the 4-hour gives the TRIGGER, the 1-hour times the ENTRY. Only take an oscillator’s long signal when the bigger trend is up.',
  },
  {
    title: 'When indicators disagree, do nothing',
    detail:
      'RSI and MACD will frequently conflict — those are noise periods, not signals. The correct response is to stand aside and wait for them to line up, not to force a trade.',
  },
  {
    title: 'Read trend context before fading anything',
    detail:
      'Check the slope of the 20-period average first. Flat → a range, where fading the band / oversold reads is valid. Sloped hard → a trend, where fading puts you against momentum. The same signal means opposite things in the two regimes.',
  },
]

export const INDICATOR_GUIDES: IndicatorGuide[] = [
  // ---- Volume --------------------------------------------------------------
  {
    key: 'volume',
    name: 'Volume',
    nameZh: '成交量',
    abbr: 'Volume',
    icon: '📊',
    color: '#7c9cbf',
    placement: 'subpane',
    measures: 'Participation',
    params: 'Shares traded per bar · coloured by up/down close',
    tagline: 'How much conviction is behind a price move — the fuel gauge under the trend.',
    summary:
      'Volume is the number of shares traded in a bar. Every trade has a buyer and a seller, so volume measures how strongly the two sides agree to transact at that price — not direction, but participation. It is the one input that is not derived from price, which is why it is the classic confirmation tool: a move backed by heavy volume has conviction; the same move on thin volume is suspect.',
    how: [
      'Each bar’s height is the total shares (or contracts) traded during that period.',
      'The app tints the bar green when the candle closed up and red when it closed down, so buying vs selling pressure reads at a glance.',
      'What matters is the bar RELATIVE to its recent average — “high” means well above the last ~20 bars, not any absolute number.',
    ],
    read: [
      'Rising price + rising volume = a healthy, well-supported trend.',
      'Rising price + falling volume = the move is running out of fuel; watch for a stall or reversal.',
      'A breakout is only trustworthy when volume expands with it — a common rule of thumb is at least ~50% above the average bar.',
      'A single bar 3–10× the average (a volume climax) often marks exhaustion at the end of a long move — a short-term top or bottom.',
      'Volume dry-up during a tight consolidation signals sellers are exhausted and often precedes a sharp breakout.',
    ],
    signals: [
      {
        kind: 'bull',
        title: 'Breakout on expanding volume',
        detail: 'Price clears resistance while volume surges — participation confirms the break is real, not a fake-out.',
      },
      {
        kind: 'bull',
        title: 'Quiet pullback in an uptrend',
        detail: 'Price dips but volume shrinks — holders aren’t selling; it’s a wash, not distribution. Healthy for the trend.',
      },
      {
        kind: 'bear',
        title: 'High-level heavy-volume drop',
        detail: 'A big red bar on huge volume near the highs is classic distribution — large money handing stock to the crowd.',
      },
      {
        kind: 'neutral',
        title: 'New high on weak volume',
        detail: 'A fresh price high that volume does not confirm is a warning of exhaustion, not a green light.',
      },
    ],
    pitfalls: [
      'Volume shows participation, not direction — it confirms a move, it never predicts one on its own.',
      'Absolute numbers are meaningless across stocks; always judge against the name’s own recent average.',
      'Open and close auctions, index rebalances and expiries can spike volume for mechanical reasons unrelated to a trade signal.',
    ],
    proTips: [
      'Volume is the referee: pros won’t trust a breakout unless volume is roughly ≥1.5× the 20-bar average in the breakout direction — no volume, no conviction.',
      'They HUNT for volume dry-up inside a tight base (a contraction) — quiet, shrinking bars near resistance are the tell that a breakout is loading.',
      'Climax volume (3–10× average) after an extended move is a profit-taking / fade cue, not a chase — it usually marks exhaustion.',
      'Intraday, they watch relative volume (RVOL vs the same time of day) to spot unusual institutional activity before price shows it.',
    ],
    note:
      'From the notes: volume is a supply-and-demand agreement — the larger it is, the more the market accepts that price, and volume changes tend to LEAD price. High-level heavy-volume selling is the main players unloading; a shrinking-volume pullback inside an uptrend is just a shake-out (they’re not really selling), and price usually resumes higher once the weak hands are washed out.',
    sources: [
      { label: 'LuxAlgo — Volume confirms trends', url: 'https://www.luxalgo.com/blog/using-volume-to-confirm-trends-best-trading-strategies/' },
      { label: 'TrendFeed — Volume indicator guide', url: 'https://trendfeed.com/learning-center/understanding-volume-indicator-a-comprehensive-guide/' },
    ],
  },

  // ---- MACD ----------------------------------------------------------------
  {
    key: 'macd',
    name: 'MACD',
    nameZh: '移动平均收敛散度',
    abbr: 'MACD',
    icon: '🌊',
    color: '#3987e5',
    placement: 'subpane',
    measures: 'Trend + Momentum',
    params: 'MACD line = EMA(12) − EMA(26) · Signal = EMA(9) of MACD · Histogram = MACD − Signal',
    tagline: 'Two moving averages turned into a momentum engine — trend direction and its strength in one pane.',
    summary:
      'MACD (Moving Average Convergence / Divergence) turns the gap between a fast and a slow EMA into a momentum oscillator. When the two EMAs pull apart, momentum is building; when they converge, it is fading. It reads both the trend (which side of zero) and the shift in momentum (the crossover and the histogram) at the same time, which is why it’s one of the most-used indicators anywhere.',
    how: [
      'MACD line (the fast line) = 12-period EMA − 26-period EMA. It is literally the DISTANCE between the two EMAs.',
      'Signal line (the slow line) = a 9-period EMA of the MACD line — a smoothed, slower version of that momentum.',
      'Histogram = MACD line − Signal line. Bars grow as momentum accelerates and shrink as it fades — often the earliest hint.',
    ],
    read: [
      'Above the zero line: the 12-EMA is above the 26-EMA → uptrend / bullish territory (the “bull zone”).',
      'Below the zero line: the 12-EMA is below the 26-EMA → downtrend / bearish territory.',
      'Use the zero line as a TREND FILTER and the crossover as the TIMING — e.g. favour bullish crosses only while MACD is above zero.',
      'The histogram is the tell: shrinking bars mean the crossover is coming; a flip from red to green precedes the golden cross.',
    ],
    signals: [
      {
        kind: 'bull',
        title: 'Golden cross',
        detail: 'MACD line crosses UP through the signal line — the EMA gap is widening faster than its 9-day average; momentum is strengthening.',
      },
      {
        kind: 'bear',
        title: 'Death cross',
        detail: 'MACD line crosses DOWN through the signal line — upward momentum is weakening; trend turning down.',
      },
      {
        kind: 'bull',
        title: 'Bullish divergence',
        detail: 'Price makes a lower low but MACD makes a higher low — selling momentum is drying up; a reversal up may be near.',
      },
      {
        kind: 'bear',
        title: 'Bearish divergence',
        detail: 'Price makes a higher high but MACD makes a lower high — the rally is losing power even as price climbs.',
      },
    ],
    pitfalls: [
      'MACD is LAGGING — it’s built from moving averages, so it reacts to price that has already printed.',
      'In a sideways, trendless market it whipsaws — crossovers fire constantly and most are noise.',
      'A crossover is a change in momentum, not proof the trend will continue — confirm with structure and price action.',
    ],
    proTips: [
      'The pro rule: zero line = trend FILTER, crossover = TIMING. Take bullish crosses only while MACD is above zero (bearish only below) — this one filter kills most whipsaw.',
      'Watch the histogram, not the cross — shrinking bars flag the momentum shift EARLIEST, well before the lines actually cross.',
      'Pair it with RSI: a bullish MACD cross while RSI is already ~80 is exhaustion, not a buy. The two together filter out a lot of bad entries.',
      'Multi-timeframe: the daily MACD sets the bias, a lower-timeframe cross times the entry in that same direction.',
    ],
    note:
      'From the notes: MACD is all about “distance”. The fast line (DIF) is the distance between EMA12 and EMA26; the signal line (DEA) applies the EMA formula again to that distance over 9 days. Above zero the short EMA sits above the long EMA — a bullish stack; below zero it’s bearish and weak. Pair it with RSI, Bollinger and the fundamentals rather than trading its crosses blindly.',
    sources: [
      { label: 'altFINS — MACD explained', url: 'https://altfins.com/knowledge-base/macd-line-and-macd-signal-line/' },
      { label: 'Commodity.com — How to read MACD', url: 'https://commodity.com/technical-analysis/macd/' },
    ],
  },

  // ---- RSI -----------------------------------------------------------------
  {
    key: 'rsi',
    name: 'RSI',
    nameZh: '相对强弱指标',
    abbr: 'RSI',
    icon: '🌡️',
    color: '#c084d8',
    placement: 'subpane',
    measures: 'Momentum',
    params: '14-period · Wilder smoothing · scale 0–100 · bands at 70 / 30',
    tagline: 'A 0–100 thermometer of momentum — how hot recent gains run versus recent losses.',
    summary:
      'The Relative Strength Index, developed by J. Welles Wilder, is a momentum oscillator that compares the size of recent gains to recent losses over 14 bars and maps it to a 0–100 scale. It moves independently of price, which makes it good at two jobs: flagging when a move is stretched (overbought / oversold), and — more powerfully — spotting momentum that is diverging from price before the turn shows up in the candles.',
    how: [
      'Over the last 14 bars it averages the up-closes and the down-closes separately (Wilder’s smoothing).',
      'RSI = 100 − 100 / (1 + avgGain / avgLoss). All gains → 100; all losses → 0.',
      'The result oscillates 0–100, with 70 and 30 the conventional overbought / oversold lines (some use 80 / 20 for volatile names).',
    ],
    read: [
      'Above 70 = overbought: recent gains far outweigh losses; the move may be overheated — consider trimming, not chasing.',
      'Below 30 = oversold: recent losses far outweigh gains; a bounce becomes more likely — a spot to watch for longs.',
      'The 50 line acts as a momentum midline — holding above 50 is bullish bias, below 50 bearish.',
      'Divergence is the highest-value signal: watch when RSI refuses to follow price to a new extreme.',
    ],
    signals: [
      {
        kind: 'bull',
        title: 'Bullish (bottom) divergence',
        detail: 'Price prints a lower low but RSI prints a HIGHER low — sellers are weakening, buyers quietly building; a bottom may be forming.',
      },
      {
        kind: 'bear',
        title: 'Bearish (top) divergence',
        detail: 'Price prints a higher high but RSI prints a LOWER high — the advance is losing steam even as price rises.',
      },
      {
        kind: 'bull',
        title: 'Cross back above 30',
        detail: 'RSI dips under 30 then climbs back above it — oversold pressure is releasing; often an early bounce cue.',
      },
      {
        kind: 'bear',
        title: 'Cross back below 70',
        detail: 'RSI pops above 70 then falls back under — the overbought push is exhausting.',
      },
    ],
    pitfalls: [
      'In a strong trend RSI can stay overbought (or oversold) for weeks — “overbought” is not “sell”.',
      'Overbought / oversold reads work best in RANGING markets, not trending ones.',
      'Divergence is a warning to pay attention, not a trigger — treat RSI as a screen that flags ideas, then confirm elsewhere.',
    ],
    proTips: [
      'Pros trade the DIVERGENCE, not the 70/30 tag — and it’s highest-probability when it lands at a Bollinger-band extreme alongside a double bottom (W) or double top (M).',
      'They “shift the range”: in an uptrend RSI holds ~40–80 and bounces off the 40–50 zone; in a downtrend it caps near 60. The 50 line becomes a trend gate.',
      'At a band edge they add RSI as a filter — price at the lower band AND RSI<30 (or upper band + RSI>70) is the mean-reversion fade that actually carries an edge.',
      'Use it to SHORTLIST, then confirm with price structure — most pros treat RSI as an idea generator, never a standalone trigger.',
    ],
    note:
      'From the notes: a high RSI only tells you the stock’s recent rally far outran its dips — buying pressure ≫ selling — so it’s probably overheated and nearer a top; think about lightening up rather than seeing it as an entry. The reverse for a low RSI. Bottom divergence (price lower-lows while RSI steps higher) hints big money is quietly flowing in and a rebound is coming.',
    sources: [
      { label: 'StockCharts — RSI', url: 'https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/relative-strength-index-rsi' },
      { label: 'Fidelity — What is RSI', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/RSI' },
    ],
  },

  // ---- Stochastic ----------------------------------------------------------
  {
    key: 'stochastic',
    name: 'Stochastic',
    nameZh: '随机指标 (KDJ)',
    abbr: 'Stoch',
    icon: '🎚️',
    color: '#5aa9e6',
    placement: 'subpane',
    measures: 'Momentum',
    params: '%K = 14, smoothed 3 · %D = 3-period average of %K · bands at 80 / 20',
    tagline: 'Where price closes inside its recent range — a fast, sensitive overbought/oversold gauge.',
    summary:
      'The Stochastic Oscillator (the KDJ family) measures where the close sits within the high-low range of the last 14 bars, on a 0–100 scale. The idea: in an uptrend closes cluster near the top of the range, in a downtrend near the bottom. It reacts faster than RSI, so it’s prized for timing turns inside a range — at the cost of more false signals in a strong trend.',
    how: [
      '%K = (close − lowest low) / (highest high − lowest low) × 100 over 14 bars, then smoothed by 3.',
      '%D = a 3-period moving average of %K — the slower “signal” line.',
      'Both ride a 0–100 scale; 80 and 20 mark the overbought and oversold zones.',
    ],
    read: [
      'Above 80 = overbought (closing near the top of the range); below 20 = oversold (closing near the bottom).',
      '%K crossing %D is the trigger — a cross is far more reliable near the 80/20 extremes than in the mushy 40–60 middle.',
      'Above 50, buyers hold the upper hand; below 50, sellers do.',
      'More sensitive than RSI — it turns earlier, which cuts both ways (earlier signals, more noise).',
    ],
    signals: [
      {
        kind: 'bull',
        title: 'Bullish cross from oversold',
        detail: '%K crosses UP through %D while below ~20 — the strongest long cue this oscillator gives.',
      },
      {
        kind: 'bear',
        title: 'Bearish cross from overbought',
        detail: '%K crosses DOWN through %D while above ~80 — momentum rolling over at a range high.',
      },
      {
        kind: 'bull',
        title: 'Oversold divergence',
        detail: 'Price lower low, stochastic higher low, then a %K/%D cross — a high-probability reversal combo.',
      },
      {
        kind: 'neutral',
        title: 'Mid-range crossover',
        detail: 'A cross between 40 and 60 carries little edge — wait for the extremes.',
      },
    ],
    pitfalls: [
      'Its high sensitivity “blunts” (钝化) in a strong trend — it can pin near 80 or 20 for a long stretch while price keeps going.',
      'Overbought does not mean sell and oversold does not mean buy — it needs the crossover and, ideally, the trend’s permission.',
      'Best used to time entries WITHIN a range or trend, not to call the trend itself.',
    ],
    proTips: [
      'Only trust crosses at the 80/20 EXTREMES — pros ignore mid-range (40–60) crosses entirely as low-edge noise.',
      'They use it as a pullback-timing tool inside a trend: buy oversold %K/%D crosses ONLY when the higher-timeframe trend is up (trend + timing, not trend-calling).',
      'Divergence + an oversold cross together is one of the highest-probability reversal combos any oscillator gives.',
      'In a strong, trending name they expect blunting and stop fading it — the signal quality drops until price ranges again.',
    ],
    note:
      'From the notes: KDJ uses the close, high and low over a window (typically 9 days) to judge where price sits. K crossing D up is a golden cross, down is a death cross; above 80 overbought, below 20 oversold. It’s more sensitive to overbought/oversold than RSI in the short term — and the J line pushing past 100 flags top risk, below 0 flags a likely bottom.',
    sources: [
      { label: 'Fidelity — Stochastic oscillator', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/fast-stochastic' },
      { label: 'TradingView — Stochastic', url: 'https://www.tradingview.com/support/solutions/43000502332-stochastic/' },
    ],
  },

  // ---- Bollinger Bands -----------------------------------------------------
  {
    key: 'bollinger',
    name: 'Bollinger Bands',
    nameZh: '布林带',
    abbr: 'BB',
    icon: '📏',
    color: '#e35d9c',
    placement: 'overlay',
    measures: 'Volatility',
    params: 'Basis = SMA(20) · Upper/Lower = basis ± 2 × standard deviation',
    tagline: 'A volatility envelope that breathes with the market — bands squeeze before a move and flare during it.',
    summary:
      'Bollinger Bands, created by John Bollinger, wrap a moving average in an envelope set two standard deviations away. Because standard deviation IS volatility, the bands widen when the market gets choppy and pinch in when it goes quiet. They frame price in relative terms — “high” at the upper band, “low” at the lower — and their width tells you when a big move is being coiled.',
    how: [
      'Middle band (basis) = 20-period simple moving average.',
      'Upper band = basis + 2 standard deviations of the last 20 closes; lower band = basis − 2 standard deviations.',
      'Statistically ~2σ contains the large majority of recent closes, so tags of the band are “stretched”, not automatic reversals.',
    ],
    read: [
      'The Squeeze: bands narrowing to a tight waist = low volatility coiling → a sharp move (either way) often follows.',
      'A close pushing OUT of the band as the bands FLARE open confirms a breakout with real volatility behind it.',
      '“Walking the band”: in a strong trend price hugs the upper (or lower) band bar after bar — do not fade it; it signals strength.',
      'The basis (middle SMA) doubles as dynamic support/resistance and a target for pullbacks.',
    ],
    signals: [
      {
        kind: 'bull',
        title: 'Squeeze → upside breakout',
        detail: 'Pinched bands then a close above the upper band as bands expand — a volatility breakout to the upside.',
      },
      {
        kind: 'bear',
        title: 'Squeeze → downside breakdown',
        detail: 'Pinched bands then a close below the lower band as bands expand — a breakdown with volatility behind it.',
      },
      {
        kind: 'neutral',
        title: 'Band tag in a range',
        detail: 'In a sideways market, tags of the outer band tend to mean-revert back toward the basis — a range-fade cue.',
      },
      {
        kind: 'bull',
        title: 'Walking the upper band',
        detail: 'Repeated closes riding the upper band = an intense uptrend; stay with it until price breaks back to the basis.',
      },
    ],
    pitfalls: [
      'A tag of the band is NOT a signal by itself — Bollinger himself calls band touches “tags”, not buy/sell triggers.',
      'A squeeze tells you a move is COMING, not which DIRECTION — wait for the break and the volume/expansion to confirm.',
      'Fading the bands in a strong trend is a classic mistake — price can walk the band far longer than you expect.',
    ],
    proTips: [
      'The real edge is the SQUEEZE, not the touch: bands at their tightest in months = compressed volatility, and volatility always mean-reverts. Pros wait for the expansion break, not the band tag.',
      'They NEVER treat the bands as railroad tracks — the first check is the 20-SMA slope: flat = fade the bands (range); sloped = trend, so ride “walking the band” instead of fighting it.',
      'The band + RSI combo is a staple: price at the lower band AND RSI<30 (or upper band + RSI>70) is the mean-reversion fade that carries real weight.',
      'RSI divergence at a band extreme + a W-bottom / M-top is, in their words, one of the highest-probability reversal setups in technical analysis.',
    ],
    note:
      'The notes lean on Bollinger as a confirmation partner rather than a standalone system — pairing a band breakout with MACD, RSI and volume (量价齐升, price-and-volume rising together) before trusting it, exactly as the squeeze/expansion rule advises.',
    sources: [
      { label: 'StockCharts — Bollinger Bands', url: 'https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/bollinger-bands' },
      { label: 'Fidelity — Bollinger Bands', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/bollinger-bands' },
    ],
  },
]

export const indicatorByKey = (key: string): IndicatorGuide | undefined =>
  INDICATOR_GUIDES.find((g) => g.key === key)
