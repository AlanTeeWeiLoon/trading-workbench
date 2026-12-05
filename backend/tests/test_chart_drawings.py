"""Chart drawings — the levels the user marks on a chart themselves.

The behaviour that matters: a drawing is anchored to a PRICE (so it is
timeframe-independent and survives zoom), it is scoped to one ticker, a patch
that only moves the line must not wipe its text, and nothing here is ever
touched by the retention cleanup.
"""
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.routers import chart_drawings as router
from app.schemas import ChartDrawingIn, ChartDrawingPatch


@pytest.fixture()
def session(monkeypatch):
    engine = create_engine("sqlite://")  # in-memory
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:

        class _Maker:
            def __call__(self):
                return s

        # The router opens `with SessionLocal() as session: ...`, which calls
        # close() on exit — keep the in-memory session alive across calls.
        monkeypatch.setattr(router, "SessionLocal", _Maker())
        monkeypatch.setattr(type(s), "close", lambda self: None)
        yield s


def _add(**over):
    base = dict(code="US.NVDA", price=180.5, color="#fab219", label="Support")
    base.update(over)
    return router.add(ChartDrawingIn(**base))


def test_add_returns_the_saved_line(session):
    row = _add()
    assert row.id > 0
    assert (row.code, row.kind, row.price) == ("US.NVDA", "hline", 180.5)
    assert row.label == "Support"
    assert row.created_at


def test_list_is_scoped_to_one_ticker(session):
    _add(code="US.NVDA", price=180.0)
    _add(code="US.AMD", price=95.0)
    codes = {d.code for d in router.list_drawings(code="US.NVDA")}
    assert codes == {"US.NVDA"}
    assert len(router.list_drawings()) == 2  # no filter = everything


def test_list_orders_high_price_first(session):
    for p in (150.0, 210.0, 180.0):
        _add(price=p)
    assert [d.price for d in router.list_drawings(code="US.NVDA")] == [210.0, 180.0, 150.0]


def test_moving_a_line_keeps_its_label(session):
    """Dragging sends only the price. The label must survive — this is the bug
    a naive `if body.label is not None` patch would introduce."""
    row = _add(label="Breakout level")
    moved = router.patch(row.id, ChartDrawingPatch(price=191.25))
    assert moved.price == 191.25
    assert moved.label == "Breakout level"
    assert moved.color == "#fab219"


def test_empty_label_clears_it_but_absent_label_does_not(session):
    row = _add(label="Support")
    assert router.patch(row.id, ChartDrawingPatch(label="")).label is None
    row2 = _add(label="Resistance")
    assert router.patch(row2.id, ChartDrawingPatch(color="#d03b3b")).label == "Resistance"


def test_patch_stamps_updated_at(session):
    row = _add()
    assert router.patch(row.id, ChartDrawingPatch(price=1.0)).updated_at >= row.created_at


def test_label_is_trimmed_and_capped(session):
    assert _add(label="   ").label is None
    assert _add(label="  Support  ").label == "Support"
    assert len(_add(label="x" * 500).label) == router._MAX_LABEL


def test_unknown_kind_is_rejected(session):
    with pytest.raises(HTTPException) as e:
        _add(kind="fibonacci")
    assert e.value.status_code == 400


def test_blank_code_is_rejected(session):
    with pytest.raises(HTTPException) as e:
        _add(code="  ")
    assert e.value.status_code == 400


def test_delete_removes_it_and_404s_the_second_time(session):
    row = _add()
    assert router.remove(row.id) == {"ok": True}
    assert router.list_drawings(code="US.NVDA") == []
    with pytest.raises(HTTPException) as e:
        router.remove(row.id)
    assert e.value.status_code == 404


def test_patch_of_a_missing_row_404s(session):
    with pytest.raises(HTTPException) as e:
        router.patch(9999, ChartDrawingPatch(price=1.0))
    assert e.value.status_code == 404


def _trend(**over):
    base = dict(
        code="US.NVDA",
        kind="trendline",
        price=150.0,
        price2=180.0,
        date1="2026-08-01",
        date2="2026-08-20",
        label="Rising support",
    )
    base.update(over)
    return router.add(ChartDrawingIn(**base))


