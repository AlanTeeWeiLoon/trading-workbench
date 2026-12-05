"""Trade Autopsy (services/trade_autopsy.py): fills grouped into whole
positions, the entry read off the chart (setup vs chase), the exit verdict and
the alternative exits on the same entry. Pure SQLite + synthetic bars."""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import CachedOrder
from app.services import splits
from app.services import trade_autopsy as A
from app.services.bounce_service import atr_series, ema_series
from app.services.force_strike_service import Bar
from app.services.tech_signals import rsi_series


@pytest.fixture()
def session(monkeypatch):
    monkeypatch.setattr(splits, "cached", lambda code: [])
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


def _fill(s, oid, code, side, qty, price, t, typ="NORMAL", status="FILLED_ALL"):
    s.add(CachedOrder(order_id=oid, account="real", code=code, trd_side=side, order_type=typ, order_status=status,
                      qty=qty, price=price, dealt_qty=qty if status == "FILLED_ALL" else 0, dealt_avg_price=price,
                      create_time=t, updated_time=t))


def test_adds_and_trims_are_one_position_and_old_shares_are_skipped(session):
    _fill(session, "0", "US.A", "SELL", 5, 50, "2025-01-02 10:00:00")  # bought before the archive
    _fill(session, "1", "US.A", "BUY", 10, 100, "2025-02-03 10:00:00")
    _fill(session, "2", "US.A", "BUY", 10, 110, "2025-02-10 10:00:00")
    _fill(session, "3", "US.A", "SELL", 5, 120, "2025-03-01 10:00:00")
    _fill(session, "4", "US.A", "SELL", 15, 130, "2025-03-05 10:00:00", typ="TRAILING_STOP")
    _fill(session, "5", "US.A", "BUY", 3, 140, "2025-04-01 10:00:00")  # still open
    session.commit()
    pos = A.positions(session, "real")
    closed = [p for p in pos if p["status"] == "closed"]
    assert len(closed) == 1 and len([p for p in pos if p["status"] == "open"]) == 1
    p = closed[0]
    assert (p["adds"], p["trims"], p["id"]) == (1, 1, "1")
    assert p["avg_entry"] == pytest.approx(105) and p["avg_exit"] == pytest.approx(127.5)
    assert p["pnl"] == pytest.approx(20 * 22.5)
    assert p["ret_pct"] == pytest.approx((127.5 / 105 - 1) * 100)
    assert p["exit_type"] == "TRAILING_STOP"


def test_a_stop_placed_before_the_buy_filled_counts(session):
    _fill(session, "s", "US.B", "SELL", 10, 90, "2025-02-02 09:00:00", typ="STOP", status="CANCELLED_ALL")
    _fill(session, "1", "US.B", "BUY", 10, 100, "2025-02-03 10:00:00")
    _fill(session, "2", "US.B", "SELL", 10, 95, "2025-02-20 10:00:00")
    session.commit()
    (p,) = A.positions(session, "real")
    assert A._had_stop(session, "real", p) is True


def _series(closes, spread=0.01):
    return [Bar(f"2025-{1 + i // 28:02d}-{1 + i % 28:02d}", c, c * (1 + spread), c * (1 - spread), c, 1e6)
            for i, c in enumerate(closes)]


def _ind(bars):
    closes = [b.c for b in bars]
    return atr_series(bars, 14), ema_series(closes, 20), rsi_series(closes, 14)


def test_buying_after_a_vertical_run_is_a_chase_and_a_dip_in_an_uptrend_is_a_pullback():
    base = [100 + i * 0.2 for i in range(230)]
    run = base + [base[-1] * (1.06 ** k) for k in range(1, 7)]
    bars = _series(run)
    atr, ema20, rsi = _ind(bars)
    i = len(bars) - 1
    e = A._entry(bars, i, bars[i].c, atr, ema20, rsi)
    assert e["fomo"] and A._classify(e, [])[0] == "Chase"

    dip = base + [base[-1] - k * 0.6 for k in range(1, 6)]
    bars = _series(dip)
    atr, ema20, rsi = _ind(bars)
    i = len(bars) - 1
    e = A._entry(bars, i, bars[i].c, atr, ema20, rsi)
    assert not e["fomo"] and e["trend"] == "up"
    assert A._classify(e, []) == ("Pullback", "good")
    assert A._classify(e, ["bounce"]) == ("Strategy Signal", "good")


