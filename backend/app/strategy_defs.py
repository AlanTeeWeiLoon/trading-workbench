"""Strategy registry — transcribed from `Trading Strategies.docx`.

Each entry is the single source of truth for one strategy: the page renders
it, the screener preset comes from it, and the upcoming detection/backtest/
signal engines will key off the same `id`. Criteria wording follows the
document (text + slides) so the user can verify the transcription.
"""
from .schemas import ScreenerFilter, ScreenerSpec, StrategyDef

# The base swing screen every strategy starts from — mirrors FS_BASE in
# frontend/src/components/strategies/ForceStrike.tsx (see the measurement
# there). Dollar volume, not share count, and no upper price cap: the old
# $10-500 / 1M-shares rule excluded leaders like MSFT, META, LLY and COST.
# moomoo's N-day TURNOVER/VOLUME are sums over the window, hence the x20.
BASE_SWING_FILTERS = [
    ScreenerFilter(family="simple", field="CUR_PRICE", min=10),
    ScreenerFilter(family="simple", field="MARKET_VAL", min=2_000_000_000),
    ScreenerFilter(family="simple", field="TURNOVER", min=50_000_000 * 20, days=20),
    ScreenerFilter(family="simple", field="VOLUME", min=300_000 * 20, days=20),
]
BASE_SWING_TEXT = (
    "Base swing screen: price ≥ $10, market cap ≥ $2B, ≥ $50M traded a day "
    "(and ≥ 300k shares) — liquid names, measured in dollars"
)

BULLISH_FORCE_STRIKE = StrategyDef(
    id="bullish_force_strike",
    name="Bullish Force Strike Bar Formation",
    style="Swing trading",
    direction="LONG",
    summary=(
        "A price-action fractal that is a bear trap of the mother bar range: "
        "after inside-bar indecision, price falsely breaks below the mother "
        "bar low (stopping out shorts/weak longs) and returns into the range "
        "with a bullish execution bar. Traded standalone only in the right "
        "context — an uptrend retracement into the 20/50/100/150 SMA and/or a "
        "force bottom scenario (a test of the 200 SMA also qualifies)."
    ),
    timeframes=[
        "Daily bars — swing (doc chart: 1 year / 2-day)",
        "Weekly bars — swing (4 years / 1-week; feedback ≈ 1.5 months)",
        "Monthly bars — position (10 years / 1-month; feedback ≈ 6 months)",
        "30-minute bars — short term (5 days / 30-min)",
    ],
    formation=[
        "Mother bar sets the range; a baby bar must be equal to or within the mother bar's high–low range (inside bar) — \"only know there is a mother when there is a baby\". The mother and baby bars may be bullish OR bearish (colour doesn't matter)",
        "Whole formation spans minimum 3 bars, maximum 6 bars",
        "Force strike: price breaks BELOW the mother bar low — the bear trap",
        "Price then RETURNS inside the mother bar range within a cluster of at most 4 bars",
    ],
    context=[
        "Uptrend retracement testing the 20, 50, 100 or 150 SMA, and/or",
        "Force bottom scenario — the false break happens at/under a prior swing low, or",
        "A test of the 200 SMA (also a valid bullish FS scenario)",
        "Formation must NOT be traded without one of these contexts",
    ],
    entry_trigger=[
        "The return into the range must complete with one of the 3 bullish EXE bars:",
        "PIN bar — closes in the top 1/3 of its range with a long lower tail; the body itself may be bullish OR bearish",
        "Bullish Ice Cream bar — bullish body sitting in the top of the range, close near the high; must be a bullish (green) bar",
        "Bullish Mark Up bar — wide bullish body covering most of the range, close near the high; must be a bullish (green) bar",
    ],
    screener_criteria=[
        BASE_SWING_TEXT,
        "Bid–ask spread ≤ 0.5% of price (e.g. ≤ $0.05 on a $10 stock) — checked from live quotes at signal time",
        "Doc minimum: average volume > 100k (the base screen is stricter)",
        "No earnings release within the next 7 days",
    ],
    management=[
        "Stop loss below the strike (false-break) low; R = entry − stop",
        "Target 2R–2.5R, or a strong resistance at least near 2R (variants: fixed 2R / 2.5R, half at 1R–1.5R–2R and half at 2R–2.5R)",
        "Move the stop to breakeven once price moves +1R",
        "Always exit before earnings is announced",
    ],
    screener_spec=ScreenerSpec(
        market="US",
        filters=list(BASE_SWING_FILTERS),
        num=200,
    ),
    status={
        "defined": True,
        "screener": True,
        "backtest": True,
        "signals": False,
        "paper_exec": False,
    },
)

