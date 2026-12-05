"""Phone push notifications (Web Push). See services/push_service.py."""
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..db.database import SessionLocal
from ..db.models import PushSubscription
from ..services import push_service as P

router = APIRouter()


class SubscribeIn(BaseModel):
    subscription: dict  # the browser's PushSubscription.toJSON()
    kinds: list[str]


class EndpointIn(BaseModel):
    endpoint: str


@router.get("/push/key")
def push_key() -> dict:
    """The VAPID public key the browser subscribes with."""
    return {"key": P.vapid_keys()["public"]}


@router.get("/push/status")
def push_status(endpoint: str) -> dict:
    """Whether this device's subscription is on the server, and its kinds."""
    with SessionLocal() as s:
        row = s.get(PushSubscription, endpoint)
        return {"subscribed": row is not None, **(P.to_out(row) if row else {})}


@router.post("/push/subscribe")
def push_subscribe(body: SubscribeIn, request: Request) -> dict:
    with SessionLocal() as s:
        try:
            row = P.subscribe(s, body.subscription, body.kinds, request.headers.get("user-agent"))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return P.to_out(row)


@router.post("/push/unsubscribe")
def push_unsubscribe(body: EndpointIn) -> dict:
    with SessionLocal() as s:
        return {"removed": P.unsubscribe(s, body.endpoint)}


@router.post("/push/test")
def push_test(body: EndpointIn) -> dict:
    """Send one test notification to this device."""
    with SessionLocal() as s:
        row = s.get(PushSubscription, body.endpoint)
        if row is None:
            raise HTTPException(status_code=404, detail="this device isn't subscribed")
        import json

        sub = {"endpoint": row.endpoint, "keys": json.loads(row.keys_json or "{}")}
    status = P.send(sub, {"title": "Notifications are on", "body": "Alerts, fills, managed exits and bearish calls on your names will show here.",
                          "url": "/#/dashboard", "tag": "push-test"})
    if status in (404, 410):
        with SessionLocal() as s:
            P.unsubscribe(s, body.endpoint)
    return {"status": status, "ok": 200 <= status < 300}
