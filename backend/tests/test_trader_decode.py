"""Blurred-pick decoder: candidates are scored on his pattern, the leader becomes
a Suggested Setup only when it's clear, and a reveal records the decoder's rank."""
import json

from app.db.models import TraderPending
from app.services import trader_decode as D


def _row(code, price, e20, e30, off=-15.0, amp=14.0, chg=1.0):
    return {"code": code, "name": code, "values": {"cur_price": price, "ema20": e20, "ema30": e30,
            "cur_price_to_highest52_weeks_ratio": off, "amplitude": amp, "change_rate": chg}}


def _pick():
    return TraderPending(trader="mentor", story_date="2026-10-09", cost=40.0, qty=1500, last_price=41.0, status="open")


def test_score_rewards_his_pattern():
    p = _pick()
    good = D.score(_row("US.GOOD", 41.0, 40.0, 39.5), p, True, 0)
    sleepy = D.score(_row("US.DULL", 43.0, 38.0, 37.0, off=-2.0, amp=3.0, chg=-1.0), p, None, 0)
    assert good["score"] == 100 and good["met"] == 7
    assert sleepy["score"] < 30 and sleepy["checks"]["traded_cost"]["ok"] is None


def test_never_at_his_cost_is_all_but_ruled_out():
    p = _pick()
    s = D.score(_row("US.X", 41.0, 40.0, 39.5), p, False, 0)
    assert s["score"] <= 45 and s["checks"]["traded_cost"]["ok"] is False


def test_decode_suggests_only_a_clear_leader():
    class Client:
        def __init__(self, rows):
            self.rows = rows

        def stock_filter(self, spec):
            assert spec["filters"][0]["min"] == 38.0 and spec["filters"][0]["max"] == 43.05
            return {"rows": self.rows}

    class S:  # no cached bars anywhere
        pass

    D_read = D.read_cached
    D.read_cached = lambda *a, **k: []
    try:
        p = _pick()
        out = D.decode(Client([_row("US.A", 41.0, 40.0, 39.5), _row("US.B", 42.5, 38.0, 41.0, amp=8, chg=-1),
                               _row("PSPSY", 41.0, 40, 39.5)]), S(), p)
        assert [c["code"] for c in out["candidates"]] == ["US.A", "US.B"]  # the OTC ADR is dropped
        assert out["suggestion"]["code"] == "US.A" and out["suggestion"]["stop"] == 38.0
        tie = D.decode(Client([_row("US.A", 41.0, 40.0, 39.5), _row("US.C", 41.0, 40.0, 39.5)]), S(), p)
        assert tie["suggestion"] is None  # no clear leader
    finally:
        D.read_cached = D_read


def test_reveal_records_the_decoders_rank():
    p = _pick()
    p.result_json = json.dumps({"candidates": [{"code": "US.A"}, {"code": "US.NNE"}]})
    D.reveal(p, "nne")
    assert (p.status, p.revealed_code, p.revealed_rank) == ("revealed", "US.NNE", 2)


def test_screenshots_are_served_urls():
    p = _pick()
    p.id, p.images_json = 7, json.dumps(["0.png", "1.jpg"])
    assert D.to_out(p)["images"] == ["/api/trader_media/7/0.png", "/api/trader_media/7/1.jpg"]
