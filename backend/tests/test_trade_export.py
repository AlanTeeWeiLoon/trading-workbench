"""Trade Lessons -> Excel (services/trade_export.py): journal-shaped rows (plan
read from the bracket orders, split undone, your setup/note) and one sheet per
year. Pure SQLite."""
import io
import zipfile

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import CachedOrder
from app.services import splits
from app.services import trade_autopsy as A
from app.services import trade_export as X


@pytest.fixture()
def session(monkeypatch):
    monkeypatch.setattr(splits, "cached", lambda code: [("2026-05-08", 5.0)] if code == "US.S" else [])
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine, expire_on_commit=False)() as s:
        yield s


def _o(s, oid, code, side, qty, price, t, typ="NORMAL", status="FILLED_ALL", aux=None, fill=None):
    s.add(CachedOrder(order_id=oid, account="real", code=code, trd_side=side, order_type=typ, order_status=status,
                      qty=qty, price=price, dealt_qty=qty if status == "FILLED_ALL" else 0,
                      dealt_avg_price=price if fill is None else fill,
                      create_time=t, updated_time=t, aux_price=aux))


def test_bracket_plan_split_undone_and_your_words(session):
    # a bracket: buy 361, take-profit 411 and stop 336 placed with it; stopped out
    _o(session, "1", "US.S", "BUY", 2, 361, "2025-08-18 12:00:00")
    _o(session, "2", "US.S", "SELL", 2, 411, "2025-08-18 12:00:01", status="CANCELLED_ALL")
    _o(session, "3", "US.S", "SELL", 2, 0, "2025-08-18 12:00:02", typ="STOP", aux=336, fill=335)
    # a later manual sell above entry is NOT a take-profit plan
    _o(session, "4", "US.T", "BUY", 10, 50, "2026-01-05 10:00:00")
    _o(session, "5", "US.T", "SELL", 10, 55, "2026-01-20 10:00:00")
    session.commit()
    A.set_note(session, "real", "1", "plan", "Ran on bearish MACD", "MACD + 200 EMA")
    rows = {r["stock"]: r for r in X.rows(session, "real")}
    s = rows["S"]
    # 5-for-1 split in 2026: the journal shows the price you paid, not today's
    assert s["price"] == pytest.approx(361) and s["units"] == pytest.approx(2)
    assert (s["tp"], s["sl"], s["r_size"]) == (411, 336, 1.0)
    assert s["close_price"] == pytest.approx(335)
    assert (s["strategy"], s["remark"]) == ("MACD + 200 EMA", "Ran on bearish MACD")
    assert rows["T"]["tp"] is None and rows["T"]["sl"] is None


def test_one_sheet_per_year_newest_first_plus_calculator(session):
    _o(session, "1", "US.A", "BUY", 1, 10, "2025-03-03 10:00:00")
    _o(session, "2", "US.A", "SELL", 1, 11, "2025-03-04 10:00:00")
    _o(session, "3", "US.A", "BUY", 1, 10, "2026-03-03 10:00:00")
    session.commit()
    z = zipfile.ZipFile(io.BytesIO(X.workbook(session, "real")))
    wbxml = z.read("xl/workbook.xml").decode()
    names = [n.split('"')[0] for n in wbxml.split('<sheet name="')[1:]]
    assert names == ["2026", "2025", "Position Sizing Calculator"]
