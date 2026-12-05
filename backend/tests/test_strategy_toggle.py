"""The one-Bounce-at-a-time switch (services/strategy_toggle.py)."""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import AppSetting
from app.services import strategy_toggle as T

pytestmark = pytest.mark.real_toggle


@pytest.fixture
def session(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 't.db'}")
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine)() as s:
        yield s


def _set(s, value):
    row = s.get(AppSetting, T.KEY)
    if row is None:
        s.add(AppSetting(key=T.KEY, value=value, updated_at="x"))
    else:
        row.value = value
    s.commit()


def test_default_is_bounce_aggressive_only(session):
    assert T.active_bounce(session) == "bounce_aggressive"
    assert T.is_on("bounce_aggressive", session)
    assert not T.is_on("bounce_basic", session) and not T.is_on("bounce", session)
    assert T.is_on("bullish_force_strike", session) and T.is_on("thirty_turn", session)  # no switch: always on


def test_one_variant_at_a_time(session):
    _set(session, "bounce_basic")
    assert T.only_on(["bounce", "bounce_basic", "bounce_aggressive", "breakout_from_base"], session) == [
        "bounce_basic", "breakout_from_base"]
    assert T.off_ids(session) == {"bounce", "bounce_aggressive"}


def test_all_off_and_junk_value(session):
    _set(session, T.OFF)
    assert T.active_bounce(session) is None
    assert T.off_ids(session) == set(T.BOUNCE_FAMILY)
    _set(session, "nonsense")
    assert T.active_bounce(session) is None  # an unknown value never turns two on


def test_state_lists_the_family_in_toggle_order(session):
    st = T.state(session)
    assert [x["id"] for x in st["bounce"]] == ["bounce_aggressive", "bounce_basic", "bounce"]
    assert [x["on"] for x in st["bounce"]] == [True, False, False]


def test_rejects_a_non_bounce_id():
    with pytest.raises(ValueError):
        T.set_active_bounce("thirty_turn")
