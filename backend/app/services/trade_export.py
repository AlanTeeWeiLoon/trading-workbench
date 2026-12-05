"""Trade Lessons -> Excel, in the layout of the trade journal it replaced.

the owner kept a hand-made journal (one sheet per year, 18 columns, formulas for
Amount / R / Risk / P&L / W-L, a summary block and a position-size
calculator). The app now knows every trade, so this writes that same workbook
from the order archive instead of by hand:

- one sheet per year of the OPEN date, newest first;
- the journal's own columns, widths, formulas and W/L colours (the formulas
  stay live, so editing a price in Excel recomputes the row);
- prices and share counts AS TRADED (split adjustment undone - the journal
  recorded the fill you saw, not today's split-adjusted price);
- Take Profit / Stop Loss read from the orders placed with the trade;
- Strategy / Remark from your note in Trade Lessons (Setup / Note), else the
  app's own read marked "App:".

`R (+/-)` keeps the journal's definition: P/L / R_UNIT ($50, the standard
risk per trade), not P/L / that trade's planned risk.
"""
from __future__ import annotations

import io
from datetime import date, datetime, timedelta

import xlsxwriter
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import CachedOrder
from . import splits
from .trade_autopsy import notes, positions

R_UNIT = 50.0  # the journal's 1R in dollars (its R (+/-) formula divides by 50)
STOP_TYPES = {"STOP", "STOP_LIMIT"}
DONE = {"FILLED_ALL", "FILLED_PART"}

# (header, width) exactly as the journal had them, A..R; S is a spacer
COLUMNS = [
    ("Open Date", 11.9), ("W/L", 10.7), ("Stock", 10.3), ("Price ($)", 8.3), ("Unit", 7.3),
    ("Amount ($)", 11.7), ("R", 4.7), ("R ($)", 7.1), ("Risk ($)", 8.6), ("Take Profit ($) ", 13),
    ("Stop Loss ($) ", 12), ("Method", 9.3), ("Close Price ($)", 13.7), ("Close Date", 11.7),
    ("Strategy", 45.7), ("P/L ($)", 7.6), ("R (+/-)", 7.7), ("Remark", 42.6),
]
SUMMARY = [("Total Trade", 11.3), ("R", 7.1), ("Amount ($)", 11.3), ("Win", 6), ("Loss", 6.3),
           ("Working", 8.9), ("Cancel", 7.6), ("Win Rate ", 10.7)]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
          "October", "November", "December"]


