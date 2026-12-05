"""Daily Review tasks — derived to-review items + completion acks.

Pure SQLite (see services/tasks_service.py); per the firewall this module never
imports the moomoo SDK, so the header can poll it without spending API quota.
"""
import json
from datetime import datetime, timezone

from fastapi import APIRouter

from ..db.database import SessionLocal
from ..db.models import PushedTask, TaskAck
from ..schemas import TaskAutoComplete, TaskComplete, TaskPush, TasksResponse
from ..services.tasks_service import ack_stamp, auto_complete_page, build_tasks

router = APIRouter()


@router.get("/tasks", response_model=TasksResponse)
def list_tasks() -> TasksResponse:
    with SessionLocal() as session:
        return build_tasks(session)


@router.post("/tasks/complete", response_model=TasksResponse)
def complete(body: TaskComplete) -> TasksResponse:
    """Mark a task done (or un-done) and return the refreshed list, so the
    panel updates in one round trip."""
    now = ack_stamp()  # local clock — see ack_stamp() for why not UTC
    with SessionLocal() as session:
        row = session.get(TaskAck, body.key)
        if body.done:
            if row is None:
                session.add(TaskAck(key=body.key, completed_at=now))
            else:
                row.completed_at = now
        elif row is not None:
            session.delete(row)
        session.commit()
        return build_tasks(session)


@router.post("/tasks/auto_complete", response_model=TasksResponse)
def auto_complete(body: TaskAutoComplete) -> TasksResponse:
    """Dwell auto-complete: the user viewed a page long enough, so mark its
    read/review tasks done. Returns the refreshed list."""
    with SessionLocal() as session:
        return auto_complete_page(session, body.page)


@router.post("/tasks/push", response_model=TasksResponse)
def push(body: TaskPush) -> TasksResponse:
    """Register a frontend-observed event as a task (e.g. a background backtest
    finished). Same key = replace the row and clear its ack so it re-opens."""
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        row = session.get(PushedTask, body.key)
        if row is None:
            row = PushedTask(key=body.key, created_at=now)
            session.add(row)
        if body.reopen:
            row.created_at = now  # a re-push that re-opens counts as new
        row.category = body.category
        row.title = body.title
        row.detail = body.detail
        row.href = body.href
        row.items_json = json.dumps([i.model_dump() for i in body.items]) if body.items else None
        ack = session.get(TaskAck, body.key) if body.reopen else None
        if ack is not None:
            session.delete(ack)
        session.commit()
        return build_tasks(session)
