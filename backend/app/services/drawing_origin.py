"""Where an Insight line on a chart came from, and whether it still stands.

A line added from an Insight level card ("Ridge 入场 160") is a snapshot of
one video's plan. Sources update their plans every few days, so a line can
quietly go out of date - Ridge's 11-05 NVDA entries were still on the chart
after his 11-14 video said to clear the position.

Each such line carries `origin` in its `extra_json`: {source (the full channel
name, as in source_calls), date (the call's date), level (entry / support /
...)}. Lines added before this existed get it inferred once from the label
prefix and the day they were added, then saved.

`stale` compares the origin against the SAME source's newer calls on the
stock (source_calls, never pruned):
- contradicted: a trade-plan level (entry / add / target / stop) and the
  source has since turned bearish - the plan is off. The chart fades it.
- superseded: a newer call with its own level card - the plan was redone.
  Support / resistance only ever get this: a source turning bearish doesn't
  make a support level wrong.
Pure SQLite.
"""
from __future__ import annotations

import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import ChartDrawing, SourceCall

# frontend lib/planLevels.ts SHORT, reversed (label prefix -> source_calls.source)
SHORT = {
    "Nova": "Nova Markets", "Ridge": "Ridge Markets", "Atlas": "Atlas Markets", "Sunrise": "Sunrise Finance", "Harbor": "Harbor Stocks",
    "Lumen": "Lumen Money", "Talk": "Talk Invest", "Cafe": "Cafe Stocks", "Meridian": "Meridian", "TrendFeed": "TrendFeed",
    "Course Author": "Course Author",
}
# frontend LEVEL_META zh -> kind
LEVEL_ZH = {"支撑": "support", "阻力": "resistance", "入场": "entry", "加仓": "add", "目标": "target", "止损": "stop"}
PLAN_LEVELS = {"entry", "add", "target", "stop"}


def _extra(row: ChartDrawing) -> dict:
    try:
        return json.loads(row.extra_json) if row.extra_json else {}
    except ValueError:
        return {}


def origin_of(row: ChartDrawing) -> dict | None:
    return _extra(row).get("origin")


def set_origin(row: ChartDrawing, origin: dict | None) -> None:
    e = _extra(row)
    if origin:
        e["origin"] = origin
    else:
        e.pop("origin", None)
    row.extra_json = json.dumps(e, ensure_ascii=False) if e else None


def parse_label(label: str | None) -> tuple[str | None, str | None]:
    """'Ridge 入场' -> ('Ridge Markets', 'entry')."""
    parts = (label or "").strip().split()
    if len(parts) < 2:
        return None, None
    return SHORT.get(" ".join(parts[:-1])) or SHORT.get(parts[0]), LEVEL_ZH.get(parts[-1])


def infer(session: Session, row: ChartDrawing) -> dict | None:
    """An old Insight line's origin from its label and the day it was added:
    the source's latest call on the stock on or before that day."""
    source, level = parse_label(row.label)
    if not source or not level:
        return None
    day = (row.created_at or "")[:10]
    calls = session.execute(
        select(SourceCall).where(SourceCall.code == row.code, SourceCall.source == source, SourceCall.call_date <= day)
        .order_by(SourceCall.call_date.desc())
    ).scalars().all()
    pick = next((c for c in calls if c.levels_json), calls[0] if calls else None)
    return {"source": source, "date": pick.call_date if pick else day, "level": level, "inferred": True}


def backfill(session: Session, rows: list[ChartDrawing]) -> None:
    """Give every Insight-looking line without an origin one (saved, once)."""
    changed = False
    for r in rows:
        if r.kind != "hline" or origin_of(r) is not None:
            continue
        o = infer(session, r)
        if o:
            set_origin(r, o)
            changed = True
    if changed:
        session.commit()


def staleness(session: Session, rows: list[ChartDrawing]) -> dict[int, dict]:
    """{drawing id: stale info} for the lines a newer call outdates."""
    out: dict[int, dict] = {}
    cache: dict[tuple[str, str, str], list[SourceCall]] = {}
    for r in rows:
        o = origin_of(r)
        if not o or not o.get("source") or not o.get("date"):
            continue
        k = (r.code, o["source"], o["date"])
        if k not in cache:
            cache[k] = session.execute(
                select(SourceCall).where(
                    SourceCall.code == r.code, SourceCall.source == o["source"], SourceCall.call_date > o["date"]
                ).order_by(SourceCall.call_date.desc())
            ).scalars().all()
        newer = cache[k]
        if not newer:
            continue
        last = newer[0]
        if o.get("level") in PLAN_LEVELS and last.stance == "bearish":
            out[r.id] = {"kind": "contradicted", "date": last.call_date, "stance": last.stance, "note": last.note}
            continue
        redo = next((c for c in newer if c.levels_json), None)
        if redo is not None:
            out[r.id] = {"kind": "superseded", "date": redo.call_date, "stance": redo.stance, "note": redo.note}
    return out