BOUNCE = StrategyDef(
    id="bounce",
    name="Bounce Strategy",
    style="Swing trading",
    direction="BOTH",
    summary=(
        "Buy high-momentum stocks as they bounce off key EMAs during temporary "
        "corrections in a confirmed uptrend (EMA 18>50>100>200); short weak "
        "stocks bouncing down off EMAs in a confirmed downtrend. The bounce "
        "must print a reversal candle whose shadow pierces the EMA followed by "
        "a confirmation candle through the reversal's extreme — entering the "
        "dominant trend on the pullback, exiting before the next one at 2.5R."
    ),
    timeframes=[
        "Daily bars — swing (the doc's primary bounce timeframe)",
        "Weekly bars — position-sized bounces off long EMAs",
    ],
    formation=[
        "Confirmed trend: EMA 18 > 50 > 100 > 200 stacked (long) or 18 < 50 < 100 < 200 (short)",
        "Price pulls back and TESTS the 50, 100, 150 or 200 EMA (18 EMA only with both MACD(18,50,9) and MACD(50,100,9) above zero and bullish)",
        "REVERSAL candle: body above the EMA with the shadow piercing below it — as a single bullish PIN bar, a 2-candle reversal (shadow also below the previous low), a trade-through (closes below the EMA, reclaimed next bar), or a reclaim (opens below the EMA and closes back above it in one candle)",
        "CONFIRMATION candle: bullish, makes a HIGHER low than the reversal low and CLOSES back above the reversal candle's BODY (mirror for shorts) — closing above its full high as well is the stronger form, recorded as STRONG CONFIRM",
        "The EMA must be TESTED, not crossed: price has to arrive from above for a long (support) or from below for a short (resistance)",
    ],
    context=[
        "Stochastics (5,3,3) oversold — %K/%D below 30 at the reversal, or a fresh bullish cross out of oversold (above 70 / bearish for shorts)",
        "MACD (50,100,9) bullish, or no bearish cross within the last 5 candles (mirror for shorts)",
        "Quality extras: the EMA was tested ≥2 times before · trend wave intact (higher lows / lower highs) · 1R within 1–1.5 ATR",
        "Context is scored, never assumed: in a backtest each filter (Stochastics, MACD, strong confirmation) is opt-in so its real value can be measured",
    ],
    entry_trigger=[
        "Entry: buy stop-limit 3–5 cents ABOVE the confirmation candle high (sell stop below its low for shorts)",
        "Stop loss 1: 3–5 cents below the confirmation candle low",
        "Stop loss 2: below the reversal candle low — used when SL1 gives less than 1 ATR of risk",
        "1R (entry − stop) should ideally be more than 1 ATR and less than 1.5 ATR",
    ],
    screener_criteria=[
        BASE_SWING_TEXT,
        "Doc momentum criteria: S&P 500 above its 20 EMA and rising (for longs), strong sector, average volume ≥ 150–200k",
        "Avoid shorting: price < $10, market cap < $1B, or short-interest ratio > 8",
        "No earnings release within the next 7 days",
    ],
    management=[
        "Target 2R–2.5R, or a strong resistance at least near 2R (doc default 2.5R)",
        "Move the stop to breakeven once price moves +1R",
        "Prefer V-shaped bounces; avoid longs into overhead resistance or a counter trend line",
        "Always exit before earnings is announced",
    ],
    screener_spec=ScreenerSpec(
        market="US",
        filters=list(BASE_SWING_FILTERS),
        num=200,
    ),
    status={
        "defined": True,
        "screener": True,
        "backtest": True,
        "signals": False,
        "paper_exec": False,
    },
)

