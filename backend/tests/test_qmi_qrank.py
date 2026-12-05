"""QMI: ValueSource's captured QRANK ranks as checks in the Great Business steps."""
from app.services import qmi_service as V

RANKS = [
    {"name": "PREDICTABILITY_RANK", "value": "HIGH", "details": [{"name": "CFO_RANK", "value": "MEDIUM"}]},
    {"name": "PROFITABILITY_RANK", "value": "MEDIUM", "details": []},
    {"name": "GROWTH_RANK", "value": "LOW", "details": []},
    {"name": "FINANCIAL_STRENGTH_RANK", "value": "LOW", "details": []},
    {"name": "MOAT_RANK", "value": "WIDE", "details": []},
]


def test_rank_statuses():
    assert V.qrank_check(1, RANKS)["status"] == V.PASS
    assert "cash flow Medium" in V.qrank_check(1, RANKS)["value"]
    assert V.qrank_check(4, RANKS)["status"] == V.MANUAL  # medium: your call, doesn't block
    assert V.qrank_check(2, RANKS)["status"] == V.MANUAL  # low growth is still growth
    assert V.qrank_check(5, RANKS)["status"] == V.FAIL
    assert V.qrank_check(3, RANKS) is None and V.qrank_check(1, None) is None


def test_evaluate_adds_the_checks_and_uses_the_captured_moat():
    res = V.evaluate("US.X", [], "normal", oracle_moat="NO_MOAT", qrank=RANKS)
    steps = {s["n"]: s for s in res["steps"]}
    assert any(c["label"] == "Financial Strength rank (ValueSource)" for c in steps[5]["checks"])
    assert steps[5]["status"] == V.FAIL
    assert steps[3]["checks"][0]["value"] == "Wide Moat"  # captured rank beats the export's
    assert res["qrank"] is True
    assert V.evaluate("US.X", [], "normal")["qrank"] is False
