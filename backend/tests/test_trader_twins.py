"""Leveraged twins: a blurred pick that moves 2-3x one of his names."""
from app.services import trader_twins as TW


def _status(xs, us):
    f = TW.fit(xs, us)
    assert f is not None
    ok = TW.BETA_RANGE[0] <= f["beta"] <= TW.BETA_RANGE[1] and f["corr"] >= TW.MIN_CORR
    return f, ok


def test_nowl_story_prices_fit_as_a_2x_twin_of_now():
    # the 2026-10-08..15 stories: NOWL (hidden) vs NOW (his other pick)
    nowl = [7.59, 7.74, 7.69, 7.41, 7.48, 8.63]
    now = [139.5, 141.07, 140.03, 138.44, 138.0, 149.25]
    f, ok = _status(nowl, now)
    assert ok and 1.6 < f["beta"] < 2.2 and f["corr"] > 0.9


def test_a_1x_mover_is_not_a_twin():
    f, ok = _status([10, 10.1, 10.05, 10.2], [100, 101, 100.5, 102])
    assert not ok and 0.8 < f["beta"] < 1.2


def test_too_few_stories_gives_no_fit():
    assert TW.fit([7.5, 7.6], [139, 140]) is None


def test_every_curated_etf_maps_back_to_its_underlying():
    for u, xs in TW.LEVERAGED.items():
        for etf, mult in xs:
            assert TW.ETF_TO_UNDERLYING[etf] == (u, mult)