# Bounce Basic — the same detector with rule 1 (the confirmed EMA-stack trend)
# switched off, so a bounce off any key EMA is taken regardless of trend. Kept
# as its own strategy id rather than a toggle so it can be scanned, backtested
# and saved side by side with the strict version for comparison.
BOUNCE_BASIC = BOUNCE.model_copy(
    update={
        "id": "bounce_basic",
        "name": "Bounce Basic (no trend filter)",
        "summary": (
            "The Bounce setup with the trend filter removed: take the bounce "
            "whenever price tests a key EMA and prints the reversal + "
            "confirmation candles, WITHOUT first requiring the EMA stack "
            "(18>50>100>200) to confirm the trend, and WITHOUT the 18 EMA's "
            "double-MACD gate. Everything else is "
            "identical — same EMAs, same candle patterns, same Stochastics / "
            "MACD filters, same stop and 2.5R target. Expect many more signals "
            "of lower average quality; trades that did happen to have the "
            "trend behind them are tagged TREND STACKED so the two can be "
            "compared."
        ),
        "formation": [
            "NO trend filter — neither the EMA stack NOR the 18 EMA's "
            "double-MACD gate is required (both are trend requirements; this "
            "is the only difference from the full Bounce strategy)",
            # Rule 2 is restated without the 18 EMA's MACD proviso, which the
            # basic variant does not enforce.
            "Price pulls back and TESTS the 18, 50, 100, 150 or 200 EMA",
            *BOUNCE.formation[2:],
        ],
        "context": [
            *BOUNCE.context,
            "TREND STACKED is recorded when the EMA stack happened to confirm "
            "anyway — compare those against the rest to see what the trend "
            "filter is actually worth",
        ],
    }
)

BREAKOUT_FROM_BASE = StrategyDef(
    id="breakout_from_base",
    name="Breakout From Base (BFB)",
    style="Swing / position trading",
    direction="LONG",
    summary=(
        "Buy a stock that breaks above the flat-top resistance of a long "
        "consolidation base. Price ranges under a resistance tested at least "
        "3 times (same highs, same-or-higher lows); when a breakout candle "
        "closes its whole body above that level — while still near the 20 EMA, "
        "in a confirmed uptrend with at least one momentum indicator bullish — "
        "a buy-stop above the candle's high enters the new trend. “The "
        "longer it ranges, the harder it breaks.” Long only for now."
    ),
    timeframes=[
        "Daily bars — swing (the doc's primary breakout timeframe)",
        "Weekly bars — position-sized breakouts from multi-month bases",
        "~120 bars of base ≈ 6 months on the daily is the doc's ideal accumulation length",
    ],
    formation=[
        "Consolidation under a FLAT-TOP resistance: swing highs at roughly the same level, the resistance tested at least 3 times",
        "Lows make same or higher lows through the base — no breakdown mid-range",
        "The longer / tighter the base, the stronger the break (doc ideal ≈ 120 bars / 6 months on the daily)",
        "BREAKOUT CANDLE: the candle body OPENS and CLOSES above the resistance — the first close above it",
        "The breakout candle must be near or touching the 20 EMA — not overextended away from it",
    ],
    context=[
        "S&P 500 bullish (20 EMA > 50 MA, price > 20 EMA) and the stock in a bullish sector — an operator check; not scored in a single-stock backtest",
        "Uptrend confirmed: 20 EMA > 40 EMA, and 50 SMA > 150 SMA OR price > 200 SMA with the 200 SMA sloping up",
        "At least 1 of 3 momentum indicators bullish: Force Index (13), MACD (12,26,9) or Parabolic SAR",
    ],
    entry_trigger=[
        "Buy Stop-Limit order a few cents above the HIGH of the breakout candle",
        "Over-extended variant (doc): if the breakout candle is far from the 20 EMA, wait for a retest of resistance and enter above the first bullish candle after the retest — not yet automated here",
    ],
    screener_criteria=[
        BASE_SWING_TEXT,
        "Scan finviz Channel / Horizontal S/R patterns for consolidations with a flat top (doc)",
        "No earnings release within the next 7 days",
    ],
    management=[
        "Stop loss 1.5 ATR below the resistance / support level; R = entry − stop",
        "Target a fixed 2R, OR exit when the 20 EMA crosses below the 40 EMA (ride the trend — approximate with the EMA / ATR trailing stop in the backtest)",
        "Move the stop to breakeven once price moves +1R",
        "Always exit before earnings is announced",
    ],
    screener_spec=ScreenerSpec(
        market="US",
        filters=list(BASE_SWING_FILTERS),
        num=200,
    ),
    status={
        "defined": True,
        "screener": True,
        "backtest": True,
        "signals": False,
        "paper_exec": False,
    },
)

