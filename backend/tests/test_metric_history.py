from datetime import date, timedelta

from app.services import metric_history as mh


def _q(end: str, eps: float, rev: float = 100.0, ni: float | None = None, fcf: float = 10.0, gm: float = 40.0) -> dict:
    return {"end": end, "eps": eps, "rev": rev, "ni": ni if ni is not None else eps * 10, "fcf": fcf, "gm": gm}


QS = [_q("2025-03-31", 1), _q("2025-06-30", 1), _q("2025-09-30", 1), _q("2025-12-31", 1), _q("2026-03-31", 2)]


def known(end: str) -> str:
    return (date.fromisoformat(end) + timedelta(days=mh.REPORT_LAG)).isoformat()


def test_pe_uses_only_quarters_public_by_that_week():
    before = (date.fromisoformat(known("2026-03-31")) - timedelta(days=1)).isoformat()
    after = known("2026-03-31")
    weekly = [(known("2025-12-31"), 40.0), (before, 40.0), (after, 50.0)]
    pts = mh.valuation(QS, weekly, "pe")
    # TTM EPS 4 until Q1-26 is public, then 1+1+1+2 = 5
    assert pts == [(known("2025-12-31"), 10.0), (before, 10.0), (after, 10.0)]


def test_pe_blank_while_ttm_earnings_are_a_loss():
    qs = [_q("2025-03-31", -1), _q("2025-06-30", -1), _q("2025-09-30", 1), _q("2025-12-31", 0.5)]
    assert mh.valuation(qs, [(known("2025-12-31"), 30.0)], "pe") == [(known("2025-12-31"), None)]


def test_ps_from_shares_implied_by_net_income_over_eps():
    # shares = ni / eps = 10; TTM revenue 400 -> 40 a share; price 80 -> P/S 2
    assert mh.valuation(QS[:4], [(known("2025-12-31"), 80.0)], "ps") == [(known("2025-12-31"), 2.0)]


def test_quarterly_revenue_growth_is_ttm_over_ttm_a_year_back():
    qs = [_q(f"20{24 + i // 4}-{3 * (i % 4) + 3:02d}-28", 1, rev=100.0 if i < 4 else 110.0) for i in range(8)]
    pts = mh.quarterly(qs, "rev_g")
    assert pts[-1] == (known(qs[-1]["end"]), 10.0)
    assert len(pts) == 1  # needs eight quarters for the first point


def test_band_is_the_own_range():
    b = mh._band([10, 20, 30, 40, 50])
    assert b["median"] == 30 and b["min"] == 10 and b["max"] == 50
    assert mh._band([1, 2]) is None


def test_weekly_points_dated_their_friday_last_wins():
    from app.services import metric_history as M

    # Mon 2026-11-09 and Thu 2026-11-12 share a week: one point, the later value
    pts = [("2026-11-09", 1.0), ("2026-11-12", 2.0), ("2026-11-16", 3.0)]
    assert M._by_week(pts) == [("2026-11-13", 2.0), ("2026-11-20", 3.0)]


def test_moomoo_history_drops_losses_and_absurd_multiples(monkeypatch):
    from app.services import market_extras, metric_history as M

    hist = [{"d": "2026-01-02", "v": -5.0}, {"d": "2026-01-09", "v": 25.0}, {"d": "2026-01-16", "v": 5000.0}]
    monkeypatch.setattr(market_extras, "saved", lambda code, kinds: {"valuation": {"data": {"by": {"PE": {"long": {"history": hist}}}}}})
    assert M.moomoo_history("US.X", "pe") == [("2026-01-02", None), ("2026-01-09", 25.0), ("2026-01-16", None)]
    monkeypatch.setattr(market_extras, "saved", lambda code, kinds: {})
    assert M.moomoo_history("US.X", "pe") is None
