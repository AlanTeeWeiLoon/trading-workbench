"""Phone push: which items go to which device, and the message text."""
from app.services import push_service as P

SUB = {"endpoint": "https://push.example/a", "keys": {}, "kinds": ["alert", "fill"], "created_at": "2026-10-29T10:00:00+00:00"}


def _item(i, kind, at, title="", tone=None, unread=True, code="US.NVDA"):
    return {"id": i, "kind": kind, "title": title, "detail": "", "tone": tone, "at": at, "code": code, "unread": unread}


def test_kind_mapping_matches_the_in_app_watcher():
    assert P.kind_of(_item(1, "alert", "x")) == "alert"
    assert P.kind_of(_item(1, "order", "x", title="BUY 10 filled at $5")) == "fill"
    assert P.kind_of(_item(1, "order", "x", title="BUY 10 placed")) is None
    assert P.kind_of(_item(1, "insight", "x", tone="down")) == "bearish"
    assert P.kind_of(_item(1, "insight", "x", tone="up")) is None


def test_plan_skips_old_read_muted_and_already_sent():
    items = [
        _item(1, "alert", "2026-10-29T11:00:00+00:00"),  # goes
        _item(2, "alert", "2026-10-29T09:00:00+00:00"),  # before the device subscribed
        _item(3, "alert", "2026-10-29T11:00:00+00:00", unread=False),  # already read
        _item(4, "exit", "2026-10-29T11:00:00+00:00"),  # kind muted on this device
        _item(5, "order", "2026-10-29T11:00:00+00:00", title="SELL 5 filled at $9"),  # already pushed
    ]
    out = P.plan([SUB], items, sent={"US.NVDA|5"})
    assert [i["id"] for i in out["https://push.example/a"]] == [1]


def test_message_single_and_grouped():
    one = P.message([_item(7, "alert", "t", title="Price above $200")])
    assert one["title"] == "NVDA · Alert Fired" and one["url"] == "/#/stock/US.NVDA/paper"
    many = P.message([_item(1, "alert", "t"), _item(2, "alert", "t", code="US.AMD")])
    assert many["title"] == "2 new on your names" and many["body"] == "NVDA, AMD"


def test_vapid_keys_are_made_once(tmp_path, monkeypatch):
    monkeypatch.setattr(P, "VAPID_FILE", tmp_path / "v.json")
    a = P.vapid_keys()
    assert a == P.vapid_keys() and len(a["public"]) == 87  # 65-byte P-256 point, base64url
    assert P._vapid_obj(a) is not None