# Bounce Aggressive — the Bounce Basic setup entered at the CLOSE of the
# confirmation candle instead of waiting for a buy-stop above its high on a
# later bar. The delayed stop-order fill was entering higher and later, which
# pushed the stop and the 2.5R target up with it and turned some would-be
# winners into losers. Entering at the confirmation close gets in lower and
# earlier, so R is smaller, the target sits closer, and more of the bounce is
# captured. Same detector, no trend filter (like Basic) — kept as its own id so
# it backtests side by side with Basic to isolate the entry change.
BOUNCE_AGGRESSIVE = BOUNCE_BASIC.model_copy(
    update={
        "id": "bounce_aggressive",
        "name": "Bounce Aggressive (confirm-close entry)",
        "summary": (
            "The Bounce Basic setup entered AGGRESSIVELY — at the CLOSE of the "
            "confirmation candle, instead of waiting for a buy-stop above its "
            "high on a later bar. The stop-order fill was entering higher and "
            "later, pushing the stop and the 2.5R target up with it and turning "
            "some winners into losers; entering at the confirmation close gets "
            "in lower, so the target sits closer and more of the bounce is "
            "captured. Same detector and NO trend filter (like Bounce Basic); "
            "the stop sits just below the setup's swing low (the reversal "
            "candle low). Compare against Bounce Basic to see what the earlier "
            "entry is worth."
        ),
        "entry_trigger": [
            "Entry: at the CLOSE of the confirmation candle — no wait for a "
            "break of its high; filled at that close and managed from the next "
            "bar (the candle is complete, so there is no look-ahead)",
            "Stop loss: just below the reversal candle low — the setup's swing "
            "low / bounce point (the confirmation always makes a higher low, so "
            "this is the true invalidation)",
            "R = entry − stop; because the entry is lower, R is smaller and the "
            "2.5R target sits closer than the stop-order version's",
            "No trend filter (the Bounce Basic setup) — run it beside Bounce "
            "Basic to isolate the effect of the earlier entry",
        ],
        "management": [
            "Target 2R–2.5R off the confirmation-close entry (doc default 2.5R)",
            "Move the stop to breakeven once price moves +1R",
            "Entering earlier trades some confirmation quality for a tighter, "
            "lower entry — judge it by win rate and expectancy vs Bounce Basic",
            "Always exit before earnings is announced",
        ],
    }
)

CANDLE_REVERSAL = StrategyDef(
    id="candle_reversal",
    name="Candlestick Reversal",
    style="Swing trading",
    direction="BOTH",
    summary=(
        "Trade the classic reversal candlestick formations from the Learn "
        "reference — pin/hammer, engulfing, piercing/dark-cloud, tweezers, "
        "harami, counterattack, one-soldier/crow and the morning/evening star "
        "and three-soldiers/crows. A bullish pattern after a decline goes long; "
        "a bearish pattern after an advance goes short. Entry is the "
        "confirmation (pattern) candle's close, the stop sits just beyond the "
        "formation's extreme, and the same detector powers the Learn diagrams, "
        "the screener scan and this backtest — so they can never disagree."
    ),
    timeframes=[
        "Daily bars — swing (the notes' primary timeframe for candle reversals)",
        "Weekly bars — position-sized reversals off long trends",
    ],
    formation=[
        "One of the 20 catalogued single / 2-candle / 3-candle reversal patterns",
        "The pattern is gated by the trend that PRECEDES it — a bullish reversal only after a decline, a bearish one only after an advance (toggle: Require trend)",
        "Pick specific patterns to trade, or leave it open to take them all",
    ],
    context=[
        "The trend gate IS the context here — the 5-bar move into the formation must agree with the reversal's direction",
        "The pattern's own STRONG form (engulfing that covers the shadows, a star that fully retraces, a colour-flipped tweezer) is recorded but not required",
    ],
    entry_trigger=[
        "Entry: at the CLOSE of the confirmation (pattern) candle — the candle is complete, so there is no look-ahead",
        "Stop: just beyond the formation's extreme — below the lowest low (long) / above the highest high (short) of the pattern's candles",
        "R = |entry − stop|; target defaults to 2R (configurable)",
    ],
    screener_criteria=[
        BASE_SWING_TEXT,
        "Scan for whichever patterns are printing now via the candlestick screener",
        "No earnings release within the next 7 days",
    ],
    management=[
        "Target 2R by default; move the stop to breakeven once price moves +1R",
        "Optional: exit early when an OPPOSING reversal pattern prints against the position",
        "Always exit before earnings is announced",
    ],
    screener_spec=ScreenerSpec(
        market="US",
        filters=list(BASE_SWING_FILTERS),
        num=200,
    ),
    status={
        "defined": True,
        "screener": True,
        "backtest": True,
        "signals": False,
        "paper_exec": False,
    },
)

