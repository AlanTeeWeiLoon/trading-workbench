"""Fair Value quality read from captured ValueSource details."""
from app.services.valuesource_details import quality_from


def _d(pred, prof, growth, fin, moat, f=None, z=None):
    ranks = [{"name": n, "value": v} for n, v in (
        ("PREDICTABILITY_RANK", pred), ("PROFITABILITY_RANK", prof), ("GROWTH_RANK", growth),
        ("FINANCIAL_STRENGTH_RANK", fin), ("MOAT_RANK", moat), ("VALUATION_RANK", "UNDERVALUED"))]
    metrics = {"Piotroski F-Score": {"v": f, "pct": False}, "Altman's Z Score": {"v": z, "pct": False}}
    return {"ranks": ranks, "metrics": metrics}


def test_three_high_ranks_and_a_moat_is_high_quality():
    q = quality_from(_d("HIGH", "HIGH", "MEDIUM", "HIGH", "WIDE", f=6.0, z=6.4))
    assert (q["high_count"], q["high_quality"], q["f_score"], q["z_score"]) == (3, True, 6.0, 6.4)


def test_a_low_rank_or_no_moat_is_not():
    assert not quality_from(_d("LOW", "HIGH", "HIGH", "HIGH", "NARROW"))["high_quality"]
    assert not quality_from(_d("HIGH", "HIGH", "HIGH", "HIGH", "NO_MOAT"))["high_quality"]
    assert not quality_from(_d("HIGH", "MEDIUM", "HIGH", "MEDIUM", "WIDE"))["high_quality"]


def test_missing_scores_are_none():
    q = quality_from({"ranks": [], "metrics": {"Piotroski F-Score": {"v": "n/a"}}})
    assert (q["high_count"], q["high_quality"], q["f_score"], q["z_score"]) == (0, False, None, None)


def test_compare_rows_flatten_the_metrics():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.db.database import Base
    from app.db.models import ValueSourceDetail
    from app.services.valuesource_details import compare_rows

    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine)()
    d = _d("HIGH", "HIGH", "HIGH", "HIGH", "WIDE", f=8.0, z=5.0)
    d["metrics"]["Gross Profit Margin"] = {"v": 60.0, "pct": True}
    d["metrics"]["Price to Earnings Growth Ratio (TTM)"] = {"v": "n/a", "pct": False}
    import json
    s.add(ValueSourceDetail(symbol="AAA", captured_at="2026-10-30", data_json=json.dumps(d)))
    s.commit()
    (r,) = compare_rows(s)
    assert (r["symbol"], r["high_count"], r["f_score"], r["gm"], r["peg"]) == ("AAA", 4, 8.0, 60.0, None)
