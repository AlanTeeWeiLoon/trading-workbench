"""Phone push notifications (Web Push) for what happens on YOUR names.

The same four kinds the in-app Activity reminder watches
(dashboard/ActivityWatcher.tsx): a price alert fired, a paper order filled, a
managed exit fired or needs you, a followed source turned bearish. The app
must be open for that reminder; this runs on the backend, so the phone hears
about it with the app closed.

  subscribe  the phone's Home Screen app (HTTPS via `tailscale serve`; push
             needs a secure context) hands over its PushSubscription and the
             kinds it wants; one row per device in `push_subscriptions`
  run_once   every few minutes: the watchlist + held codes, the saved Stock
             Activity feed (stock_activity.batch), and any item newer than the
             device's subscription that hasn't been pushed yet goes out
  send       pywebpush, VAPID-signed. The payload is end-to-end encrypted to
             the device, so Apple / Google's push service only relays it.

Retention: a subscription the push service reports gone (404 / 410) is
deleted at once; the pushed-ids list is capped at 500. Nothing else is kept.
Network sends never run inside a DB session.
"""
from __future__ import annotations

import base64
import json
import logging
import time
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import BACKEND_DIR
from ..db.models import AppSetting, PushSubscription

log = logging.getLogger("push")

KINDS = ("alert", "fill", "exit", "bearish", "position")
LABEL = {"alert": "Alert Fired", "fill": "Order Filled", "exit": "Managed Exit", "bearish": "Source Turned Bearish",
         "position": "Position Analyzer"}
VAPID_FILE = BACKEND_DIR / "data" / "push_vapid.json"
# VAPID's "sub" claim: who runs this sender (Apple rejects an invalid one).
# The app's own private tailnet URL, not an email address.
CONTACT = "https://my-pc.tailnet.ts.net"
SENT_KEY = "push.sent"
SENT_CAP = 500
CODES_EVERY_S = 1800  # the watchlist read is a slow multi-call fetch: twice an hour is plenty

_codes: tuple[float, list[str]] = (0.0, [])


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------- VAPID keys

def vapid_keys() -> dict:
    """{private_pem, public} — made once, kept in data/ (git-ignored)."""
    if VAPID_FILE.exists():
        return json.loads(VAPID_FILE.read_text(encoding="utf-8"))
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                            serialization.NoEncryption()).decode()
    raw = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    keys = {"private_pem": pem, "public": base64.urlsafe_b64encode(raw).rstrip(b"=").decode()}
    VAPID_FILE.parent.mkdir(parents=True, exist_ok=True)
    VAPID_FILE.write_text(json.dumps(keys), encoding="utf-8")
    return keys


# ---------------------------------------------------------------- subscriptions

def subscribe(session: Session, sub: dict, kinds: list[str], user_agent: str | None) -> PushSubscription:
    endpoint = str(sub.get("endpoint") or "")
    keys = sub.get("keys") or {}
    if not endpoint.startswith("https://") or not keys.get("p256dh") or not keys.get("auth"):
        raise ValueError("not a push subscription")
    row = session.get(PushSubscription, endpoint)
    if row is None:
        row = PushSubscription(endpoint=endpoint, created_at=_now(), fails=0)
        session.add(row)
    row.keys_json = json.dumps({"p256dh": keys["p256dh"], "auth": keys["auth"]})
    row.kinds = ",".join(k for k in kinds if k in KINDS)
    row.user_agent = (user_agent or "")[:200] or None
    session.commit()
    return row


def unsubscribe(session: Session, endpoint: str) -> bool:
    row = session.get(PushSubscription, endpoint)
    if row is None:
        return False
    session.delete(row)
    session.commit()
    return True


def to_out(row: PushSubscription) -> dict:
    return {"endpoint": row.endpoint, "kinds": [k for k in (row.kinds or "").split(",") if k],
            "created_at": row.created_at, "last_sent_at": row.last_sent_at, "fails": row.fails or 0}


# ---------------------------------------------------------------- sending

def send(sub: dict, payload: dict) -> int:
    """POST one encrypted message. Returns the push service's HTTP status
    (201 = accepted; 404 / 410 = the subscription is gone)."""
    from pywebpush import WebPushException, webpush

    keys = vapid_keys()
    try:
        r = webpush(
            subscription_info={"endpoint": sub["endpoint"], "keys": sub["keys"]},
            data=json.dumps(payload),
            vapid_private_key=_vapid_obj(keys),
            vapid_claims={"sub": CONTACT},
            ttl=6 * 3600,
            timeout=20,
        )
        return getattr(r, "status_code", 201)
    except WebPushException as exc:
        status = getattr(exc.response, "status_code", None) if exc.response is not None else None
        log.info("push to %s… failed: %s", sub["endpoint"][:40], status or exc)
        return status or 0


def _vapid_obj(keys: dict):
    from py_vapid import Vapid02

    return Vapid02.from_pem(keys["private_pem"].encode())


def kind_of(item: dict) -> str | None:
    """Same mapping as ActivityWatcher.kindOf."""
    k = item.get("kind")
    if k == "alert":
        return "alert"
    if k == "order" and " filled " in f" {item.get('title') or ''} ":
        return "fill"
    if k == "exit":
        return "exit"
    if k == "insight" and item.get("tone") == "down":
        return "bearish"
    return None


def _sym(code: str) -> str:
    return code.split(".", 1)[-1]