def _day(ts: str | None) -> date | None:
    try:
        return datetime.strptime((ts or "")[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _plan(session: Session, account: str, p: dict, entry: float) -> tuple[float | None, float | None]:
    """(take profit, stop loss) as planned: the first stop order beyond the
    entry until the position closed, and the first limit order beyond the entry
    placed by the day after the buy (a bracket's target - not the sell you used
    later to get out). Both from 3 days before the buy: brackets often go in
    with the pending buy."""
    d0 = _day(p["entry_time"])
    if not d0:
        return None, None
    t0 = (d0 - timedelta(days=3)).isoformat()
    t1 = (p["exit_time"] or "9999") + "~"
    close_side = ("SELL",) if p["direction"] == "LONG" else ("BUY", "BUY_BACK")
    rows = session.execute(
        select(CachedOrder)
        .where(CachedOrder.account == account, CachedOrder.code == p["code"],
               CachedOrder.trd_side.in_(close_side), CachedOrder.create_time >= t0, CachedOrder.create_time <= t1)
        .order_by(CachedOrder.create_time)
    ).scalars()
    long = p["direction"] == "LONG"
    plan_by = (d0 + timedelta(days=1)).isoformat() + "~"
    tp = sl = None
    for o in rows:
        typ = (o.order_type or "").upper()
        if sl is None and typ in STOP_TYPES and o.aux_price:
            if (o.aux_price < entry) == long:
                sl = float(o.aux_price)
        elif tp is None and typ not in STOP_TYPES and not typ.startswith("TRAILING") and o.price                 and (o.create_time or "") <= plan_by:
            if (o.price > entry) == long:
                tp = float(o.price)
        if tp is not None and sl is not None:
            break
    return tp, sl


def rows(session: Session, account: str) -> list[dict]:
    """One dict per position (closed and still open), journal-shaped."""
    mine = notes(session, account)
    out = []
    ev: dict[str, list] = {}
    for p in positions(session, account):
        code = p["code"]
        if code not in ev:
            ev[code] = splits.cached(code)
        d0, d1 = _day(p["entry_time"]), _day(p["exit_time"])
        if not d0:
            continue
        m0 = splits.factor_after(ev[code], d0.isoformat()) if ev[code] else 1.0
        m1 = splits.factor_after(ev[code], d1.isoformat()) if ev[code] and d1 else m0
        entry = p["avg_entry"] * m0
        units = sum(f["qty"] for f in p["fills"] if f["side"] == "open") / m0
        close = p["avg_exit"] * m1 if p["status"] == "closed" and p["avg_exit"] else None
        tp, sl = _plan(session, account, p, entry)
        risk = abs(entry - sl) * units if sl else None
        my = mine.get(p["id"]) or {}
        out.append({
            "id": p["id"], "open": d0, "close": d1 if close is not None else None,
            "stock": code.split(".", 1)[-1], "price": round(entry, 4), "units": round(units, 4),
            "r_size": max(0.5, round(risk / R_UNIT * 2) / 2) if risk else None,
            "tp": round(tp, 4) if tp else None, "sl": round(sl, 4) if sl else None, "method": p["direction"], "close_price": round(close, 4) if close else None,
            "strategy": my.get("setup") or "", "remark": my.get("note") or "",
        })
    out.sort(key=lambda r: (r["open"], r["id"]))
    return out


def _app_read(session: Session, account: str) -> dict[str, tuple[str, str]]:
    """id -> (app setup label, app tags) for rows you left blank."""
    from .trade_autopsy import build

    d = build(session, account)
    res = {}
    for t in d["trades"] + d["open"]:
        e = t.get("entry") or {}
        setup = e.get("type") or ""
        if e.get("strategies"):
            setup += ": " + ", ".join(e["strategies"])
        # the remark keeps the verdicts (exit, stop, mistakes), not the setup again
        tags = [g for g in t.get("tags") or [] if g != e.get("type") and not g.startswith("Strategy")]
        res[t["id"]] = (setup, " · ".join(tags))
    return res


def workbook(session: Session, account: str) -> bytes:
    data = rows(session, account)
    app = _app_read(session, account)
    buf = io.BytesIO()
    wb = xlsxwriter.Workbook(buf, {"in_memory": True})
    base = {"font_name": "Aptos", "font_size": 11, "align": "center", "valign": "vcenter"}
    f_cell = wb.add_format(base)
    f_wrap = wb.add_format({**base, "font_size": 10, "text_wrap": True})
    f_date = wb.add_format({**base, "num_format": "d/m/yyyy"})
    f_num = wb.add_format({**base, "num_format": "0.00"})
    f_pct = wb.add_format({**base, "num_format": "0%"})
    f_app = wb.add_format({**base, "font_size": 10, "text_wrap": True, "font_color": "#7F7F7F", "italic": True})
    f_head = wb.add_format({**base, "bold": True, "bg_color": "#A6C9EC", "border": 1})
    f_win = wb.add_format({**base, "bold": True, "bg_color": "#00B050", "border": 1})
    f_loss = wb.add_format({**base, "bold": True, "bg_color": "#FF0000", "border": 1})
    f_work = wb.add_format({**base, "bold": True, "bg_color": "#FFEB9C", "font_color": "#9C5700", "border": 1})
    f_none = wb.add_format({**base, "bold": True, "bg_color": "#D9D9D9", "border": 1})
    cf = {
        "TRUE": wb.add_format({"bg_color": "#C6EFCE", "font_color": "#006100"}),
        "FALSE": wb.add_format({"bg_color": "#FFC7CE", "font_color": "#9C0006"}),
        "NONE": wb.add_format({"bg_color": "#D0D0D0", "font_color": "#000000"}),
        "WORKING": wb.add_format({"bg_color": "#FFEB9C", "font_color": "#9C6500"}),
    }

    years = sorted({r["open"].year for r in data}, reverse=True) or [date.today().year]
    for year in years:
        ws = wb.add_worksheet(str(year))
        ys = [r for r in data if r["open"].year == year]
        for c, (h, w) in enumerate(COLUMNS):
            ws.set_column(c, c, w, f_wrap if h in ("W/L", "Strategy", "Remark") else f_cell)
            ws.write(0, c, h, f_head)
        ws.set_column(18, 18, 3)
        for k, (h, w) in enumerate(SUMMARY):
            c = 19 + k
            ws.set_column(c, c, w, f_cell)
            fmt = {"Win": f_win, "Loss": f_loss, "Working": f_work, "Cancel": f_none}.get(h, f_head)
            ws.write(0, c, h, fmt)
        ws.freeze_panes(1, 0)
        last = max(2, len(ys) + 1)

        for i, r in enumerate(ys):
            n = i + 2  # Excel row number
            x = i + 1  # 0-based row
            long = r["method"] == "LONG"
            ws.write_datetime(x, 0, datetime.combine(r["open"], datetime.min.time()), f_date)
            ws.write_string(x, 2, r["stock"], f_cell)
            ws.write_number(x, 3, r["price"], f_cell)
            ws.write_number(x, 4, r["units"], f_cell)
            ws.write_formula(x, 5, f"=D{n}*E{n}", f_cell, round(r["price"] * r["units"], 2))
            if r["r_size"] is not None:
                ws.write_number(x, 6, r["r_size"], f_cell)
            if r["tp"] is not None:
                ws.write_number(x, 9, r["tp"], f_cell)
            if r["sl"] is not None:
                ws.write_number(x, 10, r["sl"], f_cell)
                rps = abs(r["price"] - r["sl"])
                ws.write_formula(x, 7, f"=ABS(D{n}-K{n})", f_cell, round(rps, 4))
                ws.write_formula(x, 8, f"=H{n}*E{n}", f_cell, round(rps * r["units"], 2))
            ws.write_string(x, 11, r["method"], f_cell)
            pl = q = None
            if r["close_price"] is not None:
                ws.write_number(x, 12, r["close_price"], f_cell)
                ws.write_datetime(x, 13, datetime.combine(r["close"], datetime.min.time()), f_date)
                pl = (r["close_price"] - r["price"]) * r["units"] * (1 if long else -1)
                q = round(pl / R_UNIT, 2)
            ws.write_formula(x, 15, f'=IF(M{n}="","",IF(L{n}="SHORT",(D{n}-M{n})*E{n},(M{n}-D{n})*E{n}))', f_num,
                             "" if pl is None else round(pl, 2))
            ws.write_formula(x, 16, f'=IF(ISNUMBER(P{n}),ROUND(P{n}/{R_UNIT:g},2),"")', f_cell, "" if q is None else q)
            wl = "WORKING" if q is None else "NONE" if -0.5 < q < 0.5 else "TRUE" if q > 0.5 else "FALSE"
            ws.write_formula(x, 1, f'=IF(Q{n}="","WORKING",IF(AND(Q{n}>-0.5,Q{n}<0.5),"NONE",IF(Q{n}>0.5,"TRUE","FALSE")))',
                             f_wrap, wl)
            a_setup, a_tags = app.get(r["id"], ("", ""))
            if r["strategy"]:
                ws.write_string(x, 14, r["strategy"], f_wrap)
            elif a_setup:
                ws.write_string(x, 14, f"App: {a_setup}", f_app)
            if r["remark"]:
                ws.write_string(x, 17, r["remark"], f_wrap)
            elif a_tags:
                ws.write_string(x, 17, f"App: {a_tags}", f_app)

        for word, fmt in cf.items():
            ws.conditional_format(f"B2:B{last + 200}", {"type": "cell" if word == "WORKING" else "text",
                                                        **({"criteria": "==", "value": '"WORKING"'} if word == "WORKING"
                                                           else {"criteria": "containing", "value": word}),
                                                        "format": fmt})
        ws.autofilter(0, 0, last - 1, 17)

        # the summary block, live formulas like the journal's
        ws.write_formula(1, 19, f'=COUNTIF(B2:B{last + 200},"*?")', f_cell)
        ws.write_formula(1, 20, "=SUM(Q:Q)", f_num)
        ws.write_formula(1, 21, "=SUM(P:P)", f_num)
        ws.write_formula(1, 22, '=COUNTIF(B:B,"*TRUE*")', f_cell)
        ws.write_formula(1, 23, '=COUNTIF(B:B,"*FALSE*")', f_cell)
        ws.write_formula(1, 24, '=COUNTIF(B:B,"*WORKING*")', f_cell)
        ws.write_formula(1, 25, f'=COUNTIF(B2:B{last + 200},"NONE")', f_cell)
        ws.write_formula(1, 26, "=IF(W2+X2=0,0,W2/(W2+X2))", f_pct)
        # by month of the CLOSE date: P/L, R, trades closed
        for c, h in enumerate(("Month", "P/L ($)", "R", "Closed")):
            ws.write(3, 19 + c, h, f_head)
        for k, mname in enumerate(MONTHS):
            x = 4 + k
            lo = f"DATE({year},{k + 1},1)"
            hi = f"DATE({year},{k + 2},1)" if k < 11 else f"DATE({year + 1},1,1)"
            rng = f'N:N,">="&{lo},N:N,"<"&{hi}'
            ws.write(x, 19, mname, f_cell)
            ws.write_formula(x, 20, f"=SUMIFS(P:P,{rng})", f_num)
            ws.write_formula(x, 21, f"=SUMIFS(Q:Q,{rng})", f_num)
            ws.write_formula(x, 22, f"=COUNTIFS({rng})", f_cell)

    # the position-size calculator, same cells and formulas as the journal's
    cs = wb.add_worksheet("Position Sizing Calculator")
    cs.set_column(1, 1, 18)
    cs.set_column(2, 2, 12)
    cs.set_column(5, 7, 17)
    lab = wb.add_format({**base, "bold": True, "align": "left"})
    inp = wb.add_format({**base, "bg_color": "#FFF2CC", "border": 1})
    out = wb.add_format({**base, "num_format": "0.00", "bg_color": "#E2EFDA", "border": 1})
    cs.write("B4", "Capital ($)", lab)
    cs.write_number("C4", 10000, inp)
    cs.write("B6", "Risk", lab)
    cs.write_number("C6", 0.005, wb.add_format({**base, "num_format": "0.0%", "bg_color": "#FFF2CC", "border": 1}))
    cs.write("B8", "Risk Per Trade ($)", lab)
    cs.write_formula("C8", "=C4*C6", out, 50)
    cs.write("B10", "Margin", lab)
    cs.write_number("C10", 1, inp)
    cs.write("B13", "Stock Price ($)", lab)
    cs.write_number("C13", 28.35, inp)
    cs.write("B15", "ATR", lab)
    cs.write_number("C15", 0.618, inp)
    cs.write("B17", "1R", lab)
    cs.write_formula("C17", "=1.5*C15", out)
    cs.write("B21", "Amount ($)", lab)
    cs.write_formula("C21", "=F14*C13", out)
    for row, side, sl, tp in ((11, "Buy", "=C13-C17", "=C13+2*C17"), (17, "Sell", "=C13+C17", "=C13-2*C17")):
        cs.write(row - 1, 5, side, lab)
        for c, h in enumerate(("No. of Share to Buy", "Stop Loss ($)", "Take Profit ($)")):
            cs.write(row + 1, 5 + c, h, f_head)
        cs.write_formula(row + 2, 5, "=C8*C10/C17", out)
        cs.write_formula(row + 2, 6, sl, out)
        cs.write_formula(row + 2, 7, tp, out)
    cs.write("B24", "Inputs are the yellow cells. 1R = 1.5 x ATR; take profit = 2R.",
             wb.add_format({"italic": True, "font_color": "#7F7F7F"}))

    wb.close()
    return buf.getvalue()
