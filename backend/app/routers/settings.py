"""A tiny generic key → JSON-value store for small cross-page user settings.

Used for the shared candlestick exit-pattern set (`candle_exit_patterns`), which
is editable from both the Backtest and Learn pages, so it needs one durable home
rather than a per-page localStorage copy. Kept generic so future small settings
can reuse it without another table."""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import select

from ..db.database import SessionLocal
from ..db.models import AppSetting
from ..services.candle_defs import CANDLE_PATTERNS_BY_KEY

router = APIRouter()

# Known settings and their defaults, so a first read returns something sensible
# instead of 404. Anything not listed is still readable/writable as free-form.
_DEFAULTS: dict[str, object] = {
    "candle_exit_patterns": [],  # active set — empty = "all opposing patterns"
    "candle_exit_presets": [],  # named saved sets: [{name, patterns:[keys]}]
    "chart_emas": [18, 30, 50, 100, 150, 200],  # the stock chart's EMA periods
    "chart_smas": [20, 50, 100, 150, 200],  # ... and SMA periods
}


# (group, field, min, max) — mirrors INDICATOR_FIELDS in frontend/src/lib/sma.ts.
_IND_FIELDS = [
    ("bb", "period", 2, 200), ("bb", "mult", 0.5, 5),
    ("macd", "fast", 2, 200), ("macd", "slow", 3, 400), ("macd", "signal", 2, 100),
    ("rsi", "period", 2, 100),
    ("stoch", "k", 2, 100), ("stoch", "smooth", 1, 20), ("stoch", "d", 1, 20),
]


class SettingOut(BaseModel):
    key: str
    value: object | None


class SettingIn(BaseModel):
    value: object


def _known_keys(keys: object) -> list[str]:
    """A list of valid pattern keys, or raise 422."""
    if not isinstance(keys, list) or not all(isinstance(v, str) for v in keys):
        raise HTTPException(422, "patterns must be a list of strings")
    bad = [v for v in keys if v not in CANDLE_PATTERNS_BY_KEY]
    if bad:
        raise HTTPException(422, f"unknown pattern keys: {bad}")
    return keys  # type: ignore[return-value]


def _validate(key: str, value: object) -> None:
    """Guard the settings we understand; leave unknown keys free-form."""
    if key == "candle_exit_patterns":
        _known_keys(value)
    elif key == "chart_indicators":
        # The stock chart's indicator parameters (frontend lib/sma.ts INDICATOR_FIELDS).
        if not isinstance(value, dict):
            raise HTTPException(422, "chart_indicators must be an object")
        for group, field, lo, hi in _IND_FIELDS:
            v = (value.get(group) or {}).get(field) if isinstance(value.get(group), dict) else None
            if not isinstance(v, (int, float)) or isinstance(v, bool) or not lo <= v <= hi:
                raise HTTPException(422, f"chart_indicators.{group}.{field} must be {lo}-{hi}")
        if value["macd"]["fast"] >= value["macd"]["slow"]:
            raise HTTPException(422, "MACD fast must be under slow")
    elif key in ("chart_emas", "chart_smas"):
        # The stock chart's own EMA periods (frontend lib/emaPrefs.ts).
        if (
            not isinstance(value, list)
            or not 1 <= len(value) <= 6
            or not all(isinstance(n, int) and not isinstance(n, bool) and 2 <= n <= 400 for n in value)
        ):
            raise HTTPException(422, f"{key} must be 1-6 whole numbers between 2 and 400")
    elif key == "candle_exit_presets":
        # A named library of saved pattern sets: [{name, patterns:[keys]}].
        if not isinstance(value, list):
            raise HTTPException(422, "candle_exit_presets must be a list")
        for p in value:
            if not isinstance(p, dict) or not isinstance(p.get("name"), str) or not p["name"].strip():
                raise HTTPException(422, "each preset needs a non-empty name")
            _known_keys(p.get("patterns"))


@router.get("/settings/{key}", response_model=SettingOut)
def get_setting(key: str) -> SettingOut:
    with SessionLocal() as session:
        row = session.get(AppSetting, key)
        if row is None:
            return SettingOut(key=key, value=_DEFAULTS.get(key))
        try:
            return SettingOut(key=key, value=json.loads(row.value))
        except json.JSONDecodeError:
            return SettingOut(key=key, value=_DEFAULTS.get(key))


@router.put("/settings/{key}", response_model=SettingOut)
def put_setting(key: str, body: SettingIn) -> SettingOut:
    _validate(key, body.value)
    with SessionLocal() as session:
        row = session.get(AppSetting, key)
        payload = json.dumps(body.value)
        now = datetime.now(timezone.utc).isoformat()
        if row is None:
            session.add(AppSetting(key=key, value=payload, updated_at=now))
        else:
            row.value = payload
            row.updated_at = now
        session.commit()
    return SettingOut(key=key, value=body.value)


# ---- Learn reading progress, synced between devices ----
# Each device reads offline-first into its own localStorage (frontend
# lib/lessonProgress.ts) and syncs here when it can reach the server. Every
# field only ever grows, so merging is "keep the larger value per field": no
# conflicts, no lost reads, whichever device syncs first.
LEARN_PROGRESS_KEY = "learn_progress"
_DONE_AT = 90  # mirrors DONE_AT in lib/lessonProgress.ts
_MAX_ENTRIES = 5000


class LearnProgressIn(BaseModel):
    entries: dict[str, dict] = {}


def _clean_entry(v: object) -> dict | None:
    """One progress entry clamped to sane ranges, or None when malformed."""
    if not isinstance(v, dict):
        return None
    try:
        pct = min(100.0, max(0.0, float(v.get("pct", 0))))
        seconds = max(0.0, float(v.get("seconds", 0)))
        max_scroll = min(1.0, max(0.0, float(v.get("maxScroll", 0))))
        updated = max(0, int(v.get("updated", 0)))
    except (TypeError, ValueError):
        return None
    return {"pct": pct, "seconds": seconds, "maxScroll": max_scroll, "updated": updated, "done": pct >= _DONE_AT}


def merge_learn_progress(stored: dict, incoming: dict) -> dict:
    """Field-wise max of two progress maps (the merge is order-independent)."""
    out = {k: e for k, e in ((k, _clean_entry(v)) for k, v in stored.items()) if e}
    for k, v in incoming.items():
        e = _clean_entry(v)
        if not e or not isinstance(k, str) or not 0 < len(k) <= 120:
            continue
        prev = out.get(k)
        if prev:
            e = {f: max(prev[f], e[f]) for f in ("pct", "seconds", "maxScroll", "updated")}
            e["done"] = e["pct"] >= _DONE_AT
        out[k] = e
    return out


@router.post("/learn_progress/sync")
def sync_learn_progress(body: LearnProgressIn) -> dict:
    """Merge one device's progress into the stored copy and return the result,
    so a single call both uploads and downloads."""
    if len(body.entries) > _MAX_ENTRIES:
        raise HTTPException(422, f"at most {_MAX_ENTRIES} entries")
    with SessionLocal() as session:
        row = session.get(AppSetting, LEARN_PROGRESS_KEY)
        try:
            stored = json.loads(row.value) if row else {}
        except json.JSONDecodeError:
            stored = {}
        merged = merge_learn_progress(stored if isinstance(stored, dict) else {}, body.entries)
        payload = json.dumps(merged)
        now = datetime.now(timezone.utc).isoformat()
        if row is None:
            session.add(AppSetting(key=LEARN_PROGRESS_KEY, value=payload, updated_at=now))
        elif row.value != payload:
            row.value = payload
            row.updated_at = now
        session.commit()
    return {"entries": merged}