def test_trendline_round_trips_both_anchors(session):
    row = _trend()
    assert row.kind == "trendline"
    assert (row.date1, row.price) == ("2026-08-01", 150.0)
    assert (row.date2, row.price2) == ("2026-08-20", 180.0)
    back = router.list_drawings(code="US.NVDA")[0]
    assert (back.date1, back.date2, back.price2) == ("2026-08-01", "2026-08-20", 180.0)


def test_trendline_without_both_ends_is_rejected(session):
    """It would save fine and then silently never draw — fail loudly instead."""
    for missing in ({"date2": None}, {"date1": None}, {"price2": None}):
        with pytest.raises(HTTPException) as e:
            _trend(**missing)
        assert e.value.status_code == 400


def test_hline_needs_no_anchors(session):
    row = _add()
    assert (row.date1, row.date2, row.price2) == (None, None, None)


def test_style_defaults_to_dashed_and_can_be_changed(session):
    row = _add()
    assert row.style == "dashed"
    assert router.patch(row.id, ChartDrawingPatch(style="solid")).style == "solid"


def test_unknown_style_is_rejected_on_create_and_patch(session):
    with pytest.raises(HTTPException) as e:
        _add(style="squiggly")
    assert e.value.status_code == 400
    row = _add()
    with pytest.raises(HTTPException) as e:
        router.patch(row.id, ChartDrawingPatch(style="squiggly"))
    assert e.value.status_code == 400


def test_restyling_keeps_the_label_and_colour(session):
    row = _add(label="Support", color="#3987e5")
    out = router.patch(row.id, ChartDrawingPatch(style="dotted"))
    assert (out.label, out.color) == ("Support", "#3987e5")


def test_dragging_one_end_leaves_the_other_alone(session):
    """Each handle commits only its own end — moving the right end must not
    drag the left one with it."""
    row = _trend()
    out = router.patch(row.id, ChartDrawingPatch(date2="2026-08-25", price2=195.0))
    assert (out.date2, out.price2) == ("2026-08-25", 195.0)
    assert (out.date1, out.price) == ("2026-08-01", 150.0)
    assert out.label == "Rising support"

    out2 = router.patch(row.id, ChartDrawingPatch(date1="2026-07-28", price=140.0))
    assert (out2.date1, out2.price) == ("2026-07-28", 140.0)
    assert (out2.date2, out2.price2) == ("2026-08-25", 195.0)


def test_drawings_are_not_a_cleanup_module():
    """Confirmed with the user: a drawing is their own work and never expires.
    This pins that decision so a later cleanup module can't quietly include it."""
    from app.services.cleanup_service import MODULES, _MODEL

    assert "chart_drawings" not in _MODEL
    assert not any(m.key == "drawings" for m in MODULES)


# ---- the automatic alert on a new line (2026-11-14) ----

class _Client:
    def __init__(self, last, existing=()):
        self.last, self.existing, self.writes = last, list(existing), []

    def quotes(self, codes):
        return {c: {"last_price": self.last} for c in codes}

    def price_reminders(self):
        return self.existing

    def set_price_reminder(self, **kw):
        self.writes.append(kw)
        return "k1"


class _Req:
    def __init__(self, client):
        self.app = type("A", (), {"state": type("S", (), {"client": client})()})()


def test_new_hline_gets_a_moomoo_alert_on_the_side_price_must_cross(session):
    c = _Client(last=115.0)
    below = router.add(ChartDrawingIn(code="US.NBIS", price=110.0, label="Nova 入场"), _Req(c))
    above = router.add(ChartDrawingIn(code="US.NBIS", price=135.0), _Req(c))
    assert [w["reminder_type"] for w in c.writes] == ["PRICE_DOWN", "PRICE_UP"]
    assert c.writes[0]["note"] == "Line: Nova 入场" and c.writes[0]["freq"] == "ONCE"
    assert below.auto_alert.startswith("≤") and above.auto_alert.startswith("≥")


def test_auto_alert_skips_a_duplicate_and_can_be_turned_off(session):
    c = _Client(last=115.0, existing=[{"code": "US.NBIS", "value": 120.0, "enable": True}])
    row = router.add(ChartDrawingIn(code="US.NBIS", price=120.0), _Req(c))
    assert c.writes == [] and "already" in row.auto_alert
    off = router.add(ChartDrawingIn(code="US.NBIS", price=100.0, auto_alert=False), _Req(c))
    assert c.writes == [] and off.auto_alert is None
