"""Learn reading progress merges field-wise max across devices."""
from app.routers.settings import merge_learn_progress


def test_merge_keeps_the_larger_value_per_field():
    phone = {"12": {"pct": 95, "seconds": 300, "maxScroll": 1, "updated": 5}}
    pc = {"12": {"pct": 40, "seconds": 500, "maxScroll": 0.4, "updated": 9}, "term:pe": {"pct": 20}}
    a = merge_learn_progress(phone, pc)
    b = merge_learn_progress(pc, phone)
    assert a == b
    assert a["12"] == {"pct": 95, "seconds": 500, "maxScroll": 1, "updated": 9, "done": True}
    assert a["term:pe"]["done"] is False


def test_merge_clamps_and_drops_junk():
    out = merge_learn_progress({}, {"x": {"pct": 400, "maxScroll": 3, "seconds": -5}, "y": "bad", "": {"pct": 10}})
    assert out == {"x": {"pct": 100, "seconds": 0, "maxScroll": 1, "updated": 0, "done": True}}


def test_progress_never_goes_down():
    stored = {"7": {"pct": 90, "seconds": 200, "maxScroll": 1, "updated": 3}}
    out = merge_learn_progress(stored, {"7": {"pct": 10, "seconds": 5, "maxScroll": 0.1, "updated": 1}})
    assert out["7"]["pct"] == 90 and out["7"]["done"] is True
