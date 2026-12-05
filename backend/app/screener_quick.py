"""Quick Screens — one-click screener presets, in the spirit of Finviz's
signal list, TradingView's popular screens and Yahoo's predefined screeners,
built only from conditions moomoo's server-side screener can evaluate
(StockField / pattern filters), so each runs as a single whole-market query.

Units (checked against live moomoo, 2026-10-14): change / ROE / margins /
growth are percents (12.5 = 12.5%); CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO is the
% under the 52-week high, negative (-6.1 = 6.1% below it).

Every screen carries a liquidity floor so the list is tradeable, a sort so the
best candidates come first, and a one-line "how to use" for the card."""
from __future__ import annotations

# Liquidity floors shared by most screens.
_PRICE5 = {"family": "simple", "field": "CUR_PRICE", "min": 5}
_CAP1B = {"family": "simple", "field": "MARKET_VAL", "min": 1e9}
_CAP2B = {"family": "simple", "field": "MARKET_VAL", "min": 2e9}
_CAP10B = {"family": "simple", "field": "MARKET_VAL", "min": 1e10}


def _fin(field: str, mn: float | None = None, mx: float | None = None, quarter: str = "ANNUAL") -> dict:
    return {"family": "financial", "field": field, "min": mn, "max": mx, "quarter": quarter}


def _ind(f1: str, rel: str, f2: str = "VALUE", value: float | None = None, ktype: str = "K_DAY") -> dict:
    return {"family": "indicator", "field1": f1, "relation": rel, "field2": f2, "value": value, "ktype": ktype}


def _extra(field: str, mn: float | None = None, mx: float | None = None) -> dict:
    """Applied after the moomoo scan (services/screener_plus.py): DIV_YIELD,
    DIV_GROWTH (TTM dividend vs last fiscal year, %), FAIR_DISCOUNT (% vs
    ValueSource fair value, negative = below it)."""
    return {"family": "extra", "field": field, "min": mn, "max": mx}


def _pat(field: str, ktype: str = "K_DAY") -> dict:
    return {"family": "pattern", "field": field, "ktype": ktype}


CATEGORIES = [
    {"id": "momentum", "label": "Momentum", "blurb": "What's moving today"},
    {"id": "trend", "label": "Trend & Patterns", "blurb": "Chart signals moomoo detects"},
    {"id": "pullback", "label": "Pullbacks", "blurb": "Strong stocks taking a breather"},
    {"id": "quality", "label": "Value & Quality", "blurb": "Fundamentals first"},
    {"id": "growth", "label": "Growth", "blurb": "Fast-growing businesses"},
    {"id": "dividend", "label": "Dividends", "blurb": "Income payers"},
]

