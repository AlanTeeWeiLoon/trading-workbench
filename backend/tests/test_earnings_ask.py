"""Earnings questions: phase chips, routing, one-off evidence, checked answers."""
from datetime import date

import pytest

from app.services import ask_service as ask
from app.services import earnings_ask as EA


def _tr(last=None, nxt=None):
    return {"reports": [{"date": last}] if last else [], "next": {"date": nxt} if nxt else None, "stats": {}}


def test_phase_windows():
    today = date(2026, 11, 5)
    assert EA.phase(_tr(last="2026-10-28"), today)["phase"] == "reported"
    assert EA.phase(_tr(last="2026-08-26", nxt="2026-11-17"), today)["phase"] == "upcoming"
    assert EA.phase(_tr(last="2026-08-26", nxt="2027-01-28"), today)["phase"] is None
    p = EA.phase(_tr(last="2026-11-03"), today)
    assert p["days_since"] == 2


def test_mode_for_routes_chips_and_typed_earnings_questions(monkeypatch):
    monkeypatch.setattr(EA, "_track", lambda *a, **k: _tr(last=date.today().isoformat()))
    assert EA.mode_for(None, "US.X", EA.Q_WHY) == "reported"
    assert EA.mode_for(None, "US.X", EA.Q_WATCH) == "upcoming"
    assert EA.mode_for(None, "US.X", "Was the EPS beat a one-off?") == "reported"
    assert EA.mode_for(None, "US.X", "Is the setup worth watching?") is None  # Core Assessment
    monkeypatch.setattr(EA, "_track", lambda *a, **k: _tr())
    assert EA.mode_for(None, "US.X", "what to expect from the next earnings") == "upcoming"


def _rep(period, **items):
    return {"period_text": period, "item_list": [{"display_name": k, "data": v[0], "yoy": v[1]} for k, v in items.items()]}


class _Client:
    """GOOGL 2026Q3's real lines (moomoo), plus a year-ago quarter."""

    def financials(self, code, st, ft, num=12):
        cur = _rep(
            "2026/Q3",
            **{"Total Revenue as Reported": (127_577e6, 24.65), "Operating Profit": (40_576e6, 29.93),
               "Other Income (Expense)": (-9_022e6, -176.3), "Gain on Sale of Security": (-9_025e6, -184.2),
               "Earnings from Equity Interest": (-143e6, -376.7), "Pretax Profit": (32_355e6, -26.4),
               "Tax": (5_887e6, -34.6), "Net Profit": (26_468e6, -24.33),
               "Net Income to Common Stockholders": (26_170e6, -25.2), "Diluted EPS": (2.12, -26.13)},
        )
        filler = [_rep(f"2026/Q{i}", **{"Total Revenue as Reported": (110e9, 10), "Operating Profit": (35e9, 10)}) for i in (2, 1)]
        ago = _rep("2025/Q3", **{"Pretax Profit": (44e9, 0), "Tax": (9e9, 0), "Gain on Sale of Security": (10.7e9, 0)})
        return {"report_list": [cur, *filler, _rep("2025/Q4"), ago]}


def test_quality_facts_find_the_one_off_line():
    F = ask.Facts()
    EA.quality_facts(_Client(), "US.GOOGL", F)
    it = F.items
    assert it["op_vs_net"]["value"] == "+29.9% vs -24.3%"
    gain = it["line_gain_on_sale_of_security"]["value"]
    assert gain.startswith("-$9.03B") and "27.9% of pretax profit" in gain and "year ago $10.70B" in gain
    assert "line_earnings_from_equity_interest" not in it  # 0.4% of pretax: noise, left out
    assert it["tax_rate"]["value"] == "18.2% (year ago 20.5%)"
    # -9.022B after an 18.2% tax over 12.34B shares ~ -0.60 a share
    assert it["nonop_eps"]["value"] == "-0.60 per share"


def test_check_keeps_only_backed_numbers_and_known_topics():
    facts = {"eps": {"label": "EPS", "value": "2.12 vs 3.0078 (-29.5% surprise)", "tile": True},
             "eps_surprise": {"label": "EPS surprise", "value": "-29.5%", "tile": True},
             "op_vs_net": {"label": "Op vs net", "value": "+29.9% vs -24.3%", "tile": True}}
    raw = {
        "headline": "Miss on paper, driven by an investment loss",
        "tone": "mixed", "verdict": "One-Off",
        "answer": "Operating profit grew 29.9% [op_vs_net]. Margins hit 45% in a decade.",
        "sections": [{"topic": "Quality", "text": "EPS 2.12 missed [eps]."}, {"topic": "Bogus", "text": "x"}],
        "tiles": [{"fact": "eps", "caption": "vs consensus"}], "confidence": "High",
    }
    out, removed = EA.check(raw, facts, EA.Q_WHY, [], "reported")
    assert out["kind"] == "earnings" and out["verdict"] == "One-Off"
    assert "45%" not in out["answer"] and removed == 1
    assert [s["topic"] for s in out["sections"]] == ["Quality"]
    # the long EPS sentence can't be a tile: the fallbacks fill in short ones
    assert [t["fact"] for t in out["tiles"]] == ["eps_surprise", "op_vs_net"]


@pytest.mark.parametrize("verdict", ["n/a", "nonsense"])
def test_no_verdict_unless_asked(verdict):
    out, _ = EA.check({"verdict": verdict, "tone": "bullish"}, {}, EA.Q_SUMMARY, [], "reported")
    assert out["verdict"] is None and out["tone"] == "bullish"