def message(items: list[dict]) -> dict:
    """One notification for one device's new items (grouped when several)."""
    first = items[0]
    url = f"/#/stock/{first['code']}/paper"
    if len(items) == 1:
        # a setup / signal item opens on that setup on the Signals page
        if (first.get("href") or "").startswith("#/signals/"):
            url = "/" + first["href"]
        k = kind_of(first)
        body = first.get("title") or ""
        if first.get("detail"):
            body += f" · {first['detail']}"
        return {"title": f"{_sym(first['code'])} · {LABEL.get(k or '', 'Activity')}", "body": body[:180],
                "url": url, "tag": f"{first['code']}|{first['id']}"}
    names = list(dict.fromkeys(_sym(i["code"]) for i in items))
    return {"title": f"{len(items)} new on your names", "body": ", ".join(names[:8])[:180],
            "url": "/#/dashboard", "tag": "activity-batch"}


def _sent(session: Session) -> list[str]:
    row = session.get(AppSetting, SENT_KEY)
    try:
        return json.loads(row.value) if row else []
    except ValueError:
        return []


def plan(subs: list[dict], items: list[dict], sent: set[str]) -> dict[str, list[dict]]:
    """endpoint -> the items to push to it: unread, a kind it wants, newer than
    the subscription, and not pushed before. Pure."""
    out: dict[str, list[dict]] = {}
    for s in subs:
        want = set(s["kinds"])
        picked = [i for i in items
                  if i.get("unread") and kind_of(i) in want and i["at"] > s["created_at"]
                  and f"{i['code']}|{i['id']}" not in sent]
        if picked:
            out[s["endpoint"]] = picked
    return out


def _drawn_codes(session) -> list[str]:
    """Every ticker with a chart line (SQLite only)."""
    from ..db.models import ChartDrawing

    return list(session.execute(select(ChartDrawing.code).distinct()).scalars())


def _watched_codes(client) -> list[str]:
    global _codes
    at, codes = _codes
    if codes and time.monotonic() - at < CODES_EVERY_S:
        held = codes
    else:
        held = []
        try:
            for g in client.watchlists():
                held += [i["code"] for i in g.get("items") or [] if i.get("code")]
        except Exception as exc:  # noqa: BLE001 - keep the last list
            log.info("push: watchlists: %s", exc)
            held = codes
        _codes = (time.monotonic(), held)
    for account in ["paper"] + (["real"] if getattr(client, "real_acc_id", None) is not None else []):
        try:
            held = held + [p["code"] for p in client.positions(account) if p.get("code")]
        except Exception as exc:  # noqa: BLE001
            log.info("push: positions %s: %s", account, exc)
    return list(dict.fromkeys(held))


_MIGRATED_KEY = "push.kinds.position"


def _add_position_kind(session_factory) -> None:
    """Once (2026-11-06): devices subscribed before the Position Analyzer get its
    notifications on, as the owner asked for it to notify. A device can turn it off."""
    with session_factory() as s:
        if s.get(AppSetting, _MIGRATED_KEY):
            return
        for r in s.execute(select(PushSubscription)).scalars():
            kinds = [k for k in (r.kinds or "").split(",") if k]
            if "position" not in kinds:
                r.kinds = ",".join(kinds + ["position"])
        s.add(AppSetting(key=_MIGRATED_KEY, value="1", updated_at=_now()))
        s.commit()


def run_once(client, session_factory) -> int:
    """Push what's new. Returns how many notifications went out."""
    from . import stock_activity

    _add_position_kind(session_factory)

    with session_factory() as s:
        subs = [{"endpoint": r.endpoint, "keys": json.loads(r.keys_json or "{}"), "kinds": to_out(r)["kinds"],
                 "created_at": r.created_at} for r in s.execute(select(PushSubscription)).scalars()]
    if not subs:
        return 0
    codes = _watched_codes(client)  # moomoo reads: no session open
    # A stock you drew a line on is followed for its ALERTS even when it is on
    # no list (every line arms an alert since 2026-11-14); its other news
    # (orders, sources) still needs the watchlist or a position.
    with session_factory() as s:
        drawn = set(_drawn_codes(s)) - set(codes)
    if not codes and not drawn:
        return 0
    with session_factory() as s:
        items = stock_activity.batch(s, codes + sorted(drawn), days=1, kinds=["alert", "order", "exit", "insight"], limit=200)["items"]
        items = [i for i in items if i.get("code") not in drawn or i.get("kind") == "alert"]
        sent = set(_sent(s))
    todo = plan(subs, items, sent)
    if not todo:
        return 0
    results: dict[str, int] = {}
    for s_ in subs:
        if s_["endpoint"] in todo:
            results[s_["endpoint"]] = send(s_, message(todo[s_["endpoint"]]))
    with session_factory() as s:
        now = _now()
        new_ids = [f"{i['code']}|{i['id']}" for picked in todo.values() for i in picked]
        merged = [x for x in _sent(s) if x not in new_ids] + new_ids
        row = s.get(AppSetting, SENT_KEY)
        payload = json.dumps(merged[-SENT_CAP:])
        if row is None:
            s.add(AppSetting(key=SENT_KEY, value=payload, updated_at=now))
        else:
            row.value, row.updated_at = payload, now
        for endpoint, status in results.items():
            r = s.get(PushSubscription, endpoint)
            if r is None:
                continue
            if status in (404, 410):
                s.delete(r)  # the device unsubscribed or the browser dropped it
            elif 200 <= status < 300:
                r.last_sent_at, r.fails = now, 0
            else:
                r.fails = (r.fails or 0) + 1
        s.commit()
    return sum(1 for st in results.values() if 200 <= st < 300)