QUICK_SCREENS: list[dict] = [
    # ── momentum ──
    {
        "id": "top_gainers", "category": "momentum", "art": "up", "name": "Top Gainers Today",
        "blurb": "Up 4%+ today on a $2B+ company.",
        "how": "Check the news for why. Gap-ups on big volume often keep running; on thin volume they fade.",
        "filters": [{"family": "simple", "field": "CHANGE_RATE", "min": 4, "days": 1}, _CAP2B, _PRICE5],
        "sort_field": "CHANGE_RATE", "sort_dir": "DESC",
    },
    {
        "id": "top_losers", "category": "momentum", "art": "down", "name": "Top Losers Today",
        "blurb": "Down 4%+ today on a $2B+ company.",
        "how": "Look for an overreaction on a quality name — wait for it to stop falling before buying.",
        "filters": [{"family": "simple", "field": "CHANGE_RATE", "max": -4, "days": 1}, _CAP2B, _PRICE5],
        "sort_field": "CHANGE_RATE", "sort_dir": "ASC",
    },
    {
        "id": "unusual_volume", "category": "momentum", "art": "volume", "name": "Unusual Volume",
        "blurb": "Trading 2.5x+ its normal volume.",
        "how": "Big money is moving. Up on huge volume = accumulation; down on huge volume = distribution.",
        "filters": [{"family": "simple", "field": "VOLUME_RATIO", "min": 2.5}, _CAP1B, _PRICE5],
        "sort_field": "VOLUME_RATIO", "sort_dir": "DESC",
    },
    {
        "id": "near_highs", "category": "momentum", "art": "high", "name": "At 52-Week Highs",
        "blurb": "Within 2% of the 52-week high.",
        "how": "Leaders make new highs. Buy the first orderly pullback, not the extended day.",
        "filters": [{"family": "simple", "field": "CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO", "min": -2}, _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "ytd_leaders", "category": "momentum", "art": "rocket", "name": "Year-to-Date Leaders",
        "blurb": "Up 40%+ this year, $5B+ companies.",
        "how": "The market's strongest themes. Watch them for a pullback to the 20 / 50 EMA.",
        "filters": [{"family": "simple", "field": "CHANGE_RATE_BEGIN_YEAR", "min": 40},
                    {"family": "simple", "field": "MARKET_VAL", "min": 5e9}, _PRICE5],
        "sort_field": "CHANGE_RATE_BEGIN_YEAR", "sort_dir": "DESC",
    },
    # ── trend & patterns ──
    {
        "id": "ma_bull_stack", "category": "trend", "art": "align", "name": "Bullish MA Stack",
        "blurb": "Moving averages lined up short over long — a clean uptrend.",
        "how": "The trend Bounce and Thirty Turn trade in. Open the chart and wait for a pullback.",
        "filters": [_pat("MA_ALIGNMENT_LONG"), _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "golden_cross", "category": "trend", "art": "cross", "name": "Golden Cross",
        "blurb": "The 60-day MA just crossed above the 250-day MA.",
        "how": "A long-term trend change. Stronger when price holds above both lines afterwards.",
        "filters": [_ind("MA60", "CROSS_UP", "MA250"), _CAP1B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "macd_cross", "category": "trend", "art": "macd", "name": "MACD Bullish Cross",
        "blurb": "MACD crossed up from a low — momentum turning up.",
        "how": "Best when it lines up with support or a rising 50-day average.",
        "filters": [_pat("MACD_GOLD_CROSS_LOW"), _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "boll_breakout", "category": "trend", "art": "boll", "name": "Bollinger Breakout",
        "blurb": "Closed above the upper Bollinger Band.",
        "how": "A volatility expansion. Strong trends ride the upper band; a weak close back inside is a warning.",
        "filters": [_pat("BOLL_BREAK_UPPER"), _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "bullish_divergence", "category": "trend", "art": "diverge", "name": "Bullish Divergence",
        "blurb": "Price made a lower low but MACD didn't — selling is drying up.",
        "how": "An early reversal hint. Wait for a bullish candle or a break of the last swing high.",
        "filters": [_pat("MACD_BOTTOM_DIVERGENCE"), _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    # ── pullbacks ──
    {
        "id": "uptrend_pullback", "category": "pullback", "art": "pullback", "name": "Pullback in an Uptrend",
        "blurb": "EMA20 over EMA60, but RSI cooled under 45.",
        "how": "A strong stock on sale. Chart it with Signals → Thirty Turn / Bounce for an entry.",
        "filters": [_ind("EMA20", "MORE", "EMA60"), _ind("RSI", "LESS", value=45), _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "oversold", "category": "pullback", "art": "oversold", "name": "Oversold (RSI < 30)",
        "blurb": "Daily RSI under 30 on a $2B+ company.",
        "how": "Stretched to the downside. A bounce is likely; a trend change needs more proof.",
        "filters": [_ind("RSI", "LESS", value=30), _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "overbought", "category": "pullback", "art": "overbought", "name": "Overbought (RSI > 75)",
        "blurb": "Daily RSI over 75 — stretched to the upside.",
        "how": "Don't chase. Trim winners or wait for the cool-down to buy.",
        "filters": [_ind("RSI", "MORE", value=75), _CAP2B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "fallen_angels", "category": "pullback", "art": "fallen", "name": "Fallen Angels",
        "blurb": "Profitable $10B+ companies 30%+ under their 52-week high.",
        "how": "Quality marked down. Check why it fell — buy only once the chart stops making lower lows.",
        "filters": [{"family": "simple", "field": "CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO", "max": -30},
                    _fin("RETURN_ON_EQUITY_RATE", 12), _CAP10B],
        "sort_field": "CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO", "sort_dir": "ASC",
    },
    # ── value & quality ──
    {
        "id": "quality_compounders", "category": "quality", "art": "castle", "name": "Quality Compounders",
        "blurb": "ROE 15%+, net margin 15%+, revenue growing, low debt.",
        "how": "Durable businesses. Compare the price with Fair Value before buying.",
        "filters": [_fin("RETURN_ON_EQUITY_RATE", 15), _fin("NET_PROFIT_RATE", 15),
                    _fin("SUM_OF_BUSINESS_GROWTH", 8), _fin("DEBT_ASSET_RATE", None, 50), _CAP10B],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "undervalued_growth", "category": "quality", "art": "tag", "name": "Undervalued Growth",
        "blurb": "P/E under 20 with EPS growing 15%+.",
        "how": "Growth at a fair price. Make sure the growth isn't a one-off.",
        "filters": [{"family": "simple", "field": "PE_TTM", "min": 0, "max": 20},
                    _fin("EPS_GROWTH_RATE", 15), _fin("SUM_OF_BUSINESS_GROWTH", 5), _CAP2B],
        "sort_field": "PE_TTM", "sort_dir": "ASC",
    },
    {
        "id": "cash_machines", "category": "quality", "art": "coins", "name": "Cash Machines",
        "blurb": "Operating margin 25%+, ROIC 15%+, a healthy balance sheet.",
        "how": "Businesses that print cash. Usually expensive — buy on market-wide dips.",
        "filters": [_fin("OPERATING_MARGIN_TTM", 25), _fin("ROIC", 15), _fin("CURRENT_RATIO", 1.2), _CAP10B],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "low_pe_large", "category": "quality", "art": "shield", "name": "Cheap Large Caps",
        "blurb": "$20B+ companies on a P/E under 15, still profitable.",
        "how": "Value candidates. Low P/E can mean trouble — check the trend and the story.",
        "filters": [{"family": "simple", "field": "PE_TTM", "min": 0, "max": 15},
                    _fin("NET_PROFIT_RATE", 5), {"family": "simple", "field": "MARKET_VAL", "min": 2e10}],
        "sort_field": "PE_TTM", "sort_dir": "ASC",
    },
    {
        "id": "under_fair_value", "category": "quality", "art": "tag", "name": "Under Fair Value",
        "universe": "fair_value",
        "blurb": "S&P 500 stocks 15%+ below ValueSource fair value, at today's price.",
        "how": "A value shortlist, not a buy signal — wait for the chart to turn up (Check Setups) before buying.",
        "filters": [_extra("FAIR_DISCOUNT", None, -15)],
        "sort_field": "FAIR_DISCOUNT", "sort_dir": "ASC",
    },
    # ── growth ──
    {
        "id": "high_growers", "category": "growth", "art": "rocket", "name": "Hyper Growth",
        "blurb": "Revenue growing 40%+ a year, $1B+ companies.",
        "how": "Fast and volatile. Size small and use a stop — these move 5%+ a day.",
        "filters": [_fin("SUM_OF_BUSINESS_GROWTH", 40), _CAP1B, _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "profitable_growth", "category": "growth", "art": "growth", "name": "Profitable Growth",
        "blurb": "Revenue 20%+ and EPS 20%+ growth, with a 10%+ net margin.",
        "how": "Growth that already makes money — the sweet spot for swing and position trades.",
        "filters": [_fin("SUM_OF_BUSINESS_GROWTH", 20), _fin("EPS_GROWTH_RATE", 20),
                    _fin("NET_PROFIT_RATE", 10), _CAP2B],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    {
        "id": "small_cap_growth", "category": "growth", "art": "seed", "name": "Small-Cap Growth",
        "blurb": "$300M–$2B companies growing revenue 25%+ and profitable.",
        "how": "Tomorrow's mid caps. Thin trading — use limit orders.",
        "filters": [{"family": "simple", "field": "MARKET_VAL", "min": 3e8, "max": 2e9},
                    _fin("SUM_OF_BUSINESS_GROWTH", 25), _fin("NET_PROFIT_RATE", 5), _PRICE5],
        "sort_field": "MARKET_VAL", "sort_dir": "DESC",
    },
    # ── dividends (yield comes from a market snapshot after the scan) ──
    {
        "id": "high_yield", "category": "dividend", "art": "coins", "name": "High Dividend Yield",
        "blurb": "4%+ yield on a profitable $10B+ company (P/E under 25).",
        "how": "Income first. A very high yield can mean the market expects a cut — check the payout trend.",
        "filters": [_extra("DIV_YIELD", 4), {"family": "simple", "field": "PE_TTM", "min": 0, "max": 25}, _CAP10B, _PRICE5],
        "sort_field": "DIV_YIELD", "sort_dir": "DESC",
    },
    {
        "id": "dividend_quality", "category": "dividend", "art": "castle", "name": "Quality Dividend Payers",
        "blurb": "2.5%+ yield with a 15%+ ROE, $10B+ companies.",
        "how": "Durable income — high returns on equity fund the dividend without strain. Buy on pullbacks.",
        "filters": [_extra("DIV_YIELD", 2.5), _fin("RETURN_ON_EQUITY_RATE", 15), _CAP10B],
        "sort_field": "DIV_YIELD", "sort_dir": "DESC",
    },
    {
        "id": "dividend_raisers", "category": "dividend", "art": "growth", "name": "Dividend Raisers",
        "blurb": "Paying 5%+ more over the last 12 months than last fiscal year.",
        "how": "A rising dividend is management's confidence vote. Pair it with an uptrend for the best odds.",
        "filters": [_extra("DIV_YIELD", 1.5), _extra("DIV_GROWTH", 5), _CAP10B],
        "sort_field": "DIV_GROWTH", "sort_dir": "DESC",
    },
    {
        "id": "dividend_value", "category": "dividend", "art": "shield", "name": "Dividend Value",
        "blurb": "3%+ yield on a P/E under 15, $2B+ companies.",
        "how": "Cheap and paying you to wait. Make sure earnings aren't falling — that's how value traps look.",
        "filters": [_extra("DIV_YIELD", 3), {"family": "simple", "field": "PE_TTM", "min": 0, "max": 15}, _CAP2B, _PRICE5],
        "sort_field": "DIV_YIELD", "sort_dir": "DESC",
    },
]