def test_alternative_exits_on_the_same_entry():
    up = [100.0] * 70 + [100 + k for k in range(1, 40)] + [138 - 2 * k for k in range(1, 30)]
    bars = _series(up, spread=0.005)
    atr, ema20, _ = _ind(bars)
    i = 70
    trail, _, done = A._sim(bars, i, bars[i].c, atr, ema20, "trail3")
    hold, held, _ = A._sim(bars, i, bars[i].c, atr, ema20, "hold20")
    fixed, _, _ = A._sim(bars, i, bars[i].c, atr, ema20, "fixed2r")
    assert done and trail > 20  # rode most of the run, out on the way down
    assert held == 20 and hold == pytest.approx((bars[i + 20].c / bars[i].c - 1) * 100)
    assert 0 < fixed < trail  # the 2R target leaves the rest of the run


def test_selling_before_a_further_run_is_sold_too_early():
    path = [100.0] * 70 + [100 + k for k in range(1, 11)] + [110 + 2 * k for k in range(1, 15)]
    bars = _series(path, spread=0.005)
    atr, _, _ = _ind(bars)
    p = {"direction": "LONG", "first_entry": bars[70].c, "avg_exit": bars[80].c, "trims": 0,
         "ret_pct": (bars[80].c / bars[70].c - 1) * 100, "fills": []}
    x = A._exit(p, bars, 70, 80, atr)
    assert x["verdict"] == "Sold Too Early"

    p_loss = {**p, "avg_exit": 80.0, "ret_pct": -20.0}
    flat = [100.0] * 70 + [100 - k for k in range(1, 21)] + [80.0] * 12
    bars = _series(flat, spread=0.005)
    atr, _, _ = _ind(bars)
    assert A._exit(p_loss, bars, 70, 90, atr)["verdict"] == "Held Loser Too Long"


def test_the_protective_stop_is_the_first_one_under_the_buy(session):
    flat = [100.0] * 80
    bars = _series(flat, spread=0.01)
    _fill(session, "1", "US.C", "BUY", 10, 100, f"{bars[70].d} 10:00:00")
    s_lock = CachedOrder(order_id="s1", account="real", code="US.C", trd_side="SELL", order_type="STOP",
                         order_status="CANCELLED_ALL", qty=10, price=0, dealt_qty=0, create_time=f"{bars[70].d} 09:00:00",
                         aux_price=104.0)  # above the buy: a profit lock, not the protective stop
    s_real = CachedOrder(order_id="s2", account="real", code="US.C", trd_side="SELL", order_type="STOP",
                         order_status="CANCELLED_ALL", qty=10, price=0, dealt_qty=0, create_time=f"{bars[70].d} 09:30:00",
                         aux_price=97.0)
    session.add_all([s_lock, s_real])
    _fill(session, "2", "US.C", "SELL", 10, 101, f"{bars[75].d} 10:00:00")
    session.commit()
    (p,) = A.positions(session, "real")
    st = A._placed_stop(session, "real", p, bars, 70, 2.0)
    assert st["price"] == 97.0 and st["locked"] is True
    assert st["dist_pct"] == pytest.approx(3.0) and st["dist_atr"] == pytest.approx(1.5)


def test_a_wider_stop_survives_the_dip_that_stopped_you_out():
    # dips 3 below the buy, then runs to 120
    path = [100.0] * 70 + [100.0, 97.0, 99, 103, 108, 112, 116, 120] + [120.0] * 25
    bars = _series(path, spread=0.002)
    p = {"first_entry": 100.0, "ret_pct": -2.0}
    out = A._stop_replay(bars, 70, 71, p, 2.0, "Stop Order")  # your stop sold on the dip
    assert out["1"]["hit"] and out["1"]["ret"] < 0  # 1 ATR = 98: hit too
    assert not out["2"]["hit"] and out["2"]["ret"] > 15  # 2 ATR = 96: kept, held on 20 more days
    assert out["2"]["r"] == pytest.approx(out["2"]["ret"] / 4.0, abs=0.01)  # 1R = 4%


