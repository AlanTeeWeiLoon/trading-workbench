"""Diversification tool: correlation of aligned daily returns."""
from app.services import correlation_tool as C


def _closes(vals):
    return [(f"2026-01-{i + 1:02d}" if i < 31 else f"2026-02-{i - 30:02d}", v) for i, v in enumerate(vals)]


def test_correlation_twins_and_opposites(monkeypatch):
    import math
    from datetime import date

    base = [100 * (1 + 0.01 * math.sin(i)) for i in range(55)]
    twin = [2 * v for v in base]  # same daily returns
    opp = [100 * (1 - 0.01 * math.sin(i)) for i in range(55)]
    data = {"US.A": _closes(base), "US.B": _closes(twin), "US.C": _closes(opp)}
    monkeypatch.setattr(C, "_closes", lambda s, code, start="": data[code])
    out = C.correlation(None, ["US.A", "US.B", "US.C"], days=365, today=date(2026, 3, 1))
    i = {c: k for k, c in enumerate(out["codes"])}
    assert out["corr"][i["US.A"]][i["US.B"]] > 0.999
    assert out["corr"][i["US.A"]][i["US.C"]] < -0.99
    assert out["vol"]["US.A"] > 0


def test_correlation_needs_shared_history(monkeypatch):
    from datetime import date

    monkeypatch.setattr(C, "_closes", lambda s, code, start="": _closes([100, 101, 102]))
    out = C.correlation(None, ["US.A", "US.B"], today=date(2026, 3, 1))
    assert out["corr"] == [] and set(out["missing"]) == {"US.A", "US.B"}
