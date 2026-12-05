"""Background activity: what the app (and its helper scripts) is doing right
now, for the header's Activity panel. In-memory; costs no moomoo quota."""
from fastapi import APIRouter, HTTPException

from ..services import activity as A

router = APIRouter()


@router.get("/activity")
def get_activity() -> dict:
    return A.snapshot()


@router.post("/activity/{sid}/stop")
def stop_activity(sid: str) -> dict:
    """Stop a helper script (e.g. a stuck video download) from the panel.
    Only scripts can be stopped; the app's own loops keep running."""
    if not sid.startswith("script-"):
        raise HTTPException(400, "only helper scripts can be stopped")
    if not A.stop_script(sid):
        raise HTTPException(404, "that script isn't running any more")
    return {"ok": True}
