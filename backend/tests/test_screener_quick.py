"""Quick Screens: every preset is a valid spec built from real moomoo fields."""
import moomoo

from app.schemas import ScreenerSpec
from app.screener_quick import CATEGORIES, QUICK_SCREENS
from app.services.screener_plus import EXTRA_FIELDS


def test_every_quick_screen_is_a_valid_spec():
    cats = {c["id"] for c in CATEGORIES}
    ids = set()
    for q in QUICK_SCREENS:
        assert q["id"] not in ids
        ids.add(q["id"])
        assert q["category"] in cats and q["name"] and q["blurb"] and q["how"]
        spec = ScreenerSpec(market="US", filters=q["filters"], sort_field=q.get("sort_field"),
                            sort_dir=q.get("sort_dir", "DESC"), universe=q.get("universe", "market"))
        assert spec.filters


def test_quick_screen_fields_exist_in_moomoo():
    for q in QUICK_SCREENS:
        names = [q.get("sort_field")] if q.get("sort_field") not in EXTRA_FIELDS else []
        for f in q["filters"]:
            if f["family"] == "extra":
                assert f["field"] in EXTRA_FIELDS, (q["id"], f["field"])
                continue
            names += [f.get("field"), f.get("field1"), f.get("field2")]
        for n in filter(None, names):
            assert hasattr(moomoo.StockField, n), (q["id"], n)
