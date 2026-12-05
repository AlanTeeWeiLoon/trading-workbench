"""Stock Activity: one ticker's feed from the saved tables, newest first."""
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.services import stock_activity as A


def _session():
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng)
    return sessionmaker(bind=eng)()


def test_utc_reads_new_york_order_times_and_bare_dates():
    assert A._utc("2026-10-21 11:57:50", ny=True).startswith("2026-10-21T15:57:50")
    assert A._utc("2026-10-21").startswith("2026-10-21T12:00:00")
    assert A._utc(None) is None


def test_feed_merges_sources_newest_first_and_marks_seen():
    s = _session()
    s.execute(text("""insert into orders (order_id, account, code, trd_side, order_type, order_status, qty, price,
                      dealt_qty, dealt_avg_price, create_time, updated_time, synced_at)
                      values ('1','paper','US.SMCI','BUY','MARKET','FILLED_ALL',322,0,322,35.73,
                      :t, :t, :t)"""), {"t": __import__("datetime").datetime.now().strftime("%Y-%m-%d %H:%M:%S")})
    s.execute(text("""insert into stock_valuation_history (code, imported_at, price, oracle_value, discount_pct, bucket)
                      values ('US.SMCI','2026-01-01T00:00:00+00:00',30,40,-25,'undervalued'),
                             ('US.SMCI', :now, 35, 43, -18, 'fairlyValued')"""),
              {"now": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()})
    s.commit()
    items = A.feed(s, "US.SMCI", 30)
    kinds = [i["kind"] for i in items]
    assert set(kinds) == {"order", "fairvalue"}
    fv = next(i for i in items if i["kind"] == "fairvalue")
    assert "Undervalued → Fairly Valued" in fv["detail"]
    assert items == sorted(items, key=lambda i: i["at"], reverse=True)
    at = A.mark_seen(s, "US.SMCI")
    assert A.seen_map(s)["US.SMCI"] == at


def test_batch_merges_codes_counts_unread_and_marks_many_read():
    import datetime as dt
    from zoneinfo import ZoneInfo
    s = _session()
    # order times are New York wall-clock (A._utc ny=True): an hour ago there
    now = (dt.datetime.now(ZoneInfo("America/New_York")) - dt.timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
    for oid, code in (("1", "US.SMCI"), ("2", "US.NVDA"), ("3", "US.NVDA")):
        s.execute(text("""insert into orders (order_id, account, code, trd_side, order_type, order_status, qty, price,
                          dealt_qty, dealt_avg_price, create_time, updated_time, synced_at)
                          values (:o, 'paper', :c, 'BUY', 'MARKET', 'FILLED_ALL', 10, 0, 10, 5, :t, :t, :t)"""),
                  {"o": oid, "c": code, "t": now})
    s.commit()
    b = A.batch(s, ["US.SMCI", "US.NVDA", "US.SMCI"], days=7)
    assert b["unread"] == {"US.SMCI": 1, "US.NVDA": 2} and b["total"] == 3
    assert {i["code"] for i in b["items"]} == {"US.SMCI", "US.NVDA"} and all(i["unread"] for i in b["items"])
    assert A.batch(s, ["US.NVDA"], kinds=["news"])["total"] == 0  # kind filter
    A.mark_seen_many(s, ["US.NVDA"])
    after = A.batch(s, ["US.SMCI", "US.NVDA"])
    assert after["unread"] == {"US.SMCI": 1}


def test_upcoming_dates_parse_both_formats():
    from app.services import stock_activity as SA

    assert SA._mdy("11/12/2026") == "2026-11-12"
    assert SA._mdy("11/12/2026 00:00:00") == "2026-11-12"
    assert SA._mdy("2026-11-12") == "2026-11-12"
    assert SA._mdy("") is None and SA._mdy(None) is None
