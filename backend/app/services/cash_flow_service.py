"""The account's funding record, from moomoo's cash-flow ledger.

moomoo books every cash movement on a securities account: deposits (PayNow,
bank direct debit), SGD → USD exchanges, dividends and their US withholding
tax, margin interest, vouchers, money-market fund subscriptions and every
trade settlement. A securities account answers ONE clearing date per call, so
`sync` walks forward from just before the first order and resumes where it
stopped (cash_flow_sync); after the backfill it's a call or two a day. Rows
are stored raw and classified on read (`kind`), so a better rule reclassifies
the whole history.

What it feeds: the Account page's Funding & Income panel, and the growth
curve — net deposits to date become the % base (instead of a fixed
BASE_CAPITAL_*), and dividends net of tax minus interest count as P&L.

Deposits carry no type of their own (moomoo files them under "Others", like
trade settlements); they're told apart by the transfer reference in the
remark (PAYNOW…, DDI… direct debit, FAST / GIRO), while settlements have none.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from ..db.models import CachedOrder, CashFlow, CashFlowSync

log = logging.getLogger("cash_flow")

PACE_S = 0.5  # between dates; moomoo's trade-query pacing
BACKOFF_S = 31.0  # on a "too frequent" answer
LOOKBACK_DAYS = 30  # funding lands before the first order
DEPOSIT_REF = re.compile(r"^(PAYNOW|DDI|FAST|GIRO|IBG|TT|WIRE)|deposit", re.I)
WITHDRAW_REF = re.compile(r"withdraw", re.I)

_jobs: set[str] = set()
_jobs_lock = threading.Lock()


# ---- classify -------------------------------------------------------------

def kind(row) -> str:
    """deposit | withdrawal | fx | dividend | tax | interest | coupon |
    fund_sub | fund_redeem | transfer | trade | other"""
    t = (row.cashflow_type or "").lower()
    rem = (row.remark or "").strip()
    if "tax" in t:  # before "dividend": moomoo books it as "Dividend Tax"
        return "tax"
    if "dividend" in t:
        return "dividend"
    if "currency exchange" in t:
        return "fx"
    if "coupon" in t or "voucher" in rem.lower():
        return "coupon"
    if "fund subscription" in t:
        return "fund_sub"
    if "fund redemption" in t or "redemption" in rem.lower():
        return "fund_redeem"
    if "money transfer" in t:
        return "transfer"
    if "deposit" in t:
        return "deposit"
    if "withdraw" in t:
        return "withdrawal"
    if "interest" in rem.lower() or "interest" in t:
        return "interest"
    if WITHDRAW_REF.search(rem):
        return "withdrawal"
    if row.amount > 0 and DEPOSIT_REF.search(rem):
        return "deposit"
    if not rem:
        return "trade"
    return "other"


# remarks seen: "NVDA 11.04000000 SHARES DIVIDENDS …", "<SG D05> Cash Dividend …",
# "D05 CASH DIVIDEND @ SGD 0.6 …", "NVIDIA CORPORATION COM(NVDA) dividend …",
# "Fund Cash Dividend" (the money-market fund)
_DIV_NAME = (
    re.compile(r"\(([A-Z][A-Z0-9.]{0,9})\)"),
    re.compile(r"^<[A-Z]{2} ([A-Z0-9.]{1,10})>"),
    re.compile(r"^([A-Z][A-Z0-9.]{0,9})\s+(?:[0-9]|CASH\b)"),
)


def dividend_name(remark: str | None) -> str:
    rem = (remark or "").strip()
    for rx in _DIV_NAME:
        m = rx.search(rem)
        if m:
            return m.group(1)
    if "fund" in rem.lower():
        return "Money-Market Fund"
    return rem[:24] or "?"


# ---- sync -----------------------------------------------------------------

def _start_date(session: Session, account: str) -> str | None:
    first = session.execute(
        select(func.min(func.substr(CachedOrder.create_time, 1, 10))).where(CachedOrder.account == account)
    ).scalar()
    if not first:
        return None
    return (date.fromisoformat(first) - timedelta(days=LOOKBACK_DAYS)).isoformat()


def _store(session_factory, account: str, day: str, rows: list[dict]) -> None:
    with session_factory() as s:
        if rows:
            s.execute(
                sqlite_insert(CashFlow).prefix_with("OR REPLACE"),
                [
                    {
                        "account": account,
                        "cashflow_id": str(r.get("cashflow_id")),
                        "clearing_date": str(r.get("clearing_date") or day)[:10],
                        "settlement_date": (str(r.get("settlement_date"))[:10] if r.get("settlement_date") else None),
                        "currency": str(r.get("currency") or ""),
                        "cashflow_type": str(r.get("cashflow_type") or ""),
                        "direction": (str(r.get("cashflow_direction")) if r.get("cashflow_direction") else None),
                        "amount": float(r.get("cashflow_amount") or 0),
                        "remark": (str(r.get("cashflow_remark")) if r.get("cashflow_remark") else None),
                    }
                    for r in rows
                ],
            )
        st = s.get(CashFlowSync, account) or CashFlowSync(account=account)
        st.synced_through = day
        st.updated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        st.last_error = None
        s.merge(st)
        s.commit()


def sync(client, session_factory, account: str, until: str | None = None, max_days: int | None = None) -> int:
    """Read every clearing date not read yet, up to `until` (default today).
    The fetch never holds a DB transaction. Returns the dates read."""
    with session_factory() as s:
        st = s.get(CashFlowSync, account)
        start = (
            (date.fromisoformat(st.synced_through) + timedelta(days=1)).isoformat()
            if st and st.synced_through
            else _start_date(s, account)
        )
        if not start:
            return 0
        if not st:
            s.merge(CashFlowSync(account=account, first_date=start))
            s.commit()
    # re-read the last 3 days each time: a late booking lands on a past date
    d = min(date.fromisoformat(start), date.today() - timedelta(days=3))
    end = date.fromisoformat(until) if until else date.today()
    n = 0
    while d <= end and (max_days is None or n < max_days):
        day = d.isoformat()
        for attempt in range(3):
            try:
                rows = client.cash_flow(account, day)
                break
            except Exception as exc:  # noqa: BLE001 - pacing / connection: back off, then stop
                msg = str(exc)
                if attempt < 2 and re.search(r"frequen|too many|limit", msg, re.I):
                    time.sleep(BACKOFF_S)
                    continue
                with session_factory() as s:
                    stx = s.get(CashFlowSync, account)
                    if stx:
                        stx.last_error = msg[:300]
                        s.commit()
                log.info("cash flow %s %s stopped: %s", account, day, msg)
                return n
        _store(session_factory, account, day, rows)
        n += 1
        d += timedelta(days=1)
        time.sleep(PACE_S)
    return n


def start_sync(client, session_factory, account: str) -> bool:
    """Run `sync` in a background thread (one per account). False if one is
    already running."""
    with _jobs_lock:
        if account in _jobs:
            return False
        _jobs.add(account)

    def run():
        try:
            sync(client, session_factory, account)
        except Exception as exc:  # noqa: BLE001
            log.warning("cash flow sync %s failed: %s", account, exc)
        finally:
            with _jobs_lock:
                _jobs.discard(account)

    threading.Thread(target=run, name=f"cashflow-{account}", daemon=True).start()
    return True


def running(account: str) -> bool:
    with _jobs_lock:
        return account in _jobs


# ---- read -----------------------------------------------------------------

def rows(session: Session, account: str) -> list[CashFlow]:
    return list(
        session.execute(
            select(CashFlow).where(CashFlow.account == account).order_by(CashFlow.clearing_date, CashFlow.cashflow_id)
        ).scalars()
    )


def net_deposits_usd(session: Session, account: str, usd_sgd: float) -> list[tuple[str, float]]:
    """[(date, cumulative net deposits in USD)] — each deposit / withdrawal at
    the SGD→USD rate of its own day's exchange when one was booked, else at
    `usd_sgd` (today's). Empty when nothing is stored."""
    rs = rows(session, account)
    fx_rate: dict[str, float] = {}
    for r in rs:
        m = re.search(r"SGD\s*->\s*USD\s*([0-9.]+)", r.remark or "")
        if m and kind(r) == "fx":
            fx_rate[r.clearing_date] = float(m.group(1))
    out, cum = [], 0.0
    for r in rs:
        k = kind(r)
        if k not in ("deposit", "withdrawal"):
            continue
        amt = r.amount
        if r.currency == "SGD":
            amt = amt / (fx_rate.get(r.clearing_date) or usd_sgd or 1.0)
        elif r.currency != "USD":
            continue
        cum += amt
        out.append((r.clearing_date, round(cum, 2)))
    return out


def income_by_day(session: Session, account: str) -> dict[str, float]:
    """USD dividends net of withholding tax, minus interest paid, per day —
    the P&L the trade ledger can't see."""
    out: dict[str, float] = defaultdict(float)
    for r in rows(session, account):
        if r.currency == "USD" and kind(r) in ("dividend", "tax", "interest"):
            out[r.clearing_date] += r.amount
    return dict(out)


def summary(session: Session, account: str, usd_sgd: float) -> dict:
    rs = rows(session, account)
    st = session.get(CashFlowSync, account)
    by_kind: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    counts: dict[str, int] = defaultdict(int)
    monthly: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    div_by_name: dict[str, float] = defaultdict(float)
    for r in rs:
        k = kind(r)
        by_kind[k][r.currency] += r.amount
        counts[k] += 1
        if k in ("deposit", "withdrawal", "dividend", "tax", "interest"):
            usd = r.amount if r.currency == "USD" else r.amount / (usd_sgd or 1.0)
            monthly[r.clearing_date[:7]][k] += usd
        if k == "dividend":
            div_by_name[dividend_name(r.remark)] += r.amount if r.currency == "USD" else r.amount / usd_sgd
    dep = net_deposits_usd(session, account, usd_sgd)
    listed = [r for r in rs if kind(r) not in ("trade",)]
    return {
        "synced_through": st.synced_through if st else None,
        "first_date": st.first_date if st else None,
        "updated_at": st.updated_at if st else None,
        "last_error": st.last_error if st else None,
        "running": running(account),
        "rows": len(rs),
        "usd_sgd": usd_sgd,
        "net_deposits_usd": dep[-1][1] if dep else None,
        "totals": {k: {c: round(v, 2) for c, v in cur.items()} for k, cur in by_kind.items()},
        "counts": dict(counts),
        "monthly": [
            {"month": m, **{k: round(v, 2) for k, v in vals.items()}} for m, vals in sorted(monthly.items())
        ],
        "dividends_by_stock": sorted(
            ({"name": n, "usd": round(v, 2)} for n, v in div_by_name.items()), key=lambda x: -x["usd"]
        ),
        "recent": [
            {
                "date": r.clearing_date,
                "kind": kind(r),
                "currency": r.currency,
                "amount": round(r.amount, 2),
                "type": r.cashflow_type,
                "remark": r.remark,
            }
            for r in reversed(listed[-300:])
        ],
    }