# Thirty Turn — Mentor Academy's playbook, measured from his 42 disclosed
# trades (Insight → Mentor), not transcribed from a document. His names are
# smaller and faster than the base swing screen allows (ATOM at $5, ONDS $9,
# PLSE $25), so it carries its own liquidity floor.
THIRTY_TURN_FILTERS = [
    ScreenerFilter(family="simple", field="CUR_PRICE", min=3),
    ScreenerFilter(family="simple", field="MARKET_VAL", min=300_000_000),
    ScreenerFilter(family="simple", field="TURNOVER", min=10_000_000 * 20, days=20),
    # The trend stack (moomoo's EMA60 / EMA120 stand in for EMA50 / EMA150 —
    # the detector re-checks the true values from cached bars).
    ScreenerFilter(family="indicator", field1="EMA20", field2="EMA60", relation="MORE", ktype="K_DAY"),
    ScreenerFilter(family="indicator", field1="EMA60", field2="EMA120", relation="MORE", ktype="K_DAY"),
    # A pullback, not a breakout or a broken stock.
    ScreenerFilter(family="simple", field="CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO", min=-50, max=-5),
]

THIRTY_TURN = StrategyDef(
    id="thirty_turn",
    name="Thirty Turn (Mentor's EMA30 Playbook)",
    style="Swing trading",
    direction="LONG",
    summary=(
        "Mentor Academy's playbook, measured from his 42 disclosed trades: a "
        "stock in a clean EMA20 > EMA50 > EMA150 uptrend pulls back to test its "
        "EMA30, and you buy the first day it turns back up — the close above the "
        "prior day's high. That Turn-Up Day was the one rule that separated his "
        "wins (65%) from his losses (47% without it). Stop just under the "
        "pullback low (3-8% away, his stops sat ~5% under cost); breakeven at "
        "+1R, then trail 1R on closes with no fixed target — the measured best "
        "(352 trades, 40% wins, +0.33R, PF 1.65). Volatile names only (ATR ≥ "
        "4%) — the other rule that mattered."
    ),
    timeframes=[
        "Daily bars — his timeframe (holds of days to a few weeks)",
        "Weekly bars — the same shape on a slower clock (test it; not his)",
    ],
    formation=[
        "Uptrend stack at the prior close: EMA20 above EMA50 above EMA150 (39 of his 42 entries)",
        "Pullback to EMA30: a low within 1% of (or under) EMA30 in the last 6 bars (41 of 42)",
        "Still in the trend: 5-50% under the 52-week high — a pullback, not a breakout or a broken stock (40 of 42)",
        "TURN-UP DAY: the bar closes above the prior bar's high and back above EMA30 — the first such close since the test",
    ],
    context=[
        "Volatile name: ATR(14) at least 4% of price — 62% of his trades won with it vs 46% without; in the backtest +0.33R vs +0.25R (the 'valid' gate)",
        "Recorded, not required (none separated his outcomes): close 0-6% above EMA20, up 10%+ over 60 bars, a quiet-volume signal day",
        "Hot themes (AI chips, nuclear, space, quantum) dominate his list — an operator check, not scored",
    ],
    entry_trigger=[
        "Entry: at the CLOSE of the Turn-Up Day (he buys intraday on the turn; the close is the no-look-ahead fill)",
        "Stop loss: just under the pullback low (the lowest low of the 6 bars), kept 3-8% under the entry",
        "R = entry − stop; his average loss was −5.0%, his average win +17%",
    ],
    screener_criteria=[
        "Liquidity floor for his kind of name: price ≥ $3, market cap ≥ $300M, ≥ $10M traded a day",
        "Uptrend stack (EMA20 > EMA60 > EMA120 on moomoo's screen; the detector re-checks EMA20 > 50 > 150)",
        "5-50% under the 52-week high",
    ],
    management=[
        "Measured best (2026-10-14, 352 trades on 93 names, 40% wins): NO fixed target — breakeven at +1R, then trail 1R on CLOSES (+0.33R a trade, PF 1.65)",
        "His way — sell half at 2R (≈ +10%, his median win +11%), trail the rest on his 'defence line' (防線) — measured +0.21R; a close under EMA30 (守不住EMA30) +0.24R",
        "Cut a laggard to fund a stronger setup (汰弱留強) — discretionary, not modelled",
        "Exit before earnings unless you accept the gap (see the earnings gap-risk table)",
    ],
    screener_spec=ScreenerSpec(market="US", filters=list(THIRTY_TURN_FILTERS), num=200),
    status={
        "defined": True,
        "screener": True,
        "backtest": True,
        "signals": True,
        "paper_exec": False,
    },
)

STRATEGIES: list[StrategyDef] = [
    BULLISH_FORCE_STRIKE,
    BOUNCE,
    BOUNCE_BASIC,
    BOUNCE_AGGRESSIVE,
    BREAKOUT_FROM_BASE,
    THIRTY_TURN,
    CANDLE_REVERSAL,
]