def _b(d, o, h, l, c):
    return Bar(d, o, h, l, c, 1000.0)


def test_a_bracket_replay_fills_each_leg_the_way_a_real_order_would():
    bars = [_b("2026-01-01", 100, 101, 99, 100),  # fill day: ignored (its low/high may predate the fill)
            _b("2026-01-02", 100, 103, 99, 102),
            _b("2026-01-03", 102, 111, 101, 110)]
    assert A._bracket_sim(bars, 0, 100.0, 5.0, 2.0) == (2.0, "target")  # 110 reached
    # a gap through the stop fills at the open, not the stop
    gap = bars[:1] + [_b("2026-01-02", 90, 92, 89, 91)]
    assert A._bracket_sim(gap, 0, 100.0, 5.0, 2.0) == (-2.0, "stop")
    # both legs in one bar -> the stop (a daily bar can't tell the order)
    both = bars[:1] + [_b("2026-01-02", 100, 112, 94, 100)]
    assert A._bracket_sim(both, 0, 100.0, 5.0, 2.0) == (-1.0, "stop")
    # neither leg within the cap -> out at that close
    assert A._bracket_sim(bars[:2], 0, 100.0, 5.0, 2.0, hold=1) == (0.4, "time")


def _bt(i, yours, wide):
    return {"entry_time": f"2026-01-{i + 1:02d}", "bracket": {
        "risk": 50.0, "t_r": 2.0, "real": "stop" if yours < 0 else "target", "yours": {"r": yours, "how": "stop" if yours < 0 else "target"},
        **{k: {"r": wide, "how": "x"} for k in ("1.5", "1.5p", "2", "2p", "2.5", "2.5p", "3p")},
        "3": {"r": 2.0 if i < 3 else yours, "how": "target"}}}


def test_a_wider_stop_is_only_suggested_when_its_edge_is_not_a_few_trades():
    # 3 ATR wins big on just 3 trades and matches yours elsewhere: not proven
    ts = [_bt(i, -1.0, -1.0) for i in range(20)]
    st = A._bracket_study(ts)
    assert st["best"] == "3" and st["pick"] is None
    row = next(r for r in st["rows"] if r["key"] == "3")
    assert row["edge"] > 0 and row["edge_wo_top3"] == 0 and not row["proven"]
    assert st["validated"] == st["validated_of"] == 20
    # a steady edge on every trade is
    ts = [_bt(i, -1.0, -0.5) for i in range(20)]
    assert A._bracket_study(ts)["pick"] in ("1.5", "1.5p", "2", "2p", "2.5", "2.5p", "3p")


def test_only_working_stop_sells_for_the_stock_count_as_live_protection():
    live = [
        {"code": "US.X", "trd_side": "SELL", "order_type": "STOP", "order_status": "SUBMITTED", "aux_price": 90, "qty": 10},
        {"code": "US.X", "trd_side": "SELL", "order_type": "STOP", "order_status": "CANCELLED_ALL", "aux_price": 95},
        {"code": "US.X", "trd_side": "SELL", "order_type": "NORMAL", "order_status": "SUBMITTED", "price": 120},
        {"code": "US.Y", "trd_side": "SELL", "order_type": "STOP", "order_status": "SUBMITTED", "aux_price": 50},
        {"code": "US.X", "trd_side": "SELL", "order_type": "TRAILING_STOP", "order_status": "SUBMITTED",
         "trail_type": "RATIO", "trail_value": 5},
    ]
    st = A._live_stops(live, "US.X", 100.0)
    assert [(s["kind"], s["price"]) for s in st] == [("trailing", 95.0), ("fixed", 90.0)]
    assert st[0]["approx"] and st[0]["trail"] == "5%"
