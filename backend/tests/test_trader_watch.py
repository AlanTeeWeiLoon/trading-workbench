"""Exit watch: a holdings story shows he sold, trimmed or dropped a trade."""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import TraderTrade
from app.services import trader_watch as W


@pytest.fixture()
def s():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine, expire_on_commit=False)() as session:
        session.add(TraderTrade(trader="mentor", code="US.NOW", entry_date="2026-10-08", entry_price=138.94,
                                qty=700, status="open", created_at="x"))
        session.commit()
        yield session


def _row(ticker, qty, cost, blurred=False):
    return {"ticker": ticker, "blurred": blurred, "qty": qty, "cost": cost, "price": cost, "pnl_pct": 0}


def _filler(n):
    return [_row(f"T{i}", 100, 10.0 + i) for i in range(n)]


def _trade(s):
    return s.query(TraderTrade).one()


def test_caption_naming_the_ticker_with_a_sell_word_marks_it_sold(s):
    W.apply_story(s, "mentor", {"rows": _filler(6), "caption": "NOW hit my trailing stop, sold all."}, ["2026-10-20"])
    t = _trade(s)
    assert t.watch_state == "sold" and "trailing stop" in t.watch_note


def test_fewer_shares_is_a_trim(s):
    W.apply_story(s, "mentor", {"rows": [_row("NOW", 350, 138.94)] + _filler(5)}, ["2026-10-20"])
    t = _trade(s)
    assert t.watch_state == "trimmed" and "700 → 350" in t.watch_note


def test_missing_from_two_full_stories_is_possibly_sold_and_a_short_one_proves_nothing(s):
    W.apply_story(s, "mentor", {"rows": _filler(3)}, ["2026-10-19"])  # short screenshot: ignored
    W.apply_story(s, "mentor", {"rows": _filler(6)}, ["2026-10-20"])
    assert _trade(s).watch_state is None
    W.apply_story(s, "mentor", {"rows": _filler(6)}, ["2026-10-21"])
    assert _trade(s).watch_state == "maybe_sold"
    # seen again with the full size: cleared
    W.apply_story(s, "mentor", {"rows": [_row("NOW", 700, 138.94)] + _filler(5)}, ["2026-10-22"])
    assert _trade(s).watch_state is None and _trade(s).missing == 0


def test_a_blurred_row_at_his_cost_still_counts_as_holding(s):
    W.apply_story(s, "mentor", {"rows": _filler(6)}, ["2026-10-20"])
    W.apply_story(s, "mentor", {"rows": [_row(None, 700, 138.94, blurred=True)] + _filler(5)}, ["2026-10-21"])
    assert _trade(s).watch_state is None and _trade(s).last_seen == "2026-10-21"


def test_caption_sale_across_lines_with_take_profit_words():
    # 2026-10-18: the ticker and the sale sat on different lines, in words
    # (觸發止盈 / 出清) the old line rule didn't know - NOWL stayed "open"
    from app.services.trader_watch import _caption_sells

    cap = "槓桿etf #nowl 觸及阻力$9\n率先觸發止盈單 成功出清獲利$7,475\n正股 #now 再度高位回調 但風險仍可控"
    assert "出清" in _caption_sells(cap, "NOWL")
    assert _caption_sells(cap, "NOW") is None  # still held


# ---- a caption sale with its result closes the trade (2026-11-18) ----------

from app.db.models import TraderPending  # noqa: E402


def test_sale_numbers_read_pnl_level_and_kind():
    n = W.sale_numbers("#bib 跌破$115 止損虧$1,888")
    assert (n["pnl"], n["price"], n["kind"]) == (-1888, 115, "stop")
    n = W.sale_numbers("#nowl 觸及阻力$9 率先觸發止盈單 成功出清獲利$7,475")
    assert (n["pnl"], n["price"], n["kind"]) == (7475, 9, "target")
    # exit price: the named level when it agrees with P&L / shares
    assert W.exit_price(7.5, 5000, n) == 9
    assert W.exit_price(41.58, 1000, W.sale_numbers("#teva 跌破$43.15防线 止盈獲利$1,569")) == 43.15


def test_a_plan_is_not_a_sale():
    assert W.caption_sale("#abc 新開倉 止損設在$40 跌破就走", "ABC") is None


def test_caption_with_result_closes_the_trade(s):
    s.add(TraderTrade(trader="mentor", code="US.TEVA", entry_date="2026-10-30", entry_price=41.58, qty=1000,
                      status="open", created_at="x"))
    s.commit()
    cap = "#teva 跌破$43.15防线 止盈獲利$1,569\n再新開倉一檔美股"
    W.apply_story(s, "mentor", {"rows": [], "caption": cap}, ["2026-11-16"])
    t = s.query(TraderTrade).filter_by(code="US.TEVA").one()
    assert (t.status, t.exit_price, t.exit_date, t.exit_reason, t.pnl) == ("win", 43.15, "2026-11-16", "stop", 1569)
    assert t.watch_state == "sold"
    assert s.query(TraderTrade).filter_by(code="US.NOW").one().status == "open"  # not named


def test_caption_closing_a_blurred_pick_reveals_and_closes_it(s):
    s.add(TraderPending(trader="mentor", story_date="2026-11-11", cost=121.3, qty=300, status="open", created_at="x"))
    s.add(TraderPending(trader="mentor", story_date="2026-11-16", cost=20.31, qty=2000, status="open", created_at="x"))
    s.commit()
    cap = "#bib 跌破$115 止損虧$1,888\n市場仍然震盪 倉位一律縮半"
    out = W.reveal_from_caption(s, "mentor", cap)
    assert [r["code"] for r in out] == ["US.BIB"]
    W.apply_story(s, "mentor", {"rows": [], "caption": cap}, ["2026-11-16"])
    t = s.query(TraderTrade).filter_by(code="US.BIB").one()
    assert (t.status, t.exit_price, t.pnl, t.qty) == ("loss", 115, -1888, 300)
    assert s.query(TraderPending).filter_by(cost=20.31).one().status == "open"  # the other pick untouched


def test_caption_stop_filled_with_words_between():
    """UNHG 2026-11-17: the stop order's fill, words between 止損 and 虧."""
    from app.services import trader_watch as W

    cap = "#unhg 超快速跌破$20心理關口\n盤前$19.99止損單就觸及生效 小虧$640\n所有持股被打出局 但會繼續小額試水溫"
    sales = W.caption_sales(cap)
    assert [s for s, _ in sales] == ["UNHG"]
    nums = W.sale_numbers(sales[0][1])
    assert nums == {"pnl": -640.0, "price": 19.99, "kind": "stop"}
    assert W.exit_price(20.31, 2000, nums) == 19.99
    # a plan is still not a sale
    assert W.caption_sales("#abc 跌破$20就止損") == []
